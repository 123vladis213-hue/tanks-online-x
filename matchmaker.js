'use strict';
// Чистая логика подбора боя. Не знает про сеть и время: now передаётся снаружи.
// Билет: { id, name, tank: { id, tier, cls }, since }
// Лобби: открывается самым давним билетом, собирает игроков в окне joinWindow, потом стартует.
function Matchmaker(S) {
  var lobbies = [], tickets = {}, seq = 0;
  function w(cls) { return S.classWeight[cls] || 1; }
  function fits(l, t) { return Math.abs(t.tank.tier - l.tier) <= S.tierSpread; }

  this.enqueue = function (t, now) {
    if (tickets[t.id]) return null;
    t.since = now; tickets[t.id] = t;
    var l = null;
    for (var i = 0; i < lobbies.length; i++) {
      var c = lobbies[i];
      if (c.humans.length < S.teamSize * 2 && fits(c, t) && (!l || c.opened < l.opened)) l = c; // самое старое подходящее
    }
    if (!l) { l = { id: 'L' + (++seq), tier: t.tank.tier, opened: now, deadline: now + S.joinWindowSec * 1000, humans: [] }; lobbies.push(l); }
    l.humans.push(t); t.lobby = l.id;
    return l;
  };
  this.leave = function (id) {
    var t = tickets[id]; if (!t) return false; delete tickets[id];
    lobbies.forEach(function (l) { l.humans = l.humans.filter(function (h) { return h.id !== id; }); });
    lobbies = lobbies.filter(function (l) { return l.humans.length; });
    return true;
  };
  this.lobbyOf = function (id) { var t = tickets[id]; return t ? lobbies.filter(function (l) { return l.id === t.lobby; })[0] || null : null; };
  this.lobbies = function () { return lobbies; };

  // Возвращает готовые к старту бои и убирает их из очереди.
  this.tick = function (now) {
    var out = [];
    lobbies = lobbies.filter(function (l) {
      var full = l.humans.length >= S.teamSize * 2;
      if (!full && now < l.deadline) return true;
      l.humans.forEach(function (h) { delete tickets[h.id]; });
      out.push(build(l)); return false;
    });
    return out;
  };

  function pickBot(tier, A, B, forTeam) {
    // боты того же уровня; если пула нет — ближайший уровень в пределах разброса
    var pool = S.botPool[tier];
    if (!pool || !pool.length) {
      for (var d = 1; d <= S.tierSpread && (!pool || !pool.length); d++) pool = S.botPool[tier - d] || S.botPool[tier + d];
    }
    if (!pool || !pool.length) pool = S.botPool[Object.keys(S.botPool)[0]];
    var wa = sum(A), wb = sum(B), mine = forTeam === 'a' ? wa : wb, other = forTeam === 'a' ? wb : wa;
    // если у нас вес меньше, берём более тяжёлый класс из пула; иначе более лёгкий
    var sorted = pool.slice().sort(function (x, y) { return w(x.cls) - w(y.cls); });
    var pick = mine < other ? sorted[sorted.length - 1] : mine > other ? sorted[0] : sorted[(Math.random() * sorted.length) | 0];
    return { id: pick.id, tier: tier, cls: pick.cls };
  }
  function sum(team) { return team.reduce(function (a, s) { return a + w(s.cls); }, 0); }

  function build(l) {
    var A = [], B = [], N = S.teamSize;
    // самые тяжёлые и самые давние раздаём первыми, каждый следующий идёт в более лёгкую команду
    var hs = l.humans.slice().sort(function (x, y) { return w(y.tank.cls) - w(x.tank.cls) || x.since - y.since; });
    hs.forEach(function (h) {
      var slot = { kind: 'player', playerId: h.id, name: h.name, tank: h.tank.id, tier: h.tank.tier, cls: h.tank.cls };
      var toA = A.length < N && (B.length >= N || sum(A) < sum(B) || (sum(A) === sum(B) && A.length <= B.length));
      (toA ? A : B).push(slot);
    });
    var tier = l.tier;
    while (A.length < N || B.length < N) {
      // добиваем ту команду, где меньше людей/веса
      var team = A.length < N && (B.length >= N || A.length < B.length || (A.length === B.length && sum(A) <= sum(B))) ? 'a' : 'b';
      var b = pickBot(tier, A, B, team);
      (team === 'a' ? A : B).push({ kind: 'bot', tank: b.id, tier: b.tier, cls: b.cls });
    }
    return { id: 'B' + l.id.slice(1) + '-' + Date.now().toString(36), tier: tier, teams: { a: A, b: B }, humans: l.humans.map(function (h) { return h.id; }) };
  }
}
module.exports = Matchmaker;
