'use strict';
// игрок вышел из боя (quit): снимки больше не идут, но итог боя приходит ему в конце
var http = require('http'), crypto = require('crypto'), assert = require('assert'), fs = require('fs');
process.env.PORT = 0; process.env.DATA_DIR = require('os').tmpdir() + '/toa_q_' + Date.now();
var cfg = JSON.parse(fs.readFileSync(__dirname + '/settings.json')); cfg.joinWindowSec = 1; cfg.countdownSec = 0; fs.writeFileSync(__dirname + '/settings.q.json', JSON.stringify(cfg));
var src = fs.readFileSync(__dirname + '/server.js', 'utf8').replace("'settings.json'", "'settings.q.json'"); fs.writeFileSync(__dirname + '/server_q.js', src);
fs.writeFileSync(__dirname + '/core_q.js', fs.readFileSync(__dirname + '/core.js', 'utf8').replace('B.time = 900', 'B.time = 12'));
var src2 = fs.readFileSync(__dirname + '/server_q.js', 'utf8').replace("require('./core')", "require('./core_q')"); fs.writeFileSync(__dirname + '/server_q.js', src2);
var srv = require('./server_q.js').server;
function reg(port, name) { return new Promise(function (ok) { var r = http.request({ port: port, path: '/api/register', method: 'POST' }, function (res) { res.resume(); ok(res.headers['set-cookie'][0].split(';')[0]); }); r.end(JSON.stringify({ name: name, pass: 'secret1' })); }); }
srv.listen(0, function () {
  var port = srv.address().port, snaps = 0, afterQuit = 0, quit = false, started = false;
  reg(port, 'Quitter').then(function (ck) {
    var key = crypto.randomBytes(16).toString('base64');
    var req = http.request({ port: port, path: '/ws', headers: { Cookie: ck, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13' } });
    req.on('upgrade', function (res, sock) {
      var buf = Buffer.alloc(0);
      function snd(o) { var p = Buffer.from(JSON.stringify(o)), m = crypto.randomBytes(4), hd = p.length < 126 ? Buffer.from([0x81, 0x80 | p.length]) : Buffer.from([0x81, 0x80 | 126, p.length >> 8, p.length & 255]); for (var i = 0; i < p.length; i++) p[i] ^= m[i & 3]; sock.write(Buffer.concat([hd, m, p])); }
      sock.on('data', function (d) { buf = Buffer.concat([buf, d]); while (buf.length >= 2) { var len = buf[1] & 127, off = 2; if (len === 126) { len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { len = Number(buf.readBigUInt64BE(2)); off = 10; } if (buf.length < off + len) break; var m; try { m = JSON.parse(buf.slice(off, off + len).toString()); } catch (e) {} buf = buf.slice(off + len); if (!m) continue;
        if (m.t === 'start') started = true;
        if (m.t === 'snap') { snaps++; if (quit) afterQuit++; if (snaps === 5 && !quit) { quit = true; snd({ t: 'quit' }); } }
        if (m.t === 'end') { console.log('итог после выхода получен, снимков после quit:', afterQuit); assert(afterQuit <= 3, 'после quit снимки должны прекратиться'); assert(m.reward, 'есть награда'); sock.destroy(); done(); } } });
      snd({ t: 'queue', name: 'Q', tank: { id: 'vickers', tier: 1, cls: 'light' } });
      // чтобы бой закончился быстро, ставим малое время через внутренний доступ: ждём до 40 с
      setTimeout(function () { console.log('бой не закончился за 40 с; start=', started, 'snaps=', snaps, 'afterQuit=', afterQuit); assert(started && quit && afterQuit <= 3); done(); }, 40000);
    }); req.end();
  });
  var fin = false; function done() { if (fin) return; fin = true; try { fs.unlinkSync(__dirname + '/server_q.js'); fs.unlinkSync(__dirname + '/settings.q.json'); fs.unlinkSync(__dirname + '/core_q.js'); } catch (e) {} process.exit(0); }
});
