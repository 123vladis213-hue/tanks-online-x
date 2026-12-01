'use strict';
// Серверный бой: чистая логика без графики. Карта «Рудники», 2 команды 'a' и 'b' (по 1–7 танков).
// Правила перенесены из клиентской игры: те же физика, броня, боты, захват базы.
var fs = require('fs'), path = require('path');
var MAP = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'rudniki.json'), 'utf8'));
var VEHS = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'vehicles.json'), 'utf8'));

var GAUGE = 1.73, VT = 1.5, ACC = 9, SMAX = 0.58, SPOTR = 250, BR = 27, BAL = 338, SHELL_V = 150, STEP = 1 / 30;
var BASE = { a: { x: -203, z: -287 }, b: { x: 145, z: 282 } };
var SPAWN = { a: [[-203, -287], [-215, -293], [-191, -296], [-227, -299], [-179, -302], [-209, -307], [-197, -276]], b: [[145, 282], [157, 288], [133, 291], [169, 294], [121, 297], [151, 302], [139, 270]] };
var TH0 = { a: -1.02, b: 2.12 };

function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
function wrap(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
function toward(cur, target, rate, dt) { var d = wrap(target - cur), s = rate * dt; return Math.abs(d) <= s ? target : cur + Math.sign(d) * s; }
function dist2(ax, az, bx, bz) { return Math.sqrt((ax - bx) * (ax - bx) + (az - bz) * (az - bz)); }

// ---------- карта: высоты и препятствия (общие для всех боёв) ----------
var HG = { x0: MAP.hgrid.x0, step: MAP.hgrid.step, n: MAP.hgrid.n, d: new Int16Array(Buffer.from(MAP.hgrid.data, 'base64').buffer.slice(0)) };
(function () { var b = Buffer.from(MAP.hgrid.data, 'base64'); HG.d = new Int16Array(b.buffer, b.byteOffset, b.length >> 1); if (b.byteOffset & 1) HG.d = new Int16Array(Uint8Array.from(b).buffer); })();
function rudH(x, z) {
  var g = HG, fx = (x - g.x0) / g.step, fy = (-z - g.x0) / g.step, n = g.n;
  fx = Math.max(0, Math.min(n - 1.001, fx)); fy = Math.max(0, Math.min(n - 1.001, fy));
  var ix = fx | 0, iy = fy | 0, ax = fx - ix, ay = fy - iy, d = g.d, i = iy * n + ix;
  return ((d[i] * (1 - ax) + d[i + 1] * ax) * (1 - ay) + (d[i + n] * (1 - ax) + d[i + n + 1] * ax) * ay) / 100;
}
var NOOBS = [];
function buildGrid() { // у каждого боя свои деревья: упавшее дерево перестаёт мешать
  var grid = {}, list = [];
  MAP.circles.forEach(function (c, i) {
    var o = { id: i, kind: c[2] > 3 ? 'big' : c[2] > 1 ? 'mid' : 'small', x: c[0], z: -c[1], r: c[2], top: c[3], dn: c[4], r0: c[2], top0: c[3] }, m = o.r + 2.5; list.push(o);
    for (var gx = Math.floor((o.x - m) / 16); gx <= Math.floor((o.x + m) / 16); gx++) for (var gz = Math.floor((o.z - m) / 16); gz <= Math.floor((o.z + m) / 16); gz++) { var k = gx + ',' + gz; (grid[k] || (grid[k] = [])).push(o); }
  });
  return { grid: grid, list: list };
}
function obsList(B, x, z) { return B.grid[Math.floor(x / 16) + ',' + Math.floor(z / 16)] || NOOBS; }

// ---------- навигация (сетка 5 м, общая) ----------
var NAVC = 5, NAVN = 140, NAVO = -350, NAV = null;
function navBuild() {
  var nav = new Uint8Array(NAVN * NAVN);
  for (var cy = 0; cy < NAVN; cy++) for (var cx = 0; cx < NAVN; cx++) {
    var x = NAVO + (cx + 0.5) * NAVC, z = NAVO + (cy + 0.5) * NAVC;
    if (Math.abs(x) > 334 || Math.abs(z) > 334) { nav[cy * NAVN + cx] = 1; continue; }
    var gx = (rudH(x + 2.5, z) - rudH(x - 2.5, z)) / 5, gz = (rudH(x, z + 2.5) - rudH(x, z - 2.5)) / 5;
    if (Math.sqrt(gx * gx + gz * gz) > 0.5) nav[cy * NAVN + cx] = 1;
  }
  MAP.circles.forEach(function (c) {
    var ox = c[0], oz = -c[1], R2 = c[2] + 2.4, x0 = Math.max(0, Math.floor((ox - R2 - NAVO) / NAVC)), x1 = Math.min(NAVN - 1, Math.floor((ox + R2 - NAVO) / NAVC)), z0 = Math.max(0, Math.floor((oz - R2 - NAVO) / NAVC)), z1 = Math.min(NAVN - 1, Math.floor((oz + R2 - NAVO) / NAVC));
    for (var cz = z0; cz <= z1; cz++) for (var cx = x0; cx <= x1; cx++) { var qx = NAVO + (cx + 0.5) * NAVC - ox, qz = NAVO + (cz + 0.5) * NAVC - oz; if (qx * qx + qz * qz < (R2 + 1.8) * (R2 + 1.8)) nav[cz * NAVN + cx] = 1; }
  });
  NAV = nav;
}
var navG = new Float32Array(NAVN * NAVN), navP = new Int32Array(NAVN * NAVN), navS = new Uint8Array(NAVN * NAVN);
function navCell(x, z) { var cx = Math.max(0, Math.min(NAVN - 1, Math.floor((x - NAVO) / NAVC))), cy = Math.max(0, Math.min(NAVN - 1, Math.floor((z - NAVO) / NAVC))); return cy * NAVN + cx; }
function navFree(i) {
  var nav = NAV; if (!nav[i]) return i; var cx0 = i % NAVN, cy0 = (i / NAVN) | 0;
  for (var r = 1; r < 8; r++) for (var dy = -r; dy <= r; dy++) for (var dx = -r; dx <= r; dx++) { if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue; var cx = cx0 + dx, cy = cy0 + dy; if (cx >= 0 && cy >= 0 && cx < NAVN && cy < NAVN && !nav[cy * NAVN + cx]) return cy * NAVN + cx; }
  return i;
}
function navPath(sx, sz, gx, gz) {
  if (!NAV) navBuild(); var nav = NAV, s = navFree(navCell(sx, sz)), g = navFree(navCell(gx, gz)), N = NAVN, heap = [], cnt = 0;
  navG.fill(1e9); navS.fill(0); navG[s] = 0; navP[s] = -1; var gcx = g % N, gcy = (g / N) | 0;
  function hf(i) { var dx = Math.abs(i % N - gcx), dy = Math.abs(((i / N) | 0) - gcy); return (Math.max(dx, dy) + 0.414 * Math.min(dx, dy)) * NAVC; }
  function push(f, i) { heap.push([f, i]); var k = heap.length - 1; while (k > 0) { var q = (k - 1) >> 1; if (heap[q][0] <= heap[k][0]) break; var t = heap[q]; heap[q] = heap[k]; heap[k] = t; k = q; } }
  function pop() { var top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; var k = 0; for (;;) { var l = 2 * k + 1, r = l + 1, m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; var t = heap[m]; heap[m] = heap[k]; heap[k] = t; k = m; } } return top; }
  push(hf(s), s); var found = false;
  while (heap.length && cnt++ < 30000) {
    var cur = pop()[1]; if (navS[cur]) continue; navS[cur] = 1; if (cur === g) { found = true; break; }
    var cx = cur % N, cy = (cur / N) | 0;
    for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue; var nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue; var ni = ny * N + nx; if (nav[ni] || navS[ni]) continue;
      if (dx && dy && (nav[cy * N + nx] || nav[ny * N + cx])) continue;
      var ng = navG[cur] + (dx && dy ? 1.414 : 1) * NAVC; if (ng < navG[ni]) { navG[ni] = ng; navP[ni] = cur; push(ng + hf(ni), ni); }
    }
  }
  if (!found) return null;
  var cells = []; for (var c = g; c !== -1; c = navP[c]) cells.push(c); cells.reverse();
  var out = []; for (var k = 2; k < cells.length; k += 2) out.push({ x: NAVO + (cells[k] % N + 0.5) * NAVC, z: NAVO + (((cells[k] / N) | 0) + 0.5) * NAVC });
  out.push({ x: gx, z: gz }); return out;
}

// ---------- бой ----------
function Battle(spec, opts) {
  opts = opts || {};
  var B = this, G = buildGrid(); B.grid = G.grid; B.id = spec.id; B.tier = spec.tier;
  B.tanks = []; B.shells = []; B.events = []; B.time = 900; B.count = opts.count === undefined ? 5 : opts.count; B.cap = { a: 0, b: 0 }; B.result = null; B.tick = 0; B.spotT = 0; B.byPlayer = {};
  var roles = { a: shuffle(['rush', 'flank', 'hold', 'flank', 'rush', 'support', 'hold']), b: shuffle(['rush', 'flank', 'hold', 'flank', 'rush', 'support', 'hold']) };
  ['a', 'b'].forEach(function (tm) {
    spec.teams[tm].forEach(function (s, i) {
      var base = VEHS[s.tank] || VEHS.vickers, veh = Object.assign({}, base, { armor: Object.assign({}, base.armor), pen: base.pen.slice() });
      var sp = freeSpot(B, SPAWN[tm][i % SPAWN[tm].length]);
      var t = { n: B.tanks.length, team: tm, slot: s, veh: veh, name: s.name || (s.kind === 'bot' ? 'Бот' : 'Игрок'), human: s.kind === 'player' ? s.playerId : null,
        x: sp[0], z: sp[1], th: TH0[tm], phi: 0, elev: 0, hp: veh.hp, dead: false, vl: 0, vr: 0, v: 0, steer: 0, ammo: veh.ammo, reloadT: 0, cd: 1 + Math.random() * 2, recoil: 0,
        stuck: 0, avoid: 0, avDir: 1, role: roles[tm][i % 7] || 'rush', side: Math.random() < 0.5 ? 1 : -1, jit: Math.random() * 10 - 4, holdFor: 60 + Math.random() * 60, rt: 0, goal: null, path: null, ptime: 0, lit: 0, litP: 0,
        input: { thr: 0, st: 0, ax: 0, az: 0, ay: 0, fire: false, reload: false }, ramCd: 0, ai: s.kind !== 'player', lx: undefined, lz: undefined, dmg: 0, kills: 0 };
      B.tanks.push(t); if (t.human) B.byPlayer[t.human] = t;
    });
  });
}
function shuffle(l) { for (var i = l.length - 1; i > 0; i--) { var j = (Math.random() * (i + 1)) | 0, x = l[i]; l[i] = l[j]; l[j] = x; } return l; }
function freeSpot(B, p) {
  var x = p[0], z = p[1];
  for (var r = 0; r < 40; r += 2) for (var a = 0; a < 6.3; a += 0.7) {
    var tx = x + Math.cos(a) * r, tz = z + Math.sin(a) * r, ok = true, l = obsList(B, tx, tz);
    for (var i = 0; i < l.length; i++) if (dist2(tx, tz, l[i].x, l[i].z) < l[i].r + 3.2) { ok = false; break; }
    if (ok) return [tx, tz];
  }
  return p;
}
var P = Battle.prototype;

P.ev = function (e) { this.events.push(e); };
P.input = function (pid, o) {
  var t = this.byPlayer[pid]; if (!t || t.dead || !t.human) return; var i = t.input;
  i.thr = clamp(+o.thr || 0, -1, 1); i.st = clamp(+o.st || 0, -1, 1); i.ax = +o.ax || 0; i.az = +o.az || 0; i.ay = +o.ay || 0; i.fire = !!o.fire; if (o.reload) i.reload = true;
};
P.drop = function (pid) { var t = this.byPlayer[pid]; if (t) { t.human = null; t.ai = true; t.disconnected = true; } }; // танк остаётся и управляется ботом

// --- движение ---
P.drive = function (p, thr, st, dt) {
  var vh = p.veh, v, w;
  if (vh.kind === 'tracked') {
    var V = vh.V, vt = VT * (vh.turnMul || 1), tl = thr * V - st * vt, tr = thr * V + st * vt, m = Math.max(Math.abs(tl), Math.abs(tr)); if (m > V) { tl *= V / m; tr *= V / m; }
    if (tl < -V * 0.5) tl = -V * 0.5; if (tr < -V * 0.5) tr = -V * 0.5;
    var ac = ACC * (vh.accMul || 1); p.vl += clamp(tl - p.vl, -ac * dt, ac * dt); p.vr += clamp(tr - p.vr, -ac * dt, ac * dt);
    v = (p.vl + p.vr) / 2; w = (p.vr - p.vl) / GAUGE;
  } else {
    var tv = thr > 0 ? vh.V : thr < 0 ? -vh.V * 0.4 : 0, a = thr === 0 ? 3.5 : vh.acc;
    p.v += clamp(tv - a * 0 - p.v, -a * dt, a * dt); p.steer += clamp(st * vh.steer - p.steer, -2.6 * dt, 2.6 * dt);
    v = p.v; w = v / vh.L * Math.tan(p.steer);
  }
  p.th += w * dt; p.x += Math.cos(p.th) * v * dt; p.z -= Math.sin(p.th) * v * dt;
  var col = this.collide(p, dt), sp = Math.abs(v);
  if (col.kind) {
    if (vh.kind === 'tracked') { p.vl *= 0.55; p.vr *= 0.55; } else p.v *= 0.5;
    if (col.enemy && !col.enemy.dead && sp > 2.5 && col.enemy.ramCd <= 0) {
      var dmg = (sp - 2.5) * 10 * (vh.mass || 1); col.enemy.ramCd = 0.8; this.damage(col.enemy, dmg, p); this.ev({ k: 'ram', n: p.n, x: p.x, z: p.z });
      if (!p.dead) this.damage(p, Math.round(dmg * 0.2), col.enemy);
    }
  }
  return { col: col, sp: sp };
};
P.rudPhys = function (t, dt) {
  if (t.lx === undefined) { t.lx = t.x; t.lz = t.z; return; }
  var dx = t.x - t.lx, dz = t.z - t.lz, d = Math.sqrt(dx * dx + dz * dz), tr = t.veh.kind === 'tracked';
  if (d > 1e-4) {
    var h0 = rudH(t.lx, t.lz);
    if ((rudH(t.x, t.z) - h0) / d > SMAX) {
      var okx = Math.abs(dx) > 1e-5 && (rudH(t.lx + dx, t.lz) - h0) / Math.abs(dx) <= SMAX, okz = Math.abs(dz) > 1e-5 && (rudH(t.lx, t.lz + dz) - h0) / Math.abs(dz) <= SMAX;
      if (okx && (!okz || Math.abs(dx) >= Math.abs(dz))) { t.x = t.lx + dx; t.z = t.lz; } else if (okz) { t.x = t.lx; t.z = t.lz + dz; } else { t.x = t.lx; t.z = t.lz; }
      if (tr) { t.vl *= 0.3; t.vr *= 0.3; } else t.v *= 0.3;
    }
  }
  function grad(x, z) { var gx = (rudH(x + 1.5, z) - rudH(x - 1.5, z)) / 3, gz = (rudH(x, z + 1.5) - rudH(x, z - 1.5)) / 3; return Math.sqrt(gx * gx + gz * gz); }
  if (d > 1e-4 && (t.x !== t.lx || t.z !== t.lz)) { var g1 = grad(t.x, t.z); if (g1 > 0.8 && g1 >= grad(t.lx, t.lz)) { t.x = t.lx; t.z = t.lz; if (tr) { t.vl *= 0.3; t.vr *= 0.3; } else t.v *= 0.3; } }
  var c = Math.cos(t.th), s = -Math.sin(t.th), sf = (rudH(t.x + c, t.z + s) - rudH(t.x - c, t.z - s)) / 2, gr = 4.9 * sf * dt, fr = 1 - 0.2 * dt;
  if (tr) { t.vl = (t.vl - gr) * fr; t.vr = (t.vr - gr) * fr; } else t.v = (t.v - gr) * fr;
};
P.collide = function (t, dt) {
  var B = this, res = { kind: null, enemy: null }, circles = t.veh.circles; this.rudPhys(t, dt);
  for (var it = 0; it < 3; it++) {
    var c = Math.cos(t.th), s = -Math.sin(t.th);
    circles.forEach(function (cc) {
      var cx = t.x + c * cc[0], cz = t.z + s * cc[0], r = cc[1];
      obsList(B, cx, cz).forEach(function (o) {
        if (o.r < 0) return;
        var qx = cx - o.x, qz = cz - o.z, qd = Math.sqrt(qx * qx + qz * qz), RR = r + o.r;
        if (qd < RR) {
          if (o.dn !== undefined && !o.dead) { var spd = Math.abs(t.veh.kind === 'tracked' ? (t.vl + t.vr) / 2 : t.v); if (spd > (o.top0 > 6 ? 2.0 : 1.0)) { B.topple(o, Math.cos(t.th), -Math.sin(t.th)); if (t.veh.kind === 'tracked') { t.vl *= 0.8; t.vr *= 0.8; } else t.v *= 0.8; return; } }
          if (qd < 1e-4) { qx = 1; qz = 0; qd = 1; } t.x += qx / qd * (RR - qd); t.z += qz / qd * (RR - qd); cx = t.x + c * cc[0]; cz = t.z + s * cc[0]; res.kind = o.kind;
        }
      });
      B.tanks.forEach(function (e) {
        if (e === t) return; var dx = cx - e.x, dz = cz - e.z, d = Math.sqrt(dx * dx + dz * dz), R = r + 1.5;
        if (d < R && d > 1e-4) { t.x += dx / d * (R - d); t.z += dz / d * (R - d); res.kind = 'mid'; if (e.team !== t.team) res.enemy = e; }
      });
    });
  }
  if (t.x > BAL) { t.x = BAL; res.kind = 'big'; } if (t.x < -BAL) { t.x = -BAL; res.kind = 'big'; } if (t.z > BAL) { t.z = BAL; res.kind = 'big'; } if (t.z < -BAL) { t.z = -BAL; res.kind = 'big'; }
  t.lx = t.x; t.lz = t.z; return res;
};
P.topple = function (o, dx, dz) {
  if (o.dead || o.dn === undefined) return; var B = this;
  // все круги этого дерева исчезают
  var l = obsList(B, o.x, o.z); l.forEach(function (q) { if (q.dn === o.dn) { q.dead = true; q.r = -50; q.top = -99; } }); o.dead = true; o.r = -50; o.top = -99;
  B.ev({ k: 'tree', dn: o.dn, dx: dx, dz: dz });
};

// --- стрельба ---
P.muzzle = function (t) {
  var v = t.veh, m = v.muzzle, ring = v.ring || [0, 0, 0], pv = v.pivot || [0, 0, 1.8], ce = Math.cos(t.elev), se = Math.sin(t.elev), a = m[0] * ce + m[2] * se, hz = -m[0] * se + m[2] * ce * 1;
  hz = m[0] * se + m[2] * ce; var cp = Math.cos(t.phi), sp = Math.sin(t.phi), tx = pv[0] + a, ty = pv[1] + m[1], hx = ring[0] + tx * cp - ty * sp, hy = ring[1] + tx * sp + ty * cp, cth = Math.cos(t.th), sth = Math.sin(t.th);
  return { x: t.x + hx * cth - hy * sth, z: t.z - hx * sth - hy * cth, y: rudH(t.x, t.z) + ring[2] + pv[2] + hz };
};
P.fire = function (t, errDeg) {
  var mz = this.muzzle(t), ang = t.th + t.phi, ce = Math.cos(t.elev), dir = { x: Math.cos(ang) * ce, y: Math.sin(t.elev), z: -Math.sin(ang) * ce };
  if (errDeg) { var a = (Math.random() - 0.5) * errDeg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), dx = dir.x * c - dir.z * s, dz = dir.x * s + dir.z * c; dir.x = dx; dir.z = dz; }
  var g = t.veh; t.lit = 3; t.recoil = 0.35;
  this.shells.push({ x: mz.x, y: mz.y, z: mz.z, dx: dir.x, dy: dir.y, dz: dir.z, life: 2, owner: t.n, team: t.team, dmg: g.dmg, pen: g.pen, travel: 0, cls: g.cls });
  this.ev({ k: 'shot', n: t.n, x: mz.x, y: mz.y, z: mz.z, dx: dir.x, dy: dir.y, dz: dir.z });
};
P.armorCheck = function (tt, s, gy) {
  var a = tt.veh.armor, dot = s.dx * Math.cos(tt.th) - s.dz * Math.sin(tt.th), th, ang;
  var pen = s.pen[0] + (s.pen[1] - s.pen[0]) * clamp((s.travel - 100) / 450, 0, 1);
  if (s.y - gy > tt.veh.hullTop) { th = a.t; ang = Math.random() * 0.3; }
  else if (dot <= -0.707) { th = a.f; ang = Math.acos(Math.min(1, -dot)); }
  else if (dot >= 0.707) { th = a.r; ang = Math.acos(Math.min(1, dot)); }
  else { th = a.s; ang = Math.acos(Math.min(1, Math.sqrt(Math.max(0, 1 - dot * dot)))); }
  var need = th / Math.cos(Math.min(ang, 1.2)), ok = pen >= need;
  return { ok: ok, mul: ok ? clamp(0.7 + 0.6 * (pen / need - 1), 0.7, 1.3) * (0.88 + Math.random() * 0.24) : 1 };
};
P.damage = function (t, dmg, by) {
  if (t.dead) return; t.hp -= dmg; t.recv = (t.recv || 0) + dmg; if (by && by.team !== t.team) by.dmg += dmg;
  if (t.hp <= 0) { t.hp = 0; t.dead = true; t.vl = t.vr = t.v = 0; if (by && by.team !== t.team) by.kills++; this.ev({ k: 'kill', n: t.n, by: by ? by.n : -1, x: t.x, z: t.z }); }
};
P.stepShells = function (dt) {
  var B = this;
  for (var i = B.shells.length - 1; i >= 0; i--) {
    var s = B.shells[i], dead = false, dist = SHELL_V * dt, n = Math.max(1, Math.ceil(dist / 0.4)), st = dist / n;
    for (var j = 0; j < n && !dead; j++) {
      s.x += s.dx * st; s.y += s.dy * st; s.z += s.dz * st; s.travel += st;
      var ol = obsList(B, s.x, s.z), gy = rudH(s.x, s.z);
      for (var k = 0; k < ol.length && !dead; k++) { var o = ol[k]; if (o.r > 0 && dist2(s.x, s.z, o.x, o.z) < o.r && s.y < o.top) { if (o.dn !== undefined) B.topple(o, s.dx, s.dz); B.ev({ k: 'hit', x: s.x, y: s.y, z: s.z, w: 'obj' }); dead = true; } }
      if (!dead && s.y < gy + 0.05) { B.ev({ k: 'hit', x: s.x, y: s.y, z: s.z, w: 'ground' }); dead = true; }
      if (!dead && (Math.abs(s.x) > 345 || Math.abs(s.z) > 345)) dead = true;
      if (!dead && s.y - gy < 3.5) {
        for (var ti = 0; ti < B.tanks.length && !dead; ti++) {
          var tt = B.tanks[ti]; if (tt.dead || tt.team === s.team) continue;
          var c2 = Math.cos(tt.th), s2 = -Math.sin(tt.th), cs = tt.veh.circles;
          for (var cj = 0; cj < cs.length && !dead; cj++) {
            if (s.y - rudH(tt.x, tt.z) < tt.veh.h && dist2(s.x, s.z, tt.x + c2 * cs[cj][0], tt.z + s2 * cs[cj][0]) < cs[cj][1] + 0.1) {
              dead = true; var ar = B.armorCheck(tt, s, rudH(tt.x, tt.z)), owner = B.tanks[s.owner];
              if (ar.ok) { var dm = Math.round(s.dmg * ar.mul); B.ev({ k: 'hit', x: s.x, y: s.y, z: s.z, w: 'pen', n: tt.n, by: s.owner, dm: dm, dx: s.dx, dz: s.dz }); B.damage(tt, dm, owner); if (owner && tt.litP > 0 || owner) { if (owner && owner.team !== tt.team) owner.lastHit = dm; } }
              else B.ev({ k: 'hit', x: s.x, y: s.y, z: s.z, w: 'ric', n: tt.n, by: s.owner });
            }
          }
        }
      }
    }
    s.life -= dt; if (s.life <= 0) dead = true;
    if (dead) B.shells.splice(i, 1);
  }
};

// --- видимость ---
function los(B, a, b) {
  var ha = rudH(a.x, a.z) + 2.2, hb = rudH(b.x, b.z) + 2.2, d = dist2(a.x, a.z, b.x, b.z), n = Math.max(2, Math.ceil(d / 5));
  for (var i = 1; i < n; i++) {
    var f = i / n, x = a.x + (b.x - a.x) * f, z = a.z + (b.z - a.z) * f, hy = ha + (hb - ha) * f; if (rudH(x, z) > hy - 0.3) return false;
    var l = obsList(B, x, z); for (var j = 0; j < l.length; j++) { var o = l[j]; if (o.r > 0 && o.top > hy && dist2(x, z, o.x, o.z) < o.r) return false; }
  }
  return true;
}
P.spot = function (dt) {
  var B = this; B.tanks.forEach(function (t) { if (t.lit > 0) t.lit -= dt; });
  B.spotT -= dt; if (B.spotT > 0) return; B.spotT = 0.2;
  B.tanks.forEach(function (a) { if (a.dead) return; B.tanks.forEach(function (b) { if (b.dead || a.team === b.team) return; var d = dist2(a.x, a.z, b.x, b.z); if (d < SPOTR && (d < 35 || los(B, a, b))) { a.lit = 2.5; b.lit = 2.5; } }); });
};

// --- боты ---
function botGoal(B, b) {
  var en = BASE[b.team === 'a' ? 'b' : 'a'], own = BASE[b.team];
  if (b.role === 'hold' && b.rt > b.holdFor) { b.role = 'rush'; b.goal = null; b.path = null; }
  if (b.role === 'flank' && b.goal && b.goal.wp && dist2(b.x, b.z, b.goal.x, b.goal.z) < b.goal.r + 3) { b.role = 'rush'; b.goal = null; b.path = null; }
  if (b.role === 'support') {
    var best = null, bm = 1e9; B.tanks.forEach(function (o) { if (o !== b && o.team === b.team && !o.dead && o.role !== 'support' && o.role !== 'hold') { var d = dist2(b.x, b.z, o.x, o.z); if (d < bm) { bm = d; best = o; } } });
    if (best) { if (!b.goal || b.rt - (b.gt || 0) > 3) { b.goal = { x: best.x, z: best.z, r: 14 }; b.gt = b.rt; b.path = null; } return b.goal; }
    b.role = 'rush'; b.goal = null;
  }
  if (!b.goal) {
    var dx = en.x - own.x, dz = en.z - own.z, L = Math.hypot(dx, dz) || 1, px = -dz / L, pz = dx / L, lim = BAL - 12;
    if (b.role === 'flank') { var f = freeSpot(B, [clamp((own.x + en.x) / 2 + px * b.side * (55 + Math.random() * 30), -lim, lim), clamp((own.z + en.z) / 2 + pz * b.side * (55 + Math.random() * 30), -lim, lim)]); b.goal = { x: f[0], z: f[1], r: 22, wp: 1 }; }
    else if (b.role === 'hold') { var k = 0.2 + Math.random() * 0.15, h = freeSpot(B, [clamp(own.x + dx * k + px * (Math.random() - 0.5) * 80, -lim, lim), clamp(own.z + dz * k + pz * (Math.random() - 0.5) * 80, -lim, lim)]); b.goal = { x: h[0], z: h[1], r: 7 }; }
    else b.goal = { x: en.x, z: en.z, r: BR * 0.5 };
    b.path = null;
  }
  return b.goal;
}
function navStep(b, tb, dt) {
  b.ptime = (b.ptime || 0) - dt;
  if (!b.path || b.ptime <= 0) { b.path = navPath(b.x, b.z, tb.x, tb.z); b.pi = 0; b.ptime = 5 + Math.random() * 3; }
  if (!b.path) return tb;
  while (b.pi < b.path.length - 1 && dist2(b.x, b.z, b.path[b.pi].x, b.path[b.pi].z) < 7) b.pi++;
  return b.path[b.pi];
}
function rudAvoid(B, b) {
  var offs = [0.65, 0, -0.65], bl = [false, false, false], h0 = rudH(b.x, b.z);
  for (var i = 0; i < 3; i++) for (var d = 4; d <= 10 && !bl[i]; d += 3) {
    var a = b.th + offs[i], x = b.x + Math.cos(a) * d, z = b.z - Math.sin(a) * d, l = obsList(B, x, z);
    if ((rudH(x, z) - h0) / d > 0.5 || Math.abs(x) > BAL - 2 || Math.abs(z) > BAL - 2) { bl[i] = true; break; }
    for (var j = 0; j < l.length; j++) if (l[j].r > 0 && dist2(x, z, l[j].x, l[j].z) < l[j].r + 1.5) { bl[i] = true; break; }
  }
  var r = { s: 0, blocked: false };
  if (bl[1]) { r.s = (bl[0] && !bl[2]) ? -1 : (bl[2] && !bl[0]) ? 1 : (b.avDir || 1); r.blocked = true; } else if (bl[0] && !bl[2]) r.s = -0.7; else if (bl[2] && !bl[0]) r.s = 0.7;
  return r;
}
function allyAhead(B, b, R) {
  R = R || 9; var best = null, bd = R;
  B.tanks.forEach(function (o) {
    if (o === b || o.dead || o.team !== b.team) return;
    var dx = o.x - b.x, dz = o.z - b.z, d = Math.sqrt(dx * dx + dz * dz); if (d >= bd) return;
    var rel = wrap(Math.atan2(-dz, dx) - b.th); if (Math.abs(rel) > 0.9) return;
    bd = d; best = { d: d, rel: rel, s: (rel >= 0 ? -1 : 1) * clamp(1.3 - d / 8, 0.35, 1) };
  });
  return best;
}
// наведение по высоте на точку прицеливания
P.aimElev = function (t, ty, tx, tz, dt) {
  var el = t.veh.elev || [-0.105, 0.35], mz = this.muzzle(t), hd = dist2(mz.x, mz.z, tx, tz), te = hd > 6 ? clamp(Math.atan2(ty - mz.y, hd), el[0], el[1]) : t.elev;
  t.elev = toward(t.elev, te, 0.9, dt);
};
P.thinkBot = function (b, dt) {
  var B = this, vh = b.veh, tg = null, td = 1e9; b.rt += dt;
  B.tanks.forEach(function (o) { if (o.team === b.team || o.dead || !(o.lit > 0)) return; var d = dist2(b.x, b.z, o.x, o.z); if (d < td) { td = d; tg = o; } });
  var thr = 0, st = 0;
  if (!tg || td > 90) {
    var tb = botGoal(B, b), bd = dist2(b.x, b.z, tb.x, tb.z);
    if (bd > tb.r) { var wp = navStep(b, tb, dt), an2 = Math.atan2(-(wp.z - b.z), wp.x - b.x), er2 = wrap(an2 - b.th); if (b.avoid > 0) { b.avoid -= dt; thr = -1; st = b.avDir; } else { thr = Math.abs(er2) > 1.9 ? 0.2 : 1; st = clamp(er2 * 2, -1, 1); } b.phi = toward(b.phi, 0, vh.turret * 0.6, dt); tg = null; }
  }
  if (tg) {
    var pf = (b.role === 'hold' ? 36 : b.role === 'flank' ? 24 : b.role === 'support' ? 28 : 16) + (b.jit || 0);
    var ang = Math.atan2(-(tg.z - b.z), tg.x - b.x), err = wrap(ang - b.th);
    if (b.avoid > 0) { b.avoid -= dt; thr = -1; st = b.avDir; }
    else if (b.hp < vh.hp * 0.3 && b.role !== 'rush') { thr = -0.8; st = clamp(-err * 2, -1, 1); }
    else if (td > pf + 6) { thr = Math.abs(err) > 1.9 ? 0.2 : 1; st = clamp(err * 2, -1, 1); }
    else if (td < pf - 8) { thr = -0.6; st = clamp(-err * 2, -1, 1); }
    else { thr = b.role === 'hold' ? 0 : b.role === 'flank' ? 0.5 : 0.25; st = clamp(err * 1.5 + (b.role === 'flank' ? 0.5 * b.side : 0), -1, 1); }
    b.phi = toward(b.phi, wrap(ang - b.th), vh.turret * 0.6, dt);
    B.aimElev(b, rudH(tg.x, tg.z) + 1.4, tg.x, tg.z, dt);
    b.cd -= dt;
    if (b.cd <= 0 && b.reloadT <= 0 && b.ammo > 0 && td < 50 && Math.abs(wrap(wrap(ang - b.th) - b.phi)) < 0.07) { B.fire(b, 3); b.ammo--; b.cd = vh.delay + 0.5 + Math.random() * 1.2; if (b.ammo === 0) b.reloadT = vh.reload; }
  } else b.elev = toward(b.elev, 0, 0.9, dt);
  var av = rudAvoid(B, b); st = clamp(st + av.s, -1, 1); if (av.blocked) thr = Math.min(thr, 0.4);
  var al = allyAhead(B, b);
  if (al && b.avoid <= 0) { st = clamp(st + al.s, -1, 1); if (al.d < 5) thr = Math.min(thr, al.d < 3.4 ? 0.08 : 0.3); }
  var r = B.drive(b, thr, st, dt);
  if (r.col.kind && r.sp < 1.5) { b.stuck += dt; if (b.stuck > 0.5) { b.stuck = 0; b.ptime = 0; var al2 = allyAhead(B, b, 7); b.avoid = al2 ? 1.8 : 1.1; b.avDir = al2 ? (al2.rel > 0 ? -1 : 1) : (Math.random() < 0.5 ? 1 : -1); } } else b.stuck = 0;
};
P.thinkHuman = function (p, dt) {
  var vh = p.veh, i = p.input;
  this.drive(p, i.thr, i.st, dt);
  if (p.dead) return;
  p.phi = toward(p.phi, wrap(Math.atan2(-(i.az - p.z), i.ax - p.x) - p.th), vh.turret, dt);
  this.aimElev(p, i.ay, i.ax, i.az, dt);
  p.cd = Math.max(0, p.cd - dt);
  if (p.reloadT > 0) { p.reloadT -= dt; if (p.reloadT <= 0) { p.reloadT = 0; p.ammo = vh.ammo; } }
  else if (i.reload && p.ammo < vh.ammo) p.reloadT = vh.reload;
  i.reload = false;
  if (i.fire && p.cd <= 0 && p.reloadT <= 0 && p.ammo > 0) { this.fire(p, 0); p.ammo--; p.cd = vh.delay; if (p.ammo === 0) p.reloadT = vh.reload; }
};

// --- общий шаг ---
P.step = function (dt) {
  var B = this; if (B.result) return; B.tick++;
  if (B.count > 0) { B.count -= dt; if (B.count > 0) return; }
  B.time -= dt; if (B.time <= 0) { B.result = { win: null, why: 'Время вышло' }; return; }
  B.tanks.forEach(function (t) {
    t.ramCd -= dt; t.recoil = Math.max(0, t.recoil - dt * 0.9);
    if (t.dead) return;
    if (t.ai) { if (t.reloadT > 0) { t.reloadT -= dt; if (t.reloadT <= 0) { t.reloadT = 0; t.ammo = t.veh.ammo; } } B.thinkBot(t, dt); } else B.thinkHuman(t, dt);
  });
  B.stepShells(dt); B.spot(dt);
  // захват баз
  var n = { a: [0, 0], b: [0, 0] };  // n[база][команда]
  B.tanks.forEach(function (t) { if (t.dead) return; ['a', 'b'].forEach(function (bs) { if (dist2(t.x, t.z, BASE[bs].x, BASE[bs].z) < BR) n[bs][t.team === 'a' ? 0 : 1]++; }); });
  // cap.a — прогресс захвата базы B командой A; cap.b — захват базы A командой B
  if (n.b[0] > 0 && n.b[1] === 0) B.cap.a += Math.min(n.b[0], 3) * 1.8 * dt; else B.cap.a = Math.max(0, B.cap.a - 2 * dt);
  if (n.a[1] > 0 && n.a[0] === 0) B.cap.b += Math.min(n.a[1], 3) * 1.8 * dt; else B.cap.b = Math.max(0, B.cap.b - 2 * dt);
  if (B.cap.a >= 100) B.result = { win: 'a', why: 'База захвачена' }; else if (B.cap.b >= 100) B.result = { win: 'b', why: 'База захвачена' };
  var alive = { a: 0, b: 0 }; B.tanks.forEach(function (t) { if (!t.dead) alive[t.team]++; });
  if (!B.result && alive.a === 0) B.result = { win: 'b', why: 'Все танки уничтожены' }; else if (!B.result && alive.b === 0) B.result = { win: 'a', why: 'Все танки уничтожены' };
  if (B.result) B.ev({ k: 'end', win: B.result.win, why: B.result.why });
};

// Снимок для игрока. Чужие танки показываются только если их видит команда (lit).
P.snapshot = function (pid) {
  var B = this, me = B.byPlayer[pid], team = me ? me.team : 'a', tanks = [];
  B.tanks.forEach(function (t) {
    var vis = t.team === team || t.lit > 0 || t.dead; if (!vis) return;
    tanks.push([t.n, +t.x.toFixed(2), +t.z.toFixed(2), +t.th.toFixed(3), +t.phi.toFixed(3), +t.elev.toFixed(3), Math.round(t.hp), t.dead ? 1 : 0, +t.vl.toFixed(2), +t.vr.toFixed(2), +t.v.toFixed(2), +t.steer.toFixed(2)]);
  });
  var ev = B.events.filter(function (e) { return !(e.k === 'shot' || e.k === 'hit') || true; });
  return { t: 'snap', n: B.tick, time: Math.round(B.time), count: Math.max(0, Math.ceil(B.count)), cap: [Math.round(B.cap.a), Math.round(B.cap.b)], tanks: tanks, ev: ev,
    me: me ? { n: me.n, hp: Math.round(me.hp), ammo: me.ammo, rel: +me.reloadT.toFixed(1), cd: +me.cd.toFixed(2) } : null };
};
P.flush = function () { this.events = []; };
P.roster = function () { return this.tanks.map(function (t) { return { x: t.x, z: t.z, th: t.th, n: t.n, team: t.team, tank: t.slot.tank, name: t.name, cls: t.veh.cls, tier: t.veh.tier, hp: t.veh.hp, human: !!t.slot && t.slot.kind === 'player' }; }); };

module.exports = { Battle: Battle, STEP: STEP, BASE: BASE, BR: BR, rudH: rudH, VEHS: VEHS };
