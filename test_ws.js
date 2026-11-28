'use strict';
// интеграционный тест: два клиента через настоящий WebSocket, окно сокращено до 2 с
var http = require('http'), crypto = require('crypto'), assert = require('assert'), fs = require('fs');
process.env.PORT = 0; process.env.DATA_DIR = require('os').tmpdir() + '/toa_t_' + Date.now();
var cfg = JSON.parse(fs.readFileSync(__dirname + '/settings.json')); cfg.joinWindowSec = 2; fs.writeFileSync(__dirname + '/settings.test.json', JSON.stringify(cfg));
var src = fs.readFileSync(__dirname + '/server.js', 'utf8').replace("'settings.json'", "'settings.test.json'"); fs.writeFileSync(__dirname + '/server_t.js', src);
var srv = require('./server_t.js').server;
function reg(port, name) { return new Promise(function (ok) { var r = http.request({ port: port, path: '/api/register', method: 'POST' }, function (res) { res.resume(); ok(res.headers['set-cookie'][0].split(';')[0]); }); r.end(JSON.stringify({ name: 'Игрок' + name, pass: 'secret1' })); }); }
function client(port, name, onMsg) {
  return reg(port, name).then(function (ck) { return new Promise(function (ok) {
    var key = crypto.randomBytes(16).toString('base64');
    var req = http.request({ port: port, path: '/ws', headers: { Cookie: ck, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13' } });
    req.on('upgrade', function (res, sock) {
      var buf = Buffer.alloc(0);
      function snd(s) { var p = Buffer.from(s), m = crypto.randomBytes(4), hd = Buffer.from([0x81, 0x80 | p.length]); for (var i = 0; i < p.length; i++) p[i] ^= m[i & 3]; sock.write(Buffer.concat([hd, m, p])); }
      sock.on('data', function (d) { buf = Buffer.concat([buf, d]); while (buf.length >= 2) { var len = buf[1] & 127, off = 2; if (len === 126) { len = buf.readUInt16BE(2); off = 4; } if (buf.length < off + len) return; onMsg(JSON.parse(buf.slice(off, off + len).toString())); buf = buf.slice(off + len); } });
      ok({ send: function (o) { snd(JSON.stringify(o)); }, close: function () { sock.destroy(); } });
    }); req.end();
  }); });
}
srv.listen(0, function () {
  var port = srv.address().port, starts = {}, lobbies = 0;
  Promise.all(['A', 'B'].map(function (n) { return client(port, n, function (m) { if (m.t === 'lobby') lobbies++; if (m.t === 'start') starts[n] = m; }); })).then(function (cs) {
    cs.forEach(function (c, i) { c.send({ t: 'queue', name: 'P' + i, tank: { id: 'vickers', tier: 1, cls: 'light' } }); });
    setTimeout(function () {
      assert(starts.A && starts.B, 'оба получили старт'); assert.equal(starts.A.battle, starts.B.battle);
      var all = starts.A.teams.a.concat(starts.A.teams.b); assert.equal(all.length, 14); assert.equal(all.filter(function (s) { return s.kind === 'player'; }).length, 2);
      assert(lobbies > 0); console.log('ws integration OK, lobby msgs', lobbies); cs.forEach(function (c) { c.close(); }); fs.unlinkSync(__dirname + '/server_t.js'); fs.unlinkSync(__dirname + '/settings.test.json'); process.exit(0);
    }, 3600);
  });
});
