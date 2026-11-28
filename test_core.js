'use strict';
var C = require('./core.js'), MM = require('./matchmaker'), S = require('./settings.json');
var mm = new MM(S); mm.enqueue({ id: 'h1', name: 'H', tank: { id: 'vickers', tier: 1, cls: 'light' } }, 0);
var spec = mm.tick(15000)[0], B = new C.Battle(spec, { count: 1 });
console.log('высота у базы A', C.rudH(-203, -287).toFixed(1), 'B', C.rudH(145, 282).toFixed(1));
// один "человек" стоит на месте, остальные боты; гоним 5 минут боя
var t0 = Date.now(), steps = 0, kills = 0, shots = 0, trees = 0, last = {};
B.byPlayer.h1.input.thr = 0;
for (var i = 0; i < 30 * 300 && !B.result; i++) {
  B.step(C.STEP); steps++;
  B.events.forEach(function (e) { if (e.k === 'kill') kills++; if (e.k === 'shot') shots++; if (e.k === 'tree') trees++; });
  if (i % 900 === 0) { var s = B.snapshot('h1'); console.log('t=' + (i / 30 | 0) + 'с видимо танков', s.tanks.length, 'cap', s.cap, 'живых', B.tanks.filter(function (t) { return !t.dead; }).length); }
  B.flush();
}
var ms = Date.now() - t0;
console.log('шагов', steps, 'за', ms, 'мс =', (ms / steps).toFixed(2), 'мс/шаг (бюджет 33 мс)');
console.log('выстрелов', shots, 'убийств', kills, 'деревьев упало', trees, 'результат', JSON.stringify(B.result));
var moved = B.tanks.map(function (t) { return Math.round(Math.hypot(t.x - C.BASE[t.team].x, t.z - C.BASE[t.team].z)); }); console.log('ушли от своей базы, м:', moved.join(' '));
var bad = B.tanks.filter(function (t) { return !isFinite(t.x) || !isFinite(t.z) || !isFinite(t.th); }); console.log('NaN танков', bad.length);
