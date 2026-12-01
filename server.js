'use strict';
// Игровой сервер: статика + WebSocket-лобби + подбор боя. Node 18+, без зависимостей.
//   PORT=8080 node server.js
var zlib = require('zlib'), http = require('http'), fs = require('fs'), path = require('path'), WS = require('./ws'), MM = require('./matchmaker'), Core = require('./core'), Acc = require('./accounts');
var S = JSON.parse(fs.readFileSync(path.join(__dirname, 'settings.json'), 'utf8'));
var PORT = +process.env.PORT || 8080, ROOT = path.join(__dirname, 'public');
var mm = new MM(S), players = {}, battles = {}, nid = 0;
var MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp' };


/* награда считается ТОЛЬКО здесь, на сервере: клиент её не присылает и не может подделать */
function reward(bt, pid) {
  var R = S.rewards || {}, t = bt.tanks.filter(function (x) { return x.human === pid || (x.slot && x.slot.playerId === pid); })[0];
  if (!t) return { xp: 0, silver: 0, kills: 0, dmg: 0, win: false };
  var win = bt.result.win === t.team, k = t.kills || 0, d = Math.round(t.dmg || 0);
  return { win: win, kills: k, dmg: d,
    xp: Math.round(k * (R.killXp || 0) + d * (R.dmgXp || 0) + (win ? R.winXp || 0 : R.lossXp || 0)),
    silver: Math.round(k * (R.killSilver || 0) + d * (R.dmgSilver || 0) + (win ? R.winSilver || 0 : R.lossSilver || 0)) };
}
var server = http.createServer(function (req, res) {
  var u = decodeURIComponent(req.url.split('?')[0]); if (u === '/') u = '/index.html';
  if (u === '/health') { res.end('ok'); return; }
  if (Acc.handle(req, res, u)) return;
  var f = path.normalize(path.join(ROOT, u)); if (f.indexOf(ROOT) !== 0) { res.statusCode = 403; return res.end(); }
  fs.readFile(f, function (e, d) { if (e) { res.statusCode = 404; return res.end('not found'); } res.setHeader('Content-Type', MIME[path.extname(f)] || 'application/octet-stream'); if (/\.(json|html|js)$/.test(f) && /gzip/.test(req.headers['accept-encoding'] || '')) { res.setHeader('Content-Encoding', 'gzip'); return res.end(zlib.gzipSync(d)); } res.end(d); });
});
server.on('upgrade', function (req, socket) {
  if (req.url.split('?')[0] !== '/ws') return socket.destroy();
  var au = Acc.userOf(req); WS.accept(req, socket, function (c) { onConn(c, au); });
});

function send(p, o) { if (p.conn.open) p.conn.send(JSON.stringify(o)); }
function onConn(c, au) {
  var p = { id: 'p' + (++nid), conn: c, name: au ? au.name : 'Игрок', acct: au ? au.name : null, state: 'menu', battle: null };
  players[p.id] = p; send(p, { t: 'hello', id: p.id });
  c.on('message', function (m) {
    var o; try { o = JSON.parse(m); } catch (e) { return; }
    if (o.t === 'queue' && !p.acct) { send(p, { t: 'denied' }); return; }
    if (o.t === 'queue' && p.state === 'menu') {
      var tk = o.tank || {}, tier = clampInt(tk.tier, 1, 10), cls = S.classWeight[tk.cls] ? tk.cls : 'light';
      p.name = p.acct || String(o.name || 'Игрок').slice(0, 20);
      mm.enqueue({ id: p.id, name: p.name, tank: { id: String(tk.id || 'vickers').slice(0, 20), tier: tier, cls: cls } }, Date.now());
      p.state = 'queue'; lobbyInfo(mm.lobbyOf(p.id));
    } else if (o.t === 'leave' && p.state === 'queue') {
      var l = mm.lobbyOf(p.id); mm.leave(p.id); p.state = 'menu'; send(p, { t: 'left' }); if (l) lobbyInfo(mm.lobbies().filter(function (x) { return x.id === l.id; })[0]);
    } else if (o.t === 'queue' && p.battle) { send(p, { t: 'busy' });
    } else if (o.t === 'quit' && p.battle && battles[p.battle] && !p.left) { battles[p.battle].drop(p.id); p.left = true; // вышел из боя: танк играет бот, итог придёт в конце боя
    } else if (o.t === 'input' && p.battle && battles[p.battle] && !p.left) { battles[p.battle].input(p.id, o); }
  });
  c.on('close', function () {
    var l = mm.lobbyOf(p.id); if (p.state === 'queue') { mm.leave(p.id); if (l) lobbyInfo(mm.lobbies().filter(function (x) { return x.id === l.id; })[0]); }
    if (p.battle && battles[p.battle]) battles[p.battle].drop(p.id); // танк остаётся в бою и управляется ботом
    delete players[p.id];
  });
}
function clampInt(v, a, b) { v = v | 0; return v < a ? a : v > b ? b : v; }
function lobbyInfo(l) {
  if (!l) return;
  var left = Math.max(0, Math.ceil((l.deadline - Date.now()) / 1000));
  l.humans.forEach(function (h) { var p = players[h.id]; if (p) send(p, { t: 'lobby', id: l.id, left: left, humans: l.humans.length, size: S.teamSize }); });
}
setInterval(function () {
  var now = Date.now();
  mm.lobbies().forEach(lobbyInfo);
  mm.tick(now).forEach(function (b) {
    var bt = new Core.Battle(b, { count: S.countdownSec === undefined ? 5 : S.countdownSec }); battles[b.id] = bt; bt.humans = b.humans.slice(); bt.input = bt.input.bind(bt);
    b.humans.forEach(function (id) { var p = players[id]; if (p) { p.state = 'battle'; p.battle = b.id; send(p, { t: 'start', battle: b.id, you: bt.byPlayer[id].n, teams: b.teams, tier: b.tier, roster: bt.roster(), base: Core.BASE }); } });
    console.log('бой', b.id, 'людей', b.humans.length, 'боты', 2 * S.teamSize - b.humans.length);
  });
}, 1000);

// Бои считаются с фиксированным шагом 30 Гц, снимки уходят каждый шаг.
var last = Date.now(), acc = 0;
setInterval(function () {
  var now = Date.now(); acc += Math.min(0.25, (now - last) / 1000); last = now;
  while (acc >= Core.STEP) {
    acc -= Core.STEP;
    Object.keys(battles).forEach(function (id) {
      var bt = battles[id]; bt.step(Core.STEP);
      bt.humans.forEach(function (pid) { var p = players[pid]; if (p && p.battle === id && !p.left) send(p, bt.snapshot(pid)); });
      bt.flush();
      if (bt.result) {
        bt.humans.forEach(function (pid) { var p = players[pid]; if (p && p.battle === id) { var rw = reward(bt, pid); if (p.acct) Acc.credit(p.acct, rw.xp, rw.silver); send(p, { t: 'end', win: bt.result.win, why: bt.result.why, stats: null, reward: rw, table: bt.tanks.map(function (x) { return { n: x.n, name: x.name, team: x.team, tank: x.slot.tank, kills: x.kills || 0, dmg: Math.round(x.dmg || 0), recv: Math.round(x.recv || 0), me: x.human === pid }; }) }); p.state = 'menu'; p.battle = null; p.left = false; } });
        delete battles[id]; console.log('бой окончен', id, JSON.stringify(bt.result));
      }
    });
  }
}, 1000 / 60);

if (require.main === module) Acc.init().then(function (m) { console.log('база аккаунтов: ' + m); server.listen(PORT, function () { console.log('сервер на :' + PORT); }); }).catch(function (e) { console.error('не удалось загрузить базу:', e.message); process.exit(1); });
module.exports = { server: server, S: S };
