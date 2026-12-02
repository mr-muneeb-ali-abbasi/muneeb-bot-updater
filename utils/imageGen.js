'use strict';
/**
 * utils/imageGen.js — text → image with many free fallbacks. Never relies on a single API.
 *   generate(prompt, {onProgress}) → { buffer, api }
 * Order (fastest/most reliable first): Pollinations (flux / turbo / default / alt host) →
 * Gemini image models (owner key) → siputzx APIs (magicstudio / flux / stability) → Stable Horde (anonymous, slower).
 * Every result is verified to be a REAL image (PNG/JPEG/WEBP magic bytes, ≥ 4 KB) before it is accepted.
 */
const keys = require('./aiKeys');

const MIN_BYTES = 4096;
function isImage(b) {
  if (!b || b.length < MIN_BYTES) return false;
  return (b[0] === 0x89 && b[1] === 0x50) || (b[0] === 0xFF && b[1] === 0xD8) || (b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP');
}
async function ftimeout(url, opt, ms) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { ...opt, signal: c.signal }); } finally { clearTimeout(t); }
}
async function getImage(url, ms = 70000, headers = {}) {
  const r = await ftimeout(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36', Accept: 'image/*,*/*', ...headers }, redirect: 'follow' }, ms);
  if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.status = r.status; throw e; }
  const buf = Buffer.from(await r.arrayBuffer());
  if (!isImage(buf)) throw new Error('not an image (' + buf.length + ' bytes)');
  return buf;
}
const seed = () => Math.floor(Math.random() * 1e9);
const enc = encodeURIComponent;

async function geminiImage(prompt) {
  const models = ['gemini-2.5-flash-image', 'gemini-2.0-flash-preview-image-generation', 'gemini-2.0-flash-exp-image-generation'];
  let last;
  for (const m of models) for (const k of keys.usable('gemini', 'img:' + m)) {
    try {
      const r = await ftimeout(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': k },
        body: JSON.stringify({ contents: [{ parts: [{ text: `Generate an image: ${prompt}` }] }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } }),
      }, 60000);
      if (!r.ok) { const e = new Error(`gemini ${m} HTTP ${r.status}`); e.status = r.status; throw e; }
      const d = await r.json();
      for (const p of d?.candidates?.[0]?.content?.parts || []) {
        const b64 = p.inlineData?.data || p.inline_data?.data;
        if (b64) { const buf = Buffer.from(b64, 'base64'); if (isImage(buf)) { keys.ok(k, 'img:' + m); return buf; } }
      }
      throw new Error('no image in response');
    } catch (e) { last = e; keys.report(k, 'img:' + m, e.status || 0); }
  }
  throw last || new Error('no gemini key');
}

async function hordeImage(prompt) {
  const H = { 'Content-Type': 'application/json', apikey: '0000000000', 'Client-Agent': 'muneeb-bot:1:anon' };
  const sub = await ftimeout('https://aihorde.net/api/v2/generate/async', { method: 'POST', headers: H,
    body: JSON.stringify({ prompt, params: { width: 512, height: 512, steps: 20, n: 1, sampler_name: 'k_euler_a' }, nsfw: false, censor_nsfw: true, r2: true, shared: true }) }, 20000);
  if (!sub.ok) throw new Error('horde submit HTTP ' + sub.status);
  const { id } = await sub.json(); if (!id) throw new Error('horde no id');
  const t0 = Date.now();
  while (Date.now() - t0 < 100000) {
    await new Promise(r => setTimeout(r, 4000));
    const st = await (await ftimeout(`https://aihorde.net/api/v2/generate/check/${id}`, { headers: H }, 15000)).json().catch(() => ({}));
    if (st.faulted) throw new Error('horde faulted');
    if (st.done) {
      const res = await (await ftimeout(`https://aihorde.net/api/v2/generate/status/${id}`, { headers: H }, 20000)).json();
      const g = res?.generations?.[0]; if (!g?.img) throw new Error('horde empty');
      return g.img.startsWith('http') ? await getImage(g.img, 40000) : Buffer.from(g.img, 'base64');
    }
  }
  throw new Error('horde timeout');
}


// ── Keyed free-tier providers (skipped silently when no key is stored: `.aikey add <provider> <key>`) ───────────────
// Keys travel in headers only — never in URLs, never in logs.
const skip = (m) => Object.assign(new Error(m), { skip: true });
async function postJson(url, headers, body, ms) {
  return ftimeout(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }, ms);
}
function fromB64(b64) { const buf = Buffer.from(String(b64 || ''), 'base64'); if (!isImage(buf)) throw new Error('response is not an image'); return buf; }

/** Cloudflare Workers AI — FLUX.1 [schnell]. Key format  ACCOUNT_ID:API_TOKEN */
async function cloudflareImage(prompt) {
  const list = keys.usable('cloudflare', 'img'); if (!list.length) throw skip('no cloudflare key');
  let last;
  for (const k of list) {
    const i = k.indexOf(':'); if (i < 1) { last = new Error('cloudflare key must be ACCOUNT_ID:API_TOKEN'); continue; }
    const acct = k.slice(0, i), token = k.slice(i + 1);
    try {
      const r = await postJson(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(acct)}/ai/run/@cf/black-forest-labs/flux-1-schnell`, { Authorization: `Bearer ${token}` }, { prompt, steps: 6 }, 60000);
      if (!r.ok) { const e = new Error(`cloudflare HTTP ${r.status}`); e.status = r.status; throw e; }
      const d = await r.json();
      if (d && d.success === false) throw new Error('cloudflare: ' + (d.errors && d.errors[0] && d.errors[0].message || 'request failed'));
      const buf = fromB64(d && d.result && d.result.image);
      keys.ok(k, 'img'); return buf;
    } catch (e) { last = e; keys.report(k, 'img', e.status || 0); }
  }
  throw last || skip('no cloudflare key');
}

/** NVIDIA NIM (build.nvidia.com) — FLUX.1 schnell; uses the same `nvidia` key as the chat engine */
async function nvidiaImage(prompt) {
  const list = keys.usable('nvidia', 'img'); if (!list.length) throw skip('no nvidia key');
  let last;
  for (const k of list) {
    try {
      const r = await postJson('https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux.1-schnell', { Authorization: `Bearer ${k}`, Accept: 'application/json' }, { prompt, width: 1024, height: 1024, seed: 0, steps: 4 }, 60000);
      if (!r.ok) { const e = new Error(`nvidia HTTP ${r.status}`); e.status = r.status; throw e; }
      const d = await r.json();
      const buf = fromB64(d && d.artifacts && d.artifacts[0] && d.artifacts[0].base64);
      keys.ok(k, 'img'); return buf;
    } catch (e) { last = e; keys.report(k, 'img', e.status || 0); }
  }
  throw last || skip('no nvidia key');
}

/** Hugging Face Inference Providers — FLUX.1 [schnell] (free monthly credits with a free token) */
async function huggingfaceImage(prompt) {
  const list = keys.usable('huggingface', 'img'); if (!list.length) throw skip('no huggingface key');
  let last;
  for (const k of list) {
    try {
      const r = await postJson('https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell', { Authorization: `Bearer ${k}`, Accept: 'image/png' }, { inputs: prompt }, 70000);
      if (!r.ok) { const e = new Error(`huggingface HTTP ${r.status}`); e.status = r.status; throw e; }
      const buf = Buffer.from(await r.arrayBuffer());
      if (!isImage(buf)) throw new Error('huggingface: reply is not an image');
      keys.ok(k, 'img'); return buf;
    } catch (e) { last = e; keys.report(k, 'img', e.status || 0); }
  }
  throw last || skip('no huggingface key');
}

function sources(prompt, size = 1024) {
  const p = enc(prompt);
  const poll = (model) => () => getImage(`https://image.pollinations.ai/prompt/${p}?model=${model}&width=${size}&height=${size}&seed=${seed()}&nologo=true&private=true&enhance=false`);
  return [
    { api: 'cloudflare/flux-schnell', run: () => cloudflareImage(prompt) },   // keyed free tiers first (fail fast & silently without a key)
    { api: 'nvidia/flux-schnell',     run: () => nvidiaImage(prompt) },
    { api: 'huggingface/flux-schnell', run: () => huggingfaceImage(prompt) },
    { api: 'pollinations/flux',  run: poll('flux') },
    { api: 'pollinations/turbo', run: poll('turbo') },
    { api: 'gemini-image',       run: () => geminiImage(prompt) },
    { api: 'pollinations/default', run: () => getImage(`https://image.pollinations.ai/prompt/${p}?width=${size}&height=${size}&seed=${seed()}&nologo=true`) },
    { api: 'pollinations/alt',   run: () => getImage(`https://pollinations.ai/p/${p}?width=${size}&height=${size}&seed=${seed()}&model=flux`) },
    { api: 'siputzx/flux',       run: () => getImage(`https://api.siputzx.my.id/api/ai/flux?prompt=${p}`) },
    { api: 'siputzx/magicstudio', run: () => getImage(`https://api.siputzx.my.id/api/ai/magicstudio?prompt=${p}`) },
    { api: 'siputzx/stability',  run: () => getImage(`https://api.siputzx.my.id/api/ai/stabilityai?prompt=${p}`) },
    { api: 'airforce',           run: () => getImage(`https://api.airforce/imagine2?prompt=${p}&size=1:1&seed=${seed()}`) },
    { api: 'stable-horde',       run: () => hordeImage(prompt) },
  ];
}

async function generate(prompt, opts = {}) {
  prompt = String(prompt || '').replace(/\s+/g, ' ').trim().slice(0, 600);
  if (!prompt) throw new Error('empty prompt');
  let last; const errs = [];
  for (const s of sources(prompt)) {
    try {
      if (opts.onProgress) try { opts.onProgress(s.api); } catch (_) {}
      const buffer = await s.run();
      if (isImage(buffer)) { console.log('[ImageGen] ✅', s.api, buffer.length + 'B'); return { buffer, api: s.api }; }
      throw new Error('invalid image');
    } catch (e) { if (e && e.skip) continue; last = e; errs.push(`${s.api}: ${e.message}`); console.log('[ImageGen] ❌', s.api, e.message); }
  }
  const e = new Error('all image APIs failed — ' + errs.slice(-3).join(' | ')); e.cause = last; throw e;
}

module.exports = { generate, isImage };
