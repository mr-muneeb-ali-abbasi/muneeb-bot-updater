'use strict';
/**
 * utils/linkGuard.js — Anti-Link ke liye helper.
 *
 *  1. extractText(message): message ke ANDAR ki saari likhi cheezein nikalta hai — sirf text/caption nahi:
 *     payment-note, buttons, list, template, interactive, group-invite card, poll, contact, ad-preview, edited message ... sab.
 *     (Pehle sirf text/caption dekha jata tha, isliye "Payment message" ke andar chhupi link nikal jati thi.)
 *     Lambe spam strings (bots 4000+ chars ka padding daalte hain) ab poori skip nahi hoti — shuru ka hissa + jitne
 *     bhi link-jaise tukde mile, wo nikal liye jate hain.
 *  2. hasLink(text): link / invite / t.me / wa.me / bit.ly waghera.
 *  3. paymentKind(message): message payment-card type (requestPaymentMessage waghera) hai to uska naam, warna null.
 *     Group chat mein koi insaan payment-request/card nahi bhej sakta (WhatsApp Pay sirf 1-to-1 mein hai) — doosre
 *     bots isse fancy card bana kar link chhupate hain, isliye ye hamesha bot-only payload hai.
 *  4. burst(): ek spammer 150-200 link ek saath bheje to sirf PEHLE message par poori kaarwai (kick/warn),
 *     baaki sab par sirf tez delete — kick/warn/notice bar-bar nahi.
 *  5. deleteQueued(): deletes ek line mein, thodi gap se — taaki WhatsApp rate-limit na kare aur koi chhoote nahi.
 *     Ab optional `forms` (sender ke saare JID forms — LID/phone) le kar utils/groupStatusRevoke.js ke
 *     deleteGroupMessage() se bhejta hai, jo HAR form try karta hai — LID-based groups/Communities mein
 *     pehle sirf ek (galat) form try karne se delete chup-chaap fail ho jata tha, ab nahi.
 */
const SKIP = new Set(['url', 'directPath', 'jpegThumbnail', 'thumbnail', 'mediaKey', 'fileSha256', 'fileEncSha256', 'streamingSidecar', 'scansSidecar',
  'midQualityFileSha256', 'highQualityThumbnail', 'thumbnailDirectPath', 'thumbnailSha256', 'thumbnailEncSha256', 'quotedMessage', 'messageContextInfo',
  'senderKeyDistributionMessage', 'mediaKeyTimestamp', 'waveform', 'staticUrl', 'animatedUrl', 'firstFrameSidecar', 'firstFrameLength', 'firstFrameThumbnail',
  'videoUrl', 'imageUrl', 'thumbnailUrl', 'pngThumbnail', 'fileLength', 'stickerSentTs', 'ptvThumbnail']);
// har media message mein ye asli WhatsApp CDN ka link/path hota hai (mmg.whatsapp.net) — kabhi group-invite link nahi hota, isliye hamesha skip

const LINK_RES = [
  /(?:https?:\/\/|www\.)\S{3,}/i,
  /chat\.whatsapp\.com\/[A-Za-z0-9]{5,}/i,
  /whatsapp\.com\/(?:channel|invite)\/[A-Za-z0-9]+/i,
  /\b(?:wa\.me|t\.me|telegram\.me|bit\.ly|tinyurl\.com|discord\.gg|youtu\.be)\/\S+/i,
];
// lambe strings (spam bots 4000+ chars ka padding daalte hain) — poori string skip karne ki jagah usme se sirf link-jaise tukde nikalte hain
const LINK_SCAN_RE = /(?:https?:\/\/|www\.)[^\s"'<>]{3,300}|chat\.whatsapp\.com\/[A-Za-z0-9]{5,}[^\s"'<>]{0,120}|whatsapp\.com\/(?:channel|invite)\/[A-Za-z0-9]+|\b(?:wa\.me|t\.me|telegram\.me|bit\.ly|tinyurl\.com|discord\.gg|youtu\.be)\/[^\s"'<>]+/gi;

function extractText(message) {
  const out = [];
  let nodes = 0;
  const walk = (v, depth, key) => {
    if (v == null || depth > 24 || nodes++ > 4000) return;
    if (typeof v === 'string') {
      if (v.length <= 4000) { out.push(v); return; }
      out.push(v.slice(0, 1500));                                   // shuru ka hissa
      const found = v.match(LINK_SCAN_RE);                          // aur poori string mein jitne link hain
      if (found) out.push(...found.slice(0, 30));
      return;
    }
    if (typeof v !== 'object' || Buffer.isBuffer(v) || v instanceof Uint8Array) return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1, key); return; }
    if (v.inviteCode) out.push(`https://chat.whatsapp.com/${v.inviteCode}`);          // groupInviteMessage = asli group link
    for (const k of Object.keys(v)) {
      if (SKIP.has(k)) continue;
      if (k === 'contextInfo') { if (v[k] && v[k].externalAdReply) walk(v[k].externalAdReply, depth + 1, 'externalAdReply'); continue; }
      walk(v[k], depth + 1, k);
    }
  };
  try { walk(message, 0, ''); } catch (_) {}
  return out.join(' \n ').replace(/\\\//g, '/').replace(/\\u0026/g, '&');
}

const hasLink = (t) => !!t && LINK_RES.some((r) => r.test(t));
const hasInvite = (t) => !!t && /chat\.whatsapp\.com\/[A-Za-z0-9]{5,}/i.test(t);

// ── Payment-type messages ──────────────────────────────────────────────────────────────────────────────
// Group chat mein koi insaan payment-request / payment-card nahi bhej sakta (WhatsApp Pay sirf 1-to-1 mein hai).
// Doosre bots (jaise fake "MD" bots) isse "fancy card" bana kar link chhupate hain — isliye ye bot-only payload hai.
const PAYMENT_KEY_RE = /^(requestPaymentMessage|sendPaymentMessage|declinePaymentRequestMessage|cancelPaymentRequestMessage|paymentInviteMessage|paymentInfoMessage|paymentOrderMessage)$/i;
function paymentKind(message) {
  let found = null;
  const walk = (m, depth) => {
    if (found || !m || typeof m !== 'object' || depth > 8 || Buffer.isBuffer(m) || m instanceof Uint8Array) return;
    for (const k of Object.keys(m)) {
      if (SKIP.has(k)) continue;
      const v = m[k];
      if (!v || typeof v !== 'object') continue;
      if (PAYMENT_KEY_RE.test(k)) { found = k; return; }
      if (v.message && typeof v.message === 'object') walk(v.message, depth + 1);   // ephemeral / viewOnce / edited wrappers
    }
  };
  try { walk(message, 0); } catch (_) {}
  return found;
}

// ---- burst / flood control ----
const _burst = new Map();   // group|sender → { t, n }
const BURST_MS = 20000;
function burst(from, ids) {
  const now = Date.now();
  const key = `${from}|${(ids.filter(Boolean)[0]) || ''}`;
  for (const k of ids) { const e = _burst.get(`${from}|${k}`); if (e && now - e.t < BURST_MS) { e.t = now; e.n++; return { first: false, n: e.n }; } }
  _burst.set(key, { t: now, n: 1 });
  if (_burst.size > 500) for (const [k, e] of _burst) if (now - e.t > BURST_MS * 3) _burst.delete(k);
  return { first: true, n: 1 };
}
const isOffender = (from, ids) => { const now = Date.now(); return ids.some((k) => { const e = _burst.get(`${from}|${k}`); return e && now - e.t < BURST_MS; }); };

// ---- delete queue per group: 3 ek saath, thodi gap se (WhatsApp rate-limit se bachne ke liye, par tez) ----
// `forms` (optional): sender ke saare JID forms (LID/phone) — diye gaye to groupStatusRevoke.deleteGroupMessage()
// se har form try hota hai (LID-group/Community delete-silently-fails bug fix); na diye to purana plain delete.
const _q = new Map();   // group → { items:[], active:n }
function deleteQueued(sock, key, forms, gapMs = 45, workers = 3) {
  const g = key.remoteJid;
  let st = _q.get(g);
  if (!st) { st = { items: [], active: 0 }; _q.set(g, st); }
  return new Promise((resolve) => {
    st.items.push({ key, forms, resolve });
    const run = async () => {
      st.active++;
      while (st.items.length) {
        const it = st.items.shift();
        try {
          if (it.forms && it.forms.length) {
            const { deleteGroupMessage } = require('./groupStatusRevoke');
            await deleteGroupMessage(sock, g, it.key.id, it.forms);
          } else {
            await sock.sendMessage(g, { delete: it.key });
          }
        } catch (_) {}
        it.resolve();
        await new Promise((r) => setTimeout(r, gapMs));
      }
      st.active--;
      if (!st.active && !st.items.length) _q.delete(g);
    };
    if (st.active < workers) run();
  });
}

module.exports = { extractText, hasLink, hasInvite, paymentKind, burst, isOffender, deleteQueued };
