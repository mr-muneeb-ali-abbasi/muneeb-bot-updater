'use strict';
/**
 * antiUserbot — removes real BOT accounts only. A normal person must never be hit.
 *
 * Removed instantly ONLY on strong evidence a human cannot produce:
 *   1. an interactive / buttons / list / template message (WhatsApp users can't send these;
 *      bots relay them). Button *responses* are normal and ignored.
 *   2. a known bot signature ("Powered by Xeon bot", "Baileys-MD" …) in a message that is
 *      NOT forwarded (a forwarded menu is a person sharing, not a bot)
 *   3. inhuman flood: 12+ messages inside 6 seconds, or the same text 6× in 20 s
 *
 * STRICT additions (v2):
 *   4. payment-card messages (requestPaymentMessage / sendPaymentMessage …) — insaan group mein ye bhej hi nahi sakta;
 *      doosre bots inhe fancy card/link chhupane ke liye use karte hain → INSTANT, forwarded flag ya admin hone par bhi.
 *   5. fake forwarding score (900+, bots ka 999 trick)
 *   6. Baileys ka default message-ID (3EB0 + 36 hex / BAE…) + koi bhi doosra halka signal (fake ad-card) ya 2 baar → remove
 *   7. removal ab alert-video par depend NAHI karta: video best-effort (8s), bot hamesha hataya jata hai
 *
 * Never touched: owners, the bot itself and the other accounts of this panel. Admins sirf payment-card bhejne par (admin-bot) pakde jate hain.
 * What was removed from the old version (it kicked normal people): 2 identical messages,
 * 5 messages in 5 s, forwarded-many-times memes, "!"/"/" prefixes, separator lines,
 * "md pro", bot-like display names, odd JIDs.
 */
const fs = require('fs');
const path = require('path');

const ALERT_VIDEO = path.join(__dirname, '..', 'data', 'antiuserbot-alert.mp4');
const attitude = require('./attitudeMessages');
const mediaFetch = require('./mediaFetch');
const _cfg = (() => { try { return require('../config'); } catch (_) { return {}; } })();
// local file data/antiuserbot-alert.mp4 first; else downloaded once from config.antiUserbotVideoUrl and saved there.
// NOTE: pehle yahan `|| _cfg.kickVideoUrl` fallback tha — matlab agar config.js mein antiUserbotVideoUrl
// set nahi kiya gaya to yeh `.kick` wali EXACT SAME video use karta tha, jiski wajah se `.kick` aur
// `.antiuserbot` dono ek hi video dikhate the (user ko "video mix-up" jaisa laga). Ab decouple kar diya
// hai aur ek default antiuserbot-apni-video di gayi hai (neeche). Apna khud ka alag clip chahiye to
// apne config.js (sirf tumhare server par hota hai, GitHub repo mein nahi) mein
// antiUserbotVideoUrl: '<video-url>' set karo — wahi config.js ki value is default se upar priority leti hai.
//
// ⚠️ Yeh default link Discord CDN ka hai (cdn.discordapp.com/attachments/...&ex=...&is=...&hm=...).
// Discord CDN attachment links EXPIRE after a while (the `ex=` param is an expiry timestamp) — jab yeh
// expire ho jayega to video dobara fail hone lagega (removal tab bhi chalta rahega, sirf video nahi
// jayega — neeche `videoOk` fail-safe handle karta hai). Permanent rehne ke liye isi video ko apne
// GitHub video-repo (jaisa .kick wali video ke liye already hai) mein upload kar ke us raw URL se
// replace karna best hoga.
const UB_VIDEO_URL = _cfg.antiUserbotVideoUrl || 'https://cdn.discordapp.com/attachments/1567930108663308308/1583341094429523999/VID-20260822-WA0039.mp4?ex=6b2608cd&is=6b24b74d&hm=b18495d52dc1cc14ff0f74af2ca0962448f51e8ef3fd6b5cc1d45eb266c95fdb&';
const _deps = { getVideo: () => mediaFetch.getBuffer({ key: 'antiuserbot', url: UB_VIDEO_URL, localPath: ALERT_VIDEO }) };   // overridable in tests
const _lastPause = new Map();   // bot number → ts of the last "removal paused" notice (no spam)

const BOT_SIGNATURES = [
  /powered\s+by\s+xeon/i, /xeon\s*bot/i, /cheems[\s\-_]*bot/i, /ᴄʜᴇᴇᴍs/i,
  /mr[\.\s\-]*perfect\s*bot/i, /zaira[\s\-_]*(bot|md)/i, /whatsapp\s*bot\s*md/i,
  /wamellow/i, /\b(miki|pika|kitsune|rika|naze|ryo|suki)\s*bot\b/i,
  /baileys[\s\-]*bot/i, /baileys[\s\-]*md/i, /©\s*\w+\s*bot\b/i,
  /\bprimebotmd\b/i, /\bwhatsapp\s*md\b/i, /\bstarkbot\b/i, /\baxibot\b/i,
  /\bneonbot\b/i, /\bcyberbot\b/i, /\bnexusbot\b/i, /\bstealthbot\b/i,
  /this\s+(is\s+an?\s+)?(automated|auto)\s+(reply|message|response)/i,
  /sent\s+via\s+\w+\s*bot/i, /bot\s*made\s*by/i,
  /^(auto[\s\-_]?reply|autoresponder|bot\s*reply)[:：]/i,
  /\bmazari[\s\-_]*md\b/i, /powered\s+by\s+[\w .\-]{2,25}[\s\-_]*(md|bot)\b/i, /ᴘᴏᴡᴇʀᴇᴅ\s+ʙʏ/i,
  /\bpayment\s+broadcast\b/i, /\bmaster[\s\-_]*mind\s*(md|bot)\b/i,
];

const BOT_ONLY_TYPES = ['buttonsMessage', 'templateMessage', 'listMessage', 'interactiveMessage', 'highlyStructuredMessage'];
const WRAPPERS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'documentWithCaptionMessage', 'deviceSentMessage'];

const _lg = require('./linkGuard');
const SOFT_THRESHOLD = 3, SOFT_TTL = 10 * 60_000;
const _soft = new Map();     // key → { score, at }
const _busy = new Map();     // sender → ts  (ek bot par ek hi baar kaarwai — flood mein 50 video/remove na ho)
const isBaileysId = (id) => /^3EB0[0-9A-F]{36}$/i.test(String(id || '')) || /^BAE5[0-9A-F]{12}$/i.test(String(id || ''));
const maxForwardScore = (m) => { let mx = 0; for (const k of Object.keys(m)) { const c = m[k] && m[k].contextInfo; if (c && Number(c.forwardingScore) > mx) mx = Number(c.forwardingScore); } return mx; };
const hasAdCard = (m) => Object.keys(m).some((k) => m[k] && m[k].contextInfo && m[k].contextInfo.externalAdReply);
function addSoft(key, pts, why) {
  const now = Date.now(), e = _soft.get(key);
  const cur = e && now - e.at < SOFT_TTL ? e.score : 0;
  const score = cur + pts;
  if (score >= SOFT_THRESHOLD) { _soft.delete(key); return `Bot-like signals: ${why.join(' + ')}`; }
  _soft.set(key, { score, at: now });
  if (_soft.size > 2000) for (const [k, v] of _soft) if (now - v.at > SOFT_TTL) _soft.delete(k);
  return null;
}

const FLOOD_N = 12, FLOOD_MS = 6000;
const REPEAT_N = 6, REPEAT_MS = 20000;
const _rate = new Map();   // `${group}:${sender}` → { ts:[], texts:[{t,at}] }

const digits = (v) => String(v || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '');

function unwrap(message) {
  let m = message;
  for (let i = 0; m && i < 5; i++) {
    const w = WRAPPERS.find(k => m[k]?.message);
    if (!w) break;
    m = m[w].message;
  }
  return m || {};
}

function textOf(m) {
  return [m.conversation, m.extendedTextMessage?.text, m.imageMessage?.caption, m.videoMessage?.caption, m.documentMessage?.caption]
    .filter(Boolean).join(' ').trim();
}

function isForwarded(m) {
  for (const k of Object.keys(m)) {
    const ci = m[k]?.contextInfo;
    if (ci && (ci.isForwarded || (ci.forwardingScore || 0) > 0)) return true;
  }
  return false;
}

function ownBotAccounts() {
  const out = new Set();
  try {
    const sm = require('../Panel/sessionManager');
    for (const s of sm.sessions.values()) for (const v of [s?.sock?.user?.id, s?.sock?.user?.lid]) { const d = digits(v); if (d) out.add(d); }
  } catch (_) {}
  return out;
}

/** → reason string when this message is clearly from a bot, else null */
function verdict(msg, key) {
  const m = unwrap(msg.message);
  const fwd = isForwarded(m);

  // payment-card = bot-only payload (forwarded flag se bhi nahi bachta — bots wo flag khud laga dete hain)
  const pay = _lg.paymentKind(msg.message);
  if (pay) return `Sent a payment-card message (${pay}) — bot-only payload`;

  if (!fwd) {
    const t = Object.keys(m).find(k => BOT_ONLY_TYPES.includes(k));
    if (t) return `Sent a bot-only message (${t})`;
  }
  if (maxForwardScore(m) >= 900) return 'Fake forwarding score (bot trick)';
  const text = textOf(m);
  if (text && !fwd && BOT_SIGNATURES.some(r => r.test(text))) return 'Bot signature in message';

  // halke signal — akele kaafi nahi, jama hote hain (10 min mein)
  { const pts = [], why = [];
    if (isBaileysId(msg.key && msg.key.id)) { pts.push(2); why.push('Baileys-generated message ID'); }
    if (!fwd && hasAdCard(m)) { pts.push(1); why.push('fake ad/preview card'); }
    if (pts.length) { const r = addSoft(key, pts.reduce((a, b) => a + b, 0), why); if (r) return r; } }

  const now = Date.now();
  const r = _rate.get(key) || { ts: [], texts: [] };
  r.ts = r.ts.filter(t => now - t < FLOOD_MS); r.ts.push(now);
  if (r.ts.length >= FLOOD_N) { _rate.delete(key); return `Inhuman message flood (${FLOOD_N}+ in ${FLOOD_MS / 1000}s)`; }
  if (text.length >= 4) {
    r.texts = r.texts.filter(x => now - x.at < REPEAT_MS); r.texts.push({ t: text, at: now });
    if (r.texts.filter(x => x.t === text).length >= REPEAT_N) { _rate.delete(key); return `Same message repeated ${REPEAT_N}× (spam bot)`; }
  }
  _rate.set(key, r);
  if (_rate.size > 2000) for (const [k, v] of _rate) if (!v.ts.length || now - v.ts[v.ts.length - 1] > 60_000) _rate.delete(k);
  return null;
}

/**
 * @returns {Promise<boolean>} true when the sender was removed (caller should stop processing)
 */
async function inspect(sock, msg, ctx) {
  const { from, sender, senderIsAdmin, senderIsOwner, botIsAdmin } = ctx;
  if (!msg.message || msg.key.fromMe) return false;
  if (senderIsOwner) return false;
  // admin sirf tab pakda jata hai jab usne payment-card bheja (koi doosra bot admin bana diya gaya ho to bhi insaan ye nahi bhej sakta)
  const isPayCard = !!_lg.paymentKind(msg.message);
  if (senderIsAdmin && !isPayCard) return false;
  const ids = [digits(sender), digits(msg.key.participant), digits(msg.key.participantPn), digits(msg.key.senderPn)].filter(Boolean);
  const own = ownBotAccounts();
  if (ids.some(i => own.has(i))) return false;
  try { if (require('./respectGuard').isOurBot(sender, msg)) return false; } catch (_) {}

  const target = msg.key.participant || sender;
  const bkey = digits(target) || ids[0];
  // is bot par kaarwai pehle se chal rahi hai → bas uska message delete karo (flood mein baar-baar video/remove nahi)
  if (_busy.has(bkey) && Date.now() - _busy.get(bkey) < 60_000) {
    if (botIsAdmin) { try { await sock.sendMessage(from, { delete: msg.key }); } catch (_) {} }
    return true;
  }

  const reason = verdict(msg, `${from}:${ids[0]}`);
  if (!reason) return false;

  console.log(`[AntiUserbot] ${ids[0]} in ${from.split('@')[0]} → ${reason} (botAdmin=${!!botIsAdmin}, senderAdmin=${!!senderIsAdmin})`);
  if (!botIsAdmin) return false;   // cannot act without admin rights
  _busy.set(bkey, Date.now());
  if (_busy.size > 500) for (const [k, t] of _busy) if (Date.now() - t > 120_000) _busy.delete(k);

  const tag = '@' + digits(sender);
  try { await sock.sendMessage(from, { delete: msg.key }); } catch (_) {}

  // 1) alert video — best effort, max 8 s. Removal iske fail hone par NAHI rukta (pehle rukta tha → bots bach jate the).
  //    config.antiUserbotRequireVideo = true se purana "video pehle, warna removal roko" behaviour wapas aa jata hai.
  let videoOk = false;
  try {
    const video = await Promise.race([_deps.getVideo(), new Promise((_, rej) => setTimeout(() => rej(new Error('video timeout')), 8000))]);
    await sock.sendMessage(from, { video, mimetype: 'video/mp4', fileName: 'antiuserbot-alert.mp4', caption: attitude.ubCaption({ user: tag }), mentions: [target] });
    videoOk = true;
  } catch (e) { console.log('[AntiUserbot] alert video failed:', e && e.message); }

  if (!videoOk && _cfg.antiUserbotRequireVideo) {
    const k = digits(sender), last = _lastPause.get(k) || 0;
    if (Date.now() - last > 10 * 60_000) {
      _lastPause.set(k, Date.now());
      try { await sock.sendMessage(from, { text: `⚠️ Unauthorized bot detected: ${tag}\n🛡️ Alert video send nahi ho saki, isliye automatic removal *roka gaya*.\nAdmin chahe to manually remove kare.`, mentions: [target] }); } catch (_) {}
    }
    _busy.delete(bkey);
    return true;   // handled, but the bot was NOT removed
  }

  // 2) remove (admin-bot ho to pehle demote — phir remove). Result status check hota hai, galat "removed" nahi bolta.
  const tryRemove = async () => {
    const res = await sock.groupParticipantsUpdate(from, [target], 'remove');
    return String((Array.isArray(res) && res[0] && res[0].status) ?? '200') === '200';
  };
  let removed = false;
  try {
    if (senderIsAdmin) { try { await sock.groupParticipantsUpdate(from, [target], 'demote'); } catch (e) { console.log('[AntiUserbot] demote failed:', e.message); } }
    removed = await tryRemove();
    if (!removed) { await new Promise(r => setTimeout(r, 1200)); removed = await tryRemove(); }   // ek retry
  } catch (e) { console.log('[AntiUserbot] remove failed:', e.message); }

  try {
    if (removed) await sock.sendMessage(from, { text: attitude.ubFinal({ user: tag, reason }), mentions: [target] });
    else await sock.sendMessage(from, { text: `⚠️ ${tag} ko remove nahi kar saka (group creator ho sakta hai, ya WhatsApp ne mana kiya).\n📋 Wajah: ${reason}`, mentions: [target] });
  } catch (_) {}
  if (!removed) _busy.delete(bkey);
  return true;
}

module.exports = { inspect, verdict, BOT_SIGNATURES, isBaileysId, _deps };
