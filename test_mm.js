'use strict';
var MM = require('./matchmaker'), S = require('./settings.json'), assert = require('assert');
function T(id, tank, name) { return { id: id, name: name || id, tank: tank }; }
var V = { id: 'vickers', tier: 1, cls: 'light' }, T26 = { id: 't26', tier: 1, cls: 'light' }, AEC = { id: 'aec', tier: 2, cls: 'light' }, H = { id: 'heavy', tier: 1, cls: 'heavy' }, M = { id: 'med', tier: 1, cls: 'medium' };
var mm = new MM(S), t0 = 1000;
// 1. один игрок: ждём окно 15 с, потом 7x7 с ботами
mm.enqueue(T('p1', V), t0);
assert.deepEqual(mm.tick(t0 + 14999), []);
var r = mm.tick(t0 + 15000); assert.equal(r.length, 1);
var b = r[0]; assert.equal(b.teams.a.length, 7); assert.equal(b.teams.b.length, 7);
var humans = b.teams.a.concat(b.teams.b).filter(function (s) { return s.kind === 'player'; }); assert.equal(humans.length, 1);
assert.equal(b.teams.a.concat(b.teams.b).filter(function (s) { return s.kind === 'bot'; }).length, 13);
// 2. игрок пришёл в окно -> заменяет бота, команды балансны по людям
mm = new MM(S); mm.enqueue(T('a', V), 0); mm.enqueue(T('b', T26), 5000); mm.enqueue(T('c', V), 9000);
r = mm.tick(15000); assert.equal(r.length, 1); b = r[0];
var ha = b.teams.a.filter(function (s) { return s.kind === 'player'; }).length, hb = b.teams.b.filter(function (s) { return s.kind === 'player'; }).length;
assert.equal(ha + hb, 3); assert(Math.abs(ha - hb) <= 1, 'люди по командам ' + ha + '/' + hb);
// 3. не пришёл после старта: окно закрыто, новый игрок открывает новое лобби
mm.enqueue(T('late', V), 15001); assert.equal(mm.tick(15002).length, 0); assert.equal(mm.tick(15001 + 15000).length, 1);
// 4. разброс уровней: 1 и 2 вместе, 1 и 3 нет
mm = new MM(S); mm.enqueue(T('x', V), 0); mm.enqueue(T('y', AEC), 100);
assert.equal(mm.lobbies().length, 1);
mm.enqueue(T('z', { id: 'q', tier: 3, cls: 'light' }), 200); assert.equal(mm.lobbies().length, 2);
// 5. вес классов: тяжёлые поровну между командами
mm = new MM(S); ['h1', 'h2'].forEach(function (i) { mm.enqueue(T(i, H), 0); }); ['m1', 'm2'].forEach(function (i) { mm.enqueue(T(i, M), 0); });
b = mm.tick(15000)[0];
function wt(t) { return t.reduce(function (a, s) { return a + S.classWeight[s.cls]; }, 0); }
assert(Math.abs(wt(b.teams.a) - wt(b.teams.b)) <= 2, 'вес ' + wt(b.teams.a) + '/' + wt(b.teams.b));
var hv = function (t) { return t.filter(function (s) { return s.kind === 'player' && s.cls === 'heavy'; }).length; };
assert.equal(hv(b.teams.a), 1); assert.equal(hv(b.teams.b), 1);
// 6. ушёл из очереди — лобби исчезло
mm = new MM(S); mm.enqueue(T('g', V), 0); assert(mm.leave('g')); assert.equal(mm.lobbies().length, 0); assert.equal(mm.tick(99999).length, 0);
// 7. полное лобби стартует сразу (14 человек)
mm = new MM(S); for (var i = 0; i < 14; i++) mm.enqueue(T('u' + i, V), i);
r = mm.tick(50); assert.equal(r.length, 1); assert.equal(r[0].teams.a.filter(function (s) { return s.kind === 'player'; }).length, 7);
// 8. самый давний билет выбирает лобби первым
mm = new MM(S); mm.enqueue(T('o1', V), 0); mm.enqueue(T('o2', AEC), 1); 
console.log('matchmaker tests OK');
