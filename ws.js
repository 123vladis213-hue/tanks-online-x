'use strict';
// Минимальный WebSocket (RFC 6455), без зависимостей. Только текстовые кадры.
var crypto = require('crypto');
var GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
function accept(req, socket, onConn) {
  var key = req.headers['sec-websocket-key']; if (!key) return socket.destroy();
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + crypto.createHash('sha1').update(key + GUID).digest('base64') + '\r\n\r\n');
  socket.setNoDelay(true);
  var h = { onmessage: null, onclose: null }, buf = Buffer.alloc(0), closed = false;
  var conn = {
    send: function (s) { if (closed) return; var p = Buffer.from(s), n = p.length, hd;
      if (n < 126) hd = Buffer.from([0x81, n]); else if (n < 65536) { hd = Buffer.alloc(4); hd[0] = 0x81; hd[1] = 126; hd.writeUInt16BE(n, 2); } else { hd = Buffer.alloc(10); hd[0] = 0x81; hd[1] = 127; hd.writeBigUInt64BE(BigInt(n), 2); }
      socket.write(Buffer.concat([hd, p])); },
    close: function () { if (!closed) { closed = true; try { socket.end(Buffer.from([0x88, 0])); } catch (e) {} } },
    get open() { return !closed; },
    on: function (ev, fn) { h['on' + ev] = fn; }
  };
  function fin() { if (!closed) { closed = true; } if (h.onclose) { var f = h.onclose; h.onclose = null; f(); } }
  socket.on('data', function (d) {
    buf = Buffer.concat([buf, d]);
    if (buf.length > 1 << 20) return socket.destroy();
    for (;;) {
      if (buf.length < 2) return;
      var op = buf[0] & 15, masked = !!(buf[1] & 128), len = buf[1] & 127, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (len > 1 << 20) return socket.destroy();
      var need = off + (masked ? 4 : 0) + len; if (buf.length < need) return;
      var pay = Buffer.from(buf.slice(off + (masked ? 4 : 0), need));
      if (masked) { var m = buf.slice(off, off + 4); for (var i = 0; i < pay.length; i++) pay[i] ^= m[i & 3]; }
      buf = buf.slice(need);
      if (op === 8) { conn.close(); fin(); return; }
      if (op === 9) { var pg = Buffer.concat([Buffer.from([0x8a, pay.length]), pay]); if (pay.length < 126) socket.write(pg); continue; }
      if (op === 1 && h.onmessage) h.onmessage(pay.toString());
    }
  });
  socket.on('close', fin); socket.on('error', fin);
  onConn(conn);
}
module.exports = { accept: accept };
