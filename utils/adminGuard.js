'use strict';
/**
 * utils/adminGuard.js — ADMIN WATCHDOG: protects a group against a NEWLY appointed admin who starts destroying it
 * (mass-removal / mass-demotion, e.g. with another person's bot running kickall).
 *
 * HOW IT WORKS (and what it can NOT do):
 *   • WhatsApp gives no way to see or block commands inside another person's bot BEFORE they run. This module therefore reacts
 *     to the EFFECT: WhatsApp's own `group-participants.update` events (promote / demote / remove, each with the actor = `author`).
 *     It is event-driven (no polling) and acts the moment the threshold is crossed — the first few removals may already be done.
 *   • Per group (communities: each sub-group and the announcement group is its own group with its own record):
 *       1. `promote`  → the new admin is monitored for 24 h  (skipped for owners / trusted / group creator / our own bots)
 *       2. while monitored: removals (not self-leaves) and demotions made BY that admin are counted in a sliding window
 *       3. threshold crossed (default 5 removals in 20 s, or 3 admins demoted in 60 s) →
 *          verify actor is still monitored + not exempt + bot is admin → demote the actor → ONLY THEN send the warning → log it
 *   • Never touched: bot owner(s), the group creator, trusted admins (`.adminguard trust`), the bot itself, other bots of this panel,
 *     admins that were NOT newly appointed (older admins are not monitored), and anyone who removes just one or two members.
 *   • If the bot is not an admin it cannot demote: that is only logged (no warning is sent, nothing is claimed).
 *
 * Settings / watch records / trusted lists persist in data/adminGuard.json; every automatic action is in data/adminGuardLog.json.
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'adminGuard.json');
const LOG_FILE = path.join(__dirname, '..', 'data', 'adminGuardLog.json');
const WATCH_MS = 24 * 3600 * 1000;
const DEFAULTS = { removals: 5, seconds: 20, demotes: 3, demoteSeconds: 60 };
const MAIN_OWNER = '923196615238';
const _deps = { now: () => Date.now() };      // overridable in tests

const digits = (v) => String(v || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
const tagOf = (jid) => '@' + digits(jid);

// ── persistence ──────────────────────────────────────────────────────────────────────────────────────
let _state = null;
function load() {
  if (_state) return _state;
  try { _state = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { _state = null; }
  if (!_state || typeof _state !== 'object' || !_state.groups) _state = { groups: {} };
  return _state;
}
function save() { try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(_state, null, 1)); } catch (e) { console.error('[AdminGuard] save failed:', e.message); } }
function reloadFromDisk() { _state = null; return load(); }

/** per-group record (created on demand when create=true) */
function grp(jid, create) {
  const s = load();
  if (!s.groups[jid] && create) s.groups[jid] = { enabled: false, ...DEFAULTS, trusted: [], watch: {} };
  const g = s.groups[jid];
  if (g) { for (const k of Object.keys(DEFAULTS)) if (!(k in g)) g[k] = DEFAULTS[k]; g.trusted = g.trusted || []; g.watch = g.watch || {}; }
  return g || null;
}

function log(entry) {
  let arr = [];
  try { arr = JSON.parse(fs.readFileSync(LOG_FILE, 'utf8')); if (!Array.isArray(arr)) arr = []; } catch (_) {}
  arr.push({ ts: _deps.now(), at: new Date(_deps.now()).toISOString(), ...entry });
  if (arr.length > 300) arr = arr.slice(-300);
  try { fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true }); fs.writeFileSync(LOG_FILE, JSON.stringify(arr, null, 1)); } catch (_) {}
  console.log(`[AdminGuard] ${entry.event} ${entry.group ? String(entry.group).split('@')[0] : ''} ${entry.actor ? '← ' + entry.actor : ''} ${entry.reason || ''}`.trim());
}
function readLog(groupJid, n = 10) {
  let arr = []; try { arr = JSON.parse(fs.readFileSync(LOG_FILE, 'utf8')); } catch (_) {}
  return arr.filter(e => !groupJid || e.group === groupJid).slice(-n);
}

// ── identity helpers ─────────────────────────────────────────────────────────────────────────────────────
function idsOf(p) {
  if (!p) return [];
  if (typeof p === 'string') return [digits(p)].filter(Boolean);
  // phone-number ids first (readable in status / mentions), LID ids after them — all variants are kept for matching
  const phone = [p.phoneNumber, (String(p.id || '').endsWith('@s.whatsapp.net') ? p.id : null), (String(p.jid || '').endsWith('@s.whatsapp.net') ? p.jid : null)].map(digits);
  const rest = [p.id, p.lid, p.jid].map(digits);
  return [...new Set([...phone, ...rest].filter(Boolean))];
}
function normList(arr) { return (Array.isArray(arr) ? arr : []).map(p => ({ jid: typeof p === 'string' ? p : (p.id || p.phoneNumber || p.lid), ids: idsOf(p) })).filter(x => x.ids.length); }
const intersects = (a, b) => a.some(x => b.includes(x));
/** group LID mode: an event may name a person only by LID while owner / creator / trusted lists hold phone numbers (or the other way round).
 *  Complete an id list with every id the group's participant list knows for the same person. */
function completeIds(meta, ids) {
  const out = new Set(ids);
  for (let round = 0; round < 2; round++) {
    for (const p of (meta && meta.participants) || []) { const pi = idsOf(p); if (intersects(pi, [...out])) pi.forEach((i) => out.add(i)); }
  }
  return [...out];
}

function ownerNumbers() {
  const out = new Set([MAIN_OWNER]);
  try { const c = require('../config'); for (const n of [].concat(c.ownerNumber || [], c.ownerNumbers || [], c.owner || [])) { const d = digits(n); if (d) out.add(d); } } catch (_) {}
  return out;
}
function ownBotNumbers(sock) {
  const out = new Set([digits(sock && sock.user && sock.user.id), digits(sock && sock.user && sock.user.lid)].filter(Boolean));
  try { const sm = require('../Panel/sessionManager'); for (const s of sm.sessions.values()) { const u = s && s.sock && s.sock.user; for (const v of [u && u.id, u && u.lid]) { const d = digits(v); if (d) out.add(d); } } } catch (_) {}
  return out;
}
function creatorIds(meta) { return [...new Set([digits(meta && meta.owner), digits(meta && meta.ownerPn), digits(meta && meta.subjectOwner)].filter(Boolean))]; }

/** why this actor must never be punished (null = not exempt) */
function exemptReason(g, ids, sock, meta) {
  if (intersects(ids, [...ownerNumbers()])) return 'bot owner';
  if (intersects(ids, [...ownBotNumbers(sock)])) return 'bot / panel account';
  if (intersects(ids, (g.trusted || []))) return 'trusted admin';
  if (meta && intersects(ids, creatorIds(meta))) return 'group creator';
  return null;
}

// ── monitoring records ────────────────────────────────────────────────────────────────────────────────
const activity = new Map();   // `${group}|${actorKey}` → { removals:[{t,n}], demotes:[{t,n}] }  (memory only; windows are seconds long)
const acted = new Map();      // `${group}|${actorKey}` → ts  (several panel bots in one group must not act twice)

function findWatch(g, ids) {
  const t = _deps.now();
  for (const [key, w] of Object.entries(g.watch)) if (w.until > t && intersects(ids, w.ids)) return { key, w };
  return null;
}
function prune(groupJid) {
  const g = grp(groupJid, false); if (!g) return 0;
  const t = _deps.now(); let n = 0;
  for (const [key, w] of Object.entries(g.watch)) if (w.until <= t) { delete g.watch[key]; n++; log({ event: 'monitoring_ended', group: groupJid, actor: key, reason: '24h period over, no threat' }); }
  if (n) save();
  return n;
}
function pruneAll() { const s = load(); let n = 0; for (const j of Object.keys(s.groups)) n += prune(j); return n; }
let _timer = null;
function ensureTimer() { if (_timer) return; _timer = setInterval(() => { try { pruneAll(); } catch (_) {} }, 10 * 60 * 1000); if (_timer.unref) _timer.unref(); }

function startWatch(groupJid, ids, jid, by, manual) {
  const g = grp(groupJid, true); const t = _deps.now();
  const key = ids[0];
  g.watch[key] = { ids, jid: jid || null, since: t, until: t + WATCH_MS, by: by || null, manual: !!manual };
  save();
  log({ event: manual ? 'monitoring_started_manual' : 'monitoring_started', group: groupJid, actor: key, reason: `24h until ${new Date(t + WATCH_MS).toISOString()}` });
  return g.watch[key];
}
function stopWatch(groupJid, ids, why) {
  const g = grp(groupJid, false); if (!g) return false;
  const hit = findWatch(g, ids) || (() => { for (const [key, w] of Object.entries(g.watch)) if (intersects(ids, w.ids)) return { key, w }; return null; })();
  if (!hit) return false;
  delete g.watch[hit.key]; save(); log({ event: 'monitoring_stopped', group: groupJid, actor: hit.key, reason: why });
  return true;
}

// ── detection ──────────────────────────────────────────────────────────────────────────────────────
function record(groupJid, actorKey, kind, n) {
  const k = `${groupJid}|${actorKey}`; const a = activity.get(k) || { removals: [], demotes: [] };
  a[kind].push({ t: _deps.now(), n }); activity.set(k, a);
  if (activity.size > 2000) for (const [kk, v] of activity) if (!v.removals.length && !v.demotes.length) activity.delete(kk);
  return a;
}
const sumWithin = (arr, sec) => { const t = _deps.now(); return arr.filter(e => t - e.t <= sec * 1000).reduce((s, e) => s + e.n, 0); };

async function botIsAdmin(sock, meta) {
  const me = new Set([digits(sock.user && sock.user.id), digits(sock.user && sock.user.lid)].filter(Boolean));
  const p = (meta.participants || []).find(x => intersects(idsOf(x), [...me]));
  return !!(p && (p.admin === 'admin' || p.admin === 'superadmin'));
}

async function trigger(sock, groupJid, actorIds, kind, counts) {
  const g = grp(groupJid, false); if (!g || !g.enabled) return false;
  const hit = findWatch(g, actorIds); if (!hit) return false;                                // actor must still be monitored (and not expired)
  const actorKey = hit.key, dk = `${groupJid}|${actorKey}`;
  if (acted.has(dk) && _deps.now() - acted.get(dk) < 60_000) return false;                    // already handled (another panel bot / duplicate event)

  let meta;
  try { meta = await sock.groupMetadata(groupJid); } catch (e) { log({ event: 'action_skipped', group: groupJid, actor: actorKey, reason: 'group metadata unavailable: ' + e.message }); return false; }
  actorIds = completeIds(meta, actorIds);                                                      // LID ↔ phone, so owner/creator/trusted are always recognised
  const ex = exemptReason(g, actorIds, sock, meta);
  if (ex) { log({ event: 'skipped_exempt', group: groupJid, actor: actorKey, reason: `${kind} but actor is ${ex}` }); return false; }
  if (!(await botIsAdmin(sock, meta))) { log({ event: 'cannot_demote', group: groupJid, actor: actorKey, reason: `${kind} detected but bot is not an admin here` }); return false; }

  const actorPart = (meta.participants || []).find(p => intersects(idsOf(p), actorIds));
  if (actorPart && !actorPart.admin) { stopWatch(groupJid, actorIds, 'actor is no longer an admin'); return false; }
  const actorJid = (actorPart && (actorPart.id || actorPart.phoneNumber)) || hit.w.jid;
  if (!actorJid) { log({ event: 'action_skipped', group: groupJid, actor: actorKey, reason: 'actor JID unknown' }); return false; }

  const why = kind === 'mass_removal' ? `${counts.removals} members removed within ${g.seconds}s (limit ${g.removals})` : `${counts.demotes} admins demoted within ${g.demoteSeconds}s (limit ${g.demotes})`;
  let ok = false, err = null;
  try {
    const res = await sock.groupParticipantsUpdate(groupJid, [actorJid], 'demote');
    ok = String((Array.isArray(res) && res[0] && res[0].status) ?? '200') === '200';
    if (!ok) err = 'status ' + res[0].status;
  } catch (e) { err = e && e.message; }
  if (!ok) { log({ event: 'demote_failed', group: groupJid, actor: actorKey, reason: `${why}; ${err}` }); return false; }

  acted.set(dk, _deps.now());
  delete g.watch[actorKey]; save();
  log({ event: 'demoted', group: groupJid, actor: actorKey, reason: `${kind}: ${why}` });
  try {
    const att = require('./attitudeMessages');
    await sock.sendMessage(groupJid, { text: att.guardWarn({ user: tagOf(actorJid), count: kind === 'mass_removal' ? counts.removals : counts.demotes, sec: kind === 'mass_removal' ? g.seconds : g.demoteSeconds }), mentions: [actorJid] });
  } catch (e) { log({ event: 'warning_not_sent', group: groupJid, actor: actorKey, reason: e && e.message }); }
  return true;
}

async function onUpdate(sock, update) {
  try {
    const groupJid = update && update.id; if (!groupJid || !String(groupJid).endsWith('@g.us')) return;
    const g = grp(groupJid, false); if (!g || !g.enabled) return;
    ensureTimer();
    prune(groupJid);
    const action = update.action; const parts = normList(update.participants);
    const authorIds = [...new Set([digits(update.author), digits(update.authorPn), digits(update.authorLid)].filter(Boolean))];

    if (action === 'promote') {
      let meta = null; try { meta = await sock.groupMetadata(groupJid); } catch (_) {}
      for (const p of parts) {
        const full = completeIds(meta, p.ids);
        if (exemptReason(g, full, sock, meta)) continue;                                       // owners / trusted / creator / our bots need no watch
        startWatch(groupJid, full, p.jid, authorIds[0] || null, false);
      }
      return;
    }
    if (action === 'demote') {
      for (const p of parts) stopWatch(groupJid, p.ids, 'was demoted (no longer admin)');
      if (!authorIds.length) return;
      const w = findWatch(g, authorIds); if (!w) return;
      const others = parts.filter(p => !intersects(p.ids, authorIds)).length;                  // demoting yourself is not an attack
      if (!others) return;
      const a = record(groupJid, w.key, 'demotes', others);
      const total = sumWithin(a.demotes, g.demoteSeconds);
      if (total >= g.demotes) await trigger(sock, groupJid, authorIds, 'mass_demote', { demotes: total });
      return;
    }
    if (action === 'remove') {
      if (!authorIds.length) return;
      const w = findWatch(g, authorIds); if (!w) return;                                       // only newly appointed (monitored) admins
      const removed = parts.filter(p => !intersects(p.ids, authorIds)).length;                 // leaving the group yourself does not count
      if (!removed) return;
      const a = record(groupJid, w.key, 'removals', removed);
      const total = sumWithin(a.removals, g.seconds);
      if (total >= g.removals) await trigger(sock, groupJid, authorIds, 'mass_removal', { removals: total });
    }
  } catch (e) { console.error('[AdminGuard] onUpdate error:', e && e.message); }
}

const _attached = new WeakSet();
/** call once per connected socket (utils/versionChecker.watch does this) */
function attach(sock) {
  if (!sock || !sock.ev || _attached.has(sock)) return false;
  _attached.add(sock);
  sock.ev.on('group-participants.update', (u) => { onUpdate(sock, u); });
  return true;
}

// ── management API (used by .adminguard) ─────────────────────────────────────────────────────────────────────────────────────────
function setEnabled(groupJid, on) { const g = grp(groupJid, true); g.enabled = !!on; save(); log({ event: on ? 'guard_enabled' : 'guard_disabled', group: groupJid }); ensureTimer(); return g; }
function trust(groupJid, ids) { const g = grp(groupJid, true); for (const i of ids) if (!g.trusted.includes(i)) g.trusted.push(i); for (const i of ids) stopWatch(groupJid, [i], 'trusted by owner'); save(); return g.trusted; }
function untrust(groupJid, ids) { const g = grp(groupJid, true); g.trusted = g.trusted.filter(x => !ids.includes(x)); save(); return g.trusted; }
function setThresholds(groupJid, o) {
  const g = grp(groupJid, true);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, parseInt(v, 10) || lo));
  if (o.removals != null) g.removals = clamp(o.removals, 2, 100);
  if (o.seconds != null) g.seconds = clamp(o.seconds, 3, 600);
  if (o.demotes != null) g.demotes = clamp(o.demotes, 2, 50);
  if (o.demoteSeconds != null) g.demoteSeconds = clamp(o.demoteSeconds, 5, 600);
  save(); return g;
}
function status(groupJid) {
  const g = grp(groupJid, false); prune(groupJid);
  if (!g) return { enabled: false, ...DEFAULTS, trusted: [], watching: [] };
  const t = _deps.now();
  return { enabled: g.enabled, removals: g.removals, seconds: g.seconds, demotes: g.demotes, demoteSeconds: g.demoteSeconds, trusted: [...g.trusted],
    watching: Object.entries(g.watch).map(([key, w]) => ({ key, hoursLeft: Math.max(0, (w.until - t) / 3600000), manual: !!w.manual })) };
}

module.exports = { completeIds, attach, onUpdate, setEnabled, trust, untrust, setThresholds, status, startWatch, stopWatch, readLog, prune, pruneAll, reloadFromDisk, digits, idsOf, exemptReason, creatorIds, ownerNumbers, WATCH_MS, DEFAULTS, _deps, _state: () => load() };
