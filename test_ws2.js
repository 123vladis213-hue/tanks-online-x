'use strict';
var http = require('http'), crypto = require('crypto'), assert = require('assert'), fs = require('fs');
var cfg = JSON.parse(fs.readFileSync(__dirname + '/settings.json')); cfg.joinWindowSec = 1; cfg.countdownSec = 0.3; fs.writeFileSync(__dirname + '/settings.test.json', JSON.stringify(cfg));
fs.writeFileSync(__dirname + '/server_t.js', fs.readFileSync(__dirname + '/server.js', 'utf8').replace("'settings.json'", "'settings.test.json'"));
var srv = require('./server_t.js').server;
function client(port, onMsg) {
  return new Promise(function (ok) {
    var key = crypto.randomBytes(16).toString('base64');
    var req = http.request({ port: port, path: '/ws', headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13' } });
    req.on('upgrade', function (res, sock) {
      var buf = Buffer.alloc(0);
      function snd(s) { var p = Buffer.from(s), m = crypto.randomBytes(4), hd = p.length < 126 ? Buffer.from([0x81, 0x80 | p.length]) : Buffer.from([0x81, 0x80 | 126, p.length >> 8, p.length & 255]); for (var i = 0; i < p.length; i++) p[i] ^= m[i & 3]; sock.write(Buffer.concat([hd, m, p])); }
      sock.on('data', function (d) { buf = Buffer.concat([buf, d]); while (buf.length >= 2) { var len = buf[1] & 127, off = 2; if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; } if (buf.length < off + len) return; onMsg(JSON.parse(buf.slice(off, off + len).toString())); buf = buf.slice(off + len); } });
      ok({ send: function (o) { snd(JSON.stringify(o)); }, close: function () { sock.destroy(); } });
    }); req.end();
  });
}
srv.listen(0, function () {
  var port = srv.address().port, st = { A: { snaps: 0, start: null, first: null, lastMe: null, last: null, ev: {} }, B: { snaps: 0, start: null, first: null, lastMe: null, last: null, ev: {} } }, bytes = 0;
  function mk(n) { return function (m) { var s = st[n]; if (m.t === 'start') s.start = m; if (m.t === 'snap') { s.snaps++; bytes += JSON.stringify(m).length; var me = m.tanks.filter(function (t) { return t[0] === s.start.you; })[0]; if (!s.first) s.first = me; s.last = me; s.lastMe = m.me; m.ev.forEach(function (e) { s.ev[e.k] = (s.ev[e.k] || 0) + 1; }); } }; }
  Promise.all([client(port, mk('A')), client(port, mk('B'))]).then(function (cs) {
    cs.forEach(function (c, i) { c.send({ t: 'queue', name: 'P' + i, tank: { id: i ? 't26' : 'vickers', tier: 1, cls: 'light' } }); });
    setTimeout(function () {
      cs.forEach(function (c, i) { var s = st['AB'[i]], base = s.start.base, en = base[s.start.teams.a.some(function (x) { return x.playerId === s.start.you; }) ? 'b' : 'a']; c.send({ t: 'input', thr: 1, st: 0, ax: 0, az: 0, ay: 0, fire: true }); });
      setTimeout(function () {
        var A = st.A, B = st.B; assert(A.start && B.start, 'старт'); assert.equal(A.start.battle, B.start.battle);
        assert(A.snaps > 100, 'снимков A ' + A.snaps); assert(A.first && A.last, 'свой танк в снимках');
        var moved = Math.hypot(A.last[1] - A.first[1], A.last[2] - A.first[2]); assert(moved > 3, 'танк A поехал: ' + moved.toFixed(1));
        console.log('ws бой OK: снимков A', A.snaps, 'B', B.snaps, 'проехал A', moved.toFixed(1), 'м; события A', JSON.stringify(A.ev), 'свой', JSON.stringify(A.lastMe), 'трафик', Math.round(bytes / 4 / 1024), 'КБ/с на двоих');
        cs.forEach(function (c) { c.close(); }); fs.unlinkSync(__dirname + '/server_t.js'); fs.unlinkSync(__dirname + '/settings.test.json'); process.exit(0);
      }, 4000);
    }, 2200);
  });
});
