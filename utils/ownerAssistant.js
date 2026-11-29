'use strict';
/**
 * utils/ownerAssistant.js — natural-language "group intel" for the VERIFIED bot owner (called from commands/admin/chatbot.js).
 *
 *   record()  every group text message the bot receives is kept in a small in-memory ring buffer (max 400 / group, 48 h, NEVER written
 *             to disk, never shown to anybody except as the owner's complaint report).
 *   handle()  when the owner asks things like "Kis member ne gaali di?" / "Group ki complaint do" / "Group mein kya chal raha hai?"
 *             → answers from that buffer only. Nothing is invented: no hits = it says so and tells how many messages were scanned.
 *
 * Honesty rules built in:
 *   • "Confirmed" = a strong abusive WORD is present in the member's own message (we do not claim to know the intent / joke / quote).
 *   • "Uncertain" = milder rude words — shown separately, flagged as needing context.
 *   • Only messages that reached the bot are scanned (since the last restart, ≤ 48 h). The report states that limit.
 *   • Non-owners never reach this code (caller checks the verified owner flag) — they just get the normal chatbot.
 *   • It never kicks / warns / mutes anybody by itself; it only suggests the commands.
 */

const MAX_PER_GROUP = 400;
const TTL_MS = 48 * 3600 * 1000;
const _deps = { now: () => Date.now() };      // overridable in tests

const buffers = new Map();     // groupJid → [{ t, jid, name, body, quoted, mentioned }]
const pending = new Map();     // chat → { t, members:[{jid}], groupJid }   (follow-up "haan")

const digits = (v) => String(v || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '');

// ── recording ─────────────────────────────────────────────────────────────────────────────────────────
function ctxOf(message) {
  const m = message && message.message || {};
  const inner = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m;
  for (const k of Object.keys(inner)) { const v = inner[k]; if (v && typeof v === 'object' && v.contextInfo) return v.contextInfo; }
  return {};
}
function record(chatId, message, body, senderJid) {
  try {
    if (!String(chatId).endsWith('@g.us') || !body || (message && message.key && message.key.fromMe)) return false;
    const text = String(body).replace(/\s+/g, ' ').trim().slice(0, 400);
    if (!text) return false;
    const c = ctxOf(message);
    const arr = buffers.get(chatId) || [];
    arr.push({ t: _deps.now(), jid: senderJid, name: (message && message.pushName) || '', body: text, quoted: c.participant || null, mentioned: Array.isArray(c.mentionedJid) ? c.mentionedJid.slice(0, 5) : [] });
    const cut = _deps.now() - TTL_MS;
    while (arr.length > MAX_PER_GROUP || (arr.length && arr[0].t < cut)) arr.shift();
    buffers.set(chatId, arr);
    return true;
  } catch (_) { return false; }
}
const entriesOf = (chatId) => { const cut = _deps.now() - TTL_MS; return (buffers.get(chatId) || []).filter((e) => e.t >= cut); };

// ── abuse detection (conservative: whole tokens / long words only; leetspeak & stretched letters understood) ──────────
// Strong words: clearly abusive in any context. Short/ambiguous ones are matched as whole tokens only.
const STRONG_SUBSTR = ['madarchod', 'madarchod', 'maderchod', 'bhenchod', 'behenchod', 'behnchod', 'bhosdike', 'bhosdi', 'bhosadi', 'chutiya', 'chutia', 'chootiya', 'gandu', 'lawda', 'lauda', 'lavda', 'motherfucker', 'fuck', 'asshole', 'bastard', 'bitch', 'whore', 'slut', 'nigger', 'randwa'];
const STRONG_TOKEN = ['randi', 'lund', 'loda', 'gaand', 'gand', 'cunt', 'dickhead', 'chod', 'teri maa', 'tmkc', 'mkc', 'bkl', 'bsdk', 'mc', 'bc'].filter((w) => !['chod', 'mc', 'bc', 'gand', 'teri maa'].includes(w));
const STRONG_PHRASE = [/teri\s*ma+\s*(ki|ka|ko)\s*(c|b|g)/i, /ma+\s*ki\s*aankh/i, /behen\s*(ki|ko)\s*(chod|c)/i];
const STRONG_URDU = ['مادرچود', 'بھنچود', 'چوتیا', 'کنجر', 'گشتی'];
const WEAK_TOKEN = ['pagal', 'bewakoof', 'bevkoof', 'bevakoof', 'ullu', 'idiot', 'stupid', 'kamina', 'kameena', 'kamine', 'nalayak', 'gadha', 'gadhe', 'kutta', 'kutte', 'kuttay', 'kutti', 'suar', 'harami', 'haramzada', 'moron', 'dumb', 'loser', 'jahil', 'bakwas', 'dafa', 'bhikari', 'chapri', 'tatti', 'shit', 'jerk', 'fool'];
const WEAK_PHRASE = [/shut\s*up/i, /chup\s*(kar|ho\s*ja|reh)/i, /tera\s*dimagh/i, /muh\s*band/i, /dafa\s*ho/i];

function normalize(text) {
  let t = String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  t = t.replace(/[0@]/g, (c) => (c === '0' ? 'o' : 'a')).replace(/[1!|]/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/\$/g, 's').replace(/7/g, 't');
  t = t.replace(/(?<=\b[a-z])[\s._\-*]+(?=[a-z]\b)/g, '');           // "m a d a r c h o d" → "madarchod"
  t = t.replace(/([a-z])\1{2,}/g, '$1$1');                           // chuuutiyaaa → chuutiyaa
  return t;
}
const squeeze = (t) => t.replace(/([a-z])\1+/g, '$1');                // chuutiyaa → chutiya   (also used for the word lists)
function tokens(t) { return t.split(/[^a-z\u0600-\u06ff]+/).filter(Boolean); }
// whole-token equality; a stretched spelling (randiii) matches only for words that have no doubled letter of their own (so "gand" ≠ "gaand")
const sameWord = (tok, w) => tok === w || (squeeze(w) === w && squeeze(tok) === w);

/** @returns {{level:'strong'|'weak'|null, word:string}} */
function classify(text) {
  const raw = String(text || '');
  for (const u of STRONG_URDU) if (raw.includes(u)) return { level: 'strong', word: u };
  const n = normalize(raw), sq = squeeze(n), toks = tokens(n);
  for (const re of STRONG_PHRASE) { const m = n.match(re); if (m) return { level: 'strong', word: m[0].trim() }; }
  for (const w of STRONG_SUBSTR) { const ws = squeeze(w); if (sq.includes(ws) || n.includes(w)) return { level: 'strong', word: w }; }
  for (const w of STRONG_TOKEN) if (toks.some((t) => sameWord(t, w))) return { level: 'strong', word: w };
  for (const re of WEAK_PHRASE) { const m = n.match(re); if (m) return { level: 'weak', word: m[0].trim() }; }
  for (const w of WEAK_TOKEN) if (toks.some((t) => sameWord(t, w))) return { level: 'weak', word: w };
  return { level: null, word: '' };
}

// ── what the owner is asking ──────────────────────────────────────────────────────────────────────────────────────
const RE_COMPLAINT = /(gaali|gali\b|gaaliyan|abus|badtameez|bad\s*tameez|badtamiz|beizzati|bezati|insult|complain|shikay?at|shikaayat|misbehav|offensive|harass|tang\s*(kiya|kar)|bura\s*(bola|kaha|bol)|kisi\s*ne\s*(kuch\s*)?(bola|kaha|bura)|kis\s*(member|banday|bande|ne)\b.*(bola|kaha|di\b|ki\b|kiya)|kon\s*(sa\s*)?member.*(bad|gali|gaali|bura)|kaun.*(gaali|gali|badtameez)|rule\s*tod|report\s*do|reports?\s*(batao|dikhao|do))/i;
const RE_SUMMARY = /(group.{0,25}(kya\s*chal|kya\s*ho\s*raha|kya\s*scene|haal|activity|update|status|sab\s*theek)|kya\s*chal\s*raha.{0,20}group|group\s*(ka\s*)?(haal|update|status)|what(?:'?s|\s+is)\s+(?:going\s+on|happening).{0,15}group|group.{0,15}(what.?s\s*going|how\s*is))/i;
const RE_ALL = /\b(sab|saare|saray|tamam|all|har|every)\b.{0,12}\bgroups?\b|\bgroups?\b.{0,10}\b(sab|saare|all)\b/i;
const RE_YES = /^\s*(haan|han|ha|ji|ji\s*haan|yes|yep|y|ok|okay|theek\s*hai|zaroor|kar\s*do|le\s*lo|karo)\b/i;

function parseOwnerIntent(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 300) return null;
  if (RE_COMPLAINT.test(t)) return { intent: 'complaint', all: RE_ALL.test(t) };
  if (RE_SUMMARY.test(t)) return { intent: 'summary', all: RE_ALL.test(t) };
  return null;
}

// ── analysis ──────────────────────────────────────────────────────────────────────────────────────────
function analyzeGroup(chatId, ignoreIds = []) {
  const all = entriesOf(chatId); const by = new Map();
  const ents = all.filter((e) => !ignoreIds.includes(digits(e.jid)));      // the owner's own messages are neither scanned nor counted
  for (const e of ents) {
    const c = classify(e.body); if (!c.level) continue;
    const k = digits(e.jid) || e.jid; const r = by.get(k) || { jid: e.jid, name: e.name, strong: [], weak: [] };
    (c.level === 'strong' ? r.strong : r.weak).push({ t: e.t, body: e.body, word: c.word, toward: e.quoted || e.mentioned[0] || null });
    by.set(k, r);
  }
  const rows = [...by.values()];
  return { scanned: ents.length, since: ents.length ? ents[0].t : null, confirmed: rows.filter((r) => r.strong.length).sort((a, b) => b.strong.length - a.strong.length), uncertain: rows.filter((r) => !r.strong.length && r.weak.length) };
}

const tag = (jid) => '@' + digits(jid);
const clip = (s, n = 140) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));
const ago = (t) => { const m = Math.max(0, Math.round((_deps.now() - t) / 60000)); return m < 1 ? 'abhi' : m < 60 ? `${m} min pehle` : `${Math.round(m / 60)} ghante pehle`; };

function complaintText(res, groupName) {
  const head = groupName ? `📍 *${groupName}*\n` : '';
  const scope = res.scanned ? `_(Maine is group ke ${res.scanned} messages dekhe jo mujhe mile — sirf wahi jo bot online hone par aaye, 48 ghante tak.)_` : '_(Abhi is group ka koi message mere paas record nahi hai.)_';
  if (!res.scanned) return { text: `${head}Boss, abhi is group ka koi (dusron ka) message mere paas record nahi hai, isliye main kuch keh nahi sakta.\n${scope}`, mentions: [] };
  if (!res.confirmed.length && !res.uncertain.length) {
    return { text: `${head}Boss, jo messages mere paas hain unmein *koi gaali ya badtameezi nahi mili* ✅\n${scope}`, mentions: [] };
  }
  const mentions = []; const parts = [];
  if (res.confirmed.length) {
    parts.push(res.confirmed.length === 1 ? 'Boss, group mein ek member ne badtameezi ki hai:' : `Boss, group mein ${res.confirmed.length} members ne badtameezi ki hai:`);
    for (const r of res.confirmed.slice(0, 5)) {
      mentions.push(r.jid);
      const last = r.strong.slice(-3);
      parts.push(`\n${tag(r.jid)}${r.name ? ` (${clip(r.name, 25)})` : ''}\nJID: ${r.jid}\nComplaint: Abusive language (${r.strong.length} baar, word: _${last[last.length - 1].word}_)\n` + last.map((m) => `Message: "${clip(m.body)}" — ${ago(m.t)}${m.toward ? ` (is ke jawab/zikr mein: ${tag(m.toward)})` : ''}`).join('\n'));
      if (last.some((m) => m.toward)) for (const m of last) if (m.toward) mentions.push(m.toward);
    }
  }
  if (res.uncertain.length) {
    parts.push(`\n⚠️ *Shak wali baatein (confirm nahi — context dekho):*`);
    for (const r of res.uncertain.slice(0, 4)) { mentions.push(r.jid); const m = r.weak[r.weak.length - 1]; parts.push(`• ${tag(r.jid)} — halka rude lafz "${m.word}": "${clip(m.body, 100)}" — ${ago(m.t)}`); }
  }
  parts.push(`\n${scope}`);
  parts.push(res.confirmed.length ? '\nAap is member ke against action lena chahte hain? (haan likho to main commands bata dunga)' : '\nYe sirf mild words hain — action lena ho to batao.');
  return { text: head + parts.join('\n'), mentions: [...new Set(mentions)] };
}

function summaryText(chatId, groupName) {
  const ents = entriesOf(chatId);
  if (!ents.length) return `${groupName ? `📍 *${groupName}*\n` : ''}Boss, abhi is group ka koi message mere paas record nahi hai (bot ke online hone ke baad kuch aaya hi nahi).`;
  const counts = new Map(); for (const e of ents) counts.set(digits(e.jid), { jid: e.jid, n: (counts.get(digits(e.jid)) || { n: 0 }).n + 1 });
  const top = [...counts.values()].sort((a, b) => b.n - a.n).slice(0, 3);
  const last30 = ents.filter((e) => e.t >= _deps.now() - 30 * 60000).length;
  const a = analyzeGroup(chatId);
  const flags = a.confirmed.length || a.uncertain.length ? `\n⚠️ Complaints: ${a.confirmed.length} pakki, ${a.uncertain.length} shak wali — "complaint do" likho detail ke liye.` : '\n✅ Koi gaali/badtameezi nahi mili.';
  return `${groupName ? `📍 *${groupName}*\n` : ''}📊 *Group ka haal (mere records ke hisaab se)*\n• Messages: ${ents.length} (aakhri 30 min mein ${last30})\n• Sab se active: ${top.map((x) => `${tag(x.jid)} (${x.n})`).join(', ')}\n• Active members: ${counts.size}${flags}`;
}

async function groupName(sock, jid) { try { const m = await sock.groupMetadata(jid); return m && m.subject || ''; } catch (_) { return ''; } }

/**
 * @returns {Promise<boolean>} true = handled (a reply was sent). Caller must have verified `isOwner` already.
 */
async function handle(sock, chatId, message, text, senderJid, opts = {}) {
  const isGroup = String(chatId).endsWith('@g.us');
  const ownerIds = [digits(senderJid)];
  const intent = parseOwnerIntent(text);

  // follow-up "haan" after a complaint report → exact commands, NEVER an automatic punishment
  if (!intent) {
    const p = pending.get(chatId);
    if (p && RE_YES.test(text) && _deps.now() - p.t < 10 * 60000) {
      pending.delete(chatId);
      const lines = p.members.map((m) => `• ${tag(m.jid)}  →  *.warn ${tag(m.jid)}*   |   *.kick ${tag(m.jid)}*   |   *.mute ${tag(m.jid)}*`);
      await sock.sendMessage(chatId, { text: `Theek hai Boss 🫡 Main khud koi action nahi leta — aap jo chahein wo command chalayein:\n\n${lines.join('\n')}\n\n_(Command mein member ko mention ya reply karna zaroori hai.)_`, mentions: p.members.map((m) => m.jid) }, { quoted: message });
      return true;
    }
    return false;
  }

  const targets = [];
  if (isGroup && !intent.all) targets.push(chatId);
  else for (const [g, arr] of buffers) if (arr.length) targets.push(g);
  if (!targets.length) { await sock.sendMessage(chatId, { text: 'Boss, abhi mere paas kisi group ka koi message record nahi hai (bot ke online hone ke baad group mein kuch aaya hi nahi).' }, { quoted: message }); return true; }

  if (intent.intent === 'summary') {
    const outs = []; for (const g of targets.slice(0, 5)) outs.push(summaryText(g, targets.length > 1 ? await groupName(sock, g) : ''));
    await sock.sendMessage(chatId, { text: outs.join('\n\n') }, { quoted: message });
    return true;
  }

  // complaint
  const blocks = []; const allMentions = []; const flagged = [];
  for (const g of targets.slice(0, 8)) {
    const res = analyzeGroup(g, ownerIds);
    if (targets.length > 1 && !res.confirmed.length && !res.uncertain.length) continue;       // multi-group: only groups with something to report
    const c = complaintText(res, targets.length > 1 ? await groupName(sock, g) : '');
    blocks.push(c.text); allMentions.push(...c.mentions);
    if (res.confirmed.length) flagged.push(...res.confirmed.map((r) => ({ jid: r.jid, groupJid: g })));
  }
  if (!blocks.length) blocks.push('Boss, jin groups ke messages mere paas hain unmein *koi gaali ya badtameezi nahi mili* ✅');
  if (flagged.length) pending.set(chatId, { t: _deps.now(), members: flagged.slice(0, 5) });
  await sock.sendMessage(chatId, { text: blocks.join('\n\n━━━━━━━━━━\n\n'), mentions: [...new Set(allMentions)] }, { quoted: message });
  return true;
}

module.exports = { record, handle, parseOwnerIntent, classify, normalize, analyzeGroup, complaintText, summaryText, entriesOf, buffers, pending, _deps, MAX_PER_GROUP, TTL_MS };
