'use strict';
// Аккаунты: регистрация/вход/выход + облачный прогресс. Без зависимостей (crypto из Node).
// Хранилище — JSON-файл (DATA_DIR или ./data). На бесплатных хостингах диск может сбрасываться — для настоящей
// постоянности подключите внешнюю базу (см. README), интерфейс load()/save() ниже заменяется на неё.
var fs = require('fs'), path = require('path'), crypto = require('crypto');
var DIR = process.env.DATA_DIR || path.join(__dirname, 'data'), FILE = path.join(DIR, 'users.json');
var VEH = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'vehicles.json'), 'utf8'));
var DB = { users: {}, sessions: {} }, dirty = false, tries = {};
/* Внешняя постоянная база: Upstash Redis по HTTPS (без зависимостей). Если переменных нет — JSON-файл. */
var RURL = (process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, ''), RTOK = process.env.UPSTASH_REDIS_REST_TOKEN || '', RKEY = 'toa_db';
function fix() { DB.users = DB.users || {}; DB.sessions = DB.sessions || {}; }
try { DB = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) {}
fix();
function init() {
  if (!RURL) return Promise.resolve('file');
  return fetch(RURL + '/get/' + RKEY, { headers: { Authorization: 'Bearer ' + RTOK } }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (j) {
    if (j && j.result) DB = JSON.parse(j.result); else DB = { users: {}, sessions: {} };
    fix(); return 'redis';
  });
}
var saving = false;
function flush() {
  if (!dirty || saving) return; dirty = false;
  if (RURL) {
    saving = true;
    fetch(RURL + '/set/' + RKEY, { method: 'POST', headers: { Authorization: 'Bearer ' + RTOK }, body: JSON.stringify(DB) })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); }).catch(function (e) { dirty = true; console.log('redis:', e.message); }).then(function () { saving = false; });
    return;
  }
  try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(FILE + '.tmp', JSON.stringify(DB)); fs.renameSync(FILE + '.tmp', FILE); } catch (e) { console.log('users.json:', e.message); }
}
setInterval(flush, 3000).unref(); process.on('exit', function () { if (!RURL) flush(); });
function touch() { dirty = true; }

function newProg() { return { v: 2, gold: 0, xp: 0, silver: 0, researched: {}, owned: { vickers: true, t26: true }, sel: 'vickers', mods: {}, inst: {}, fix1: 1 }; }
function hash(pw, salt) { return crypto.scryptSync(pw, salt, 32).toString('hex'); }
function cookieOf(req, n) { var m = (req.headers.cookie || '').match(new RegExp('(?:^|; )' + n + '=([^;]*)')); return m ? m[1] : null; }
function userOf(req) { var t = cookieOf(req, 'toa_s'), k = t && DB.sessions[t]; if (k && DB.users[k]) return DB.users[k]; return null; }
function costOf(id) { var c = (VEH[id] && VEH[id].cost) || {}; return { xp: c.xp || 0, silver: c.silver === undefined ? 500 : c.silver }; }

/* прогресс от клиента: можно только тратить; прирост опыта/серебра даёт один сервер (награды за бои) */
function sanitize(inp, old) {
  var o = newProg(); inp = inp || {};
  var keyOk = function (k) { return /^[a-z0-9]+$/.test(k) && VEH[k]; };
  o.owned = {}; o.researched = {};
  Object.keys(inp.owned || {}).forEach(function (k) { if (inp.owned[k] && keyOk(k)) o.owned[k] = true; });
  Object.keys(inp.researched || {}).forEach(function (k) { if (inp.researched[k] && keyOk(k)) o.researched[k] = true; });
  var silver = old.silver, xp = old.xp;
  Object.keys(o.owned).forEach(function (k) { if (!old.owned[k]) { if (!old.researched[k] && !o.researched[k] && VEH[k].cost) { delete o.owned[k]; return; } silver -= costOf(k).silver; } });
  Object.keys(old.owned).forEach(function (k) { if (!o.owned[k]) { silver += Math.round(costOf(k).silver * 0.5); o.researched[k] = true; } });
  Object.keys(o.researched).forEach(function (k) { if (!old.researched[k] && !old.owned[k]) xp -= costOf(k).xp; });
  var n = function (v) { v = Math.floor(+v); return isFinite(v) && v > 0 ? v : 0; };
  o.silver = Math.min(n(inp.silver), Math.max(0, silver)); o.xp = Math.min(n(inp.xp), Math.max(0, xp)); o.gold = Math.min(n(inp.gold), old.gold || 0);
  if (!Object.keys(o.owned).length) o.owned = old.owned;
  o.sel = o.owned[inp.sel] ? inp.sel : Object.keys(o.owned)[0];
  Object.keys(inp.mods || {}).forEach(function (k) { if (inp.mods[k] && /^[a-z0-9]+:[a-z]\d$/.test(k) && VEH[k.split(':')[0]]) o.mods[k] = true; });
  Object.keys(inp.inst || {}).forEach(function (k) { if (inp.inst[k] && o.mods[k]) o.inst[k] = true; });
  return o;
}
function credit(name, xp, silver) { var u = DB.users[String(name).toLowerCase()]; if (!u) return; u.prog.xp += xp | 0; u.prog.silver += silver | 0; touch(); }

function json(res, code, o, extra) { res.statusCode = code; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); if (extra) Object.keys(extra).forEach(function (h) { res.setHeader(h, extra[h]); }); res.end(JSON.stringify(o)); }
function body(req, cb) { var b = '', dead = false; req.on('data', function (d) { b += d; if (b.length > 40000 && !dead) { dead = true; req.destroy(); } }); req.on('end', function () { if (dead) return; var o = null; try { o = JSON.parse(b || '{}'); } catch (e) {} cb(o); }); }
function sessionCookie(req, tok, age) { var sec = (req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted) ? '; Secure' : ''; return { 'Set-Cookie': 'toa_s=' + tok + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + age + sec }; }
function limited(req) { var ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(), now = Date.now(), t = (tries[ip] = (tries[ip] || []).filter(function (x) { return now - x < 60000; })); t.push(now); return t.length > 12; }

function handle(req, res, u) {
  if (u.indexOf('/api/') !== 0) return false;
  if (u === '/api/me' && req.method === 'GET') { var me = userOf(req); return json(res, me ? 200 : 401, me ? { name: me.name, prog: me.prog } : { error: 'нет входа' }), true; }
  if (u === '/api/logout' && req.method === 'POST') { var t = cookieOf(req, 'toa_s'); if (t) { delete DB.sessions[t]; touch(); } return json(res, 200, { ok: 1 }, sessionCookie(req, '', 0)), true; }
  if ((u === '/api/register' || u === '/api/login') && req.method === 'POST') {
    if (limited(req)) return json(res, 429, { error: 'Слишком много попыток, подожди минуту' }), true;
    body(req, function (o) {
      if (!o) return json(res, 400, { error: 'Неверный запрос' });
      var name = String(o.name || '').trim(), pw = String(o.pass || ''), key = name.toLowerCase();
      if (u === '/api/register') {
        if (!/^[A-Za-zА-Яа-яЁё0-9_\-]{3,16}$/.test(name)) return json(res, 400, { error: 'Имя: 3–16 символов, буквы, цифры, _ и -' });
        if (pw.length < 6 || pw.length > 64) return json(res, 400, { error: 'Пароль: от 6 символов' });
        if (DB.users[key]) return json(res, 409, { error: 'Такое имя уже занято' });
        var salt = crypto.randomBytes(16).toString('hex'); DB.users[key] = { name: name, salt: salt, hash: hash(pw, salt), created: Date.now(), prog: newProg() }; touch();
      } else {
        var us = DB.users[key]; if (!us || hash(pw, us.salt) !== us.hash) return json(res, 401, { error: 'Неверное имя или пароль' });
      }
      var tok = crypto.randomBytes(32).toString('hex'); DB.sessions[tok] = key; touch();
      json(res, 200, { name: DB.users[key].name, prog: DB.users[key].prog }, sessionCookie(req, tok, 2592000));
    });
    return true;
  }
  if (u === '/api/prog' && req.method === 'PUT') {
    var us2 = userOf(req); if (!us2) return json(res, 401, { error: 'нет входа' }), true;
    body(req, function (o) { if (!o) return json(res, 400, { error: 'bad' }); us2.prog = sanitize(o, us2.prog); touch(); json(res, 200, { prog: us2.prog }); });
    return true;
  }
  return json(res, 404, { error: 'нет такого метода' }), true;
}
module.exports = { init: init, handle: handle, userOf: userOf, credit: credit, flush: flush };
