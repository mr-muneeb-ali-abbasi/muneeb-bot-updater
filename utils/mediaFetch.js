'use strict';
/**
 * utils/mediaFetch.js — download a media file once, keep it in memory (and optionally on disk).
 * getBuffer({ key, url, localPath }) tries: memory → local file → download(url, with retries, size cap) → saves to localPath.
 * Throws a clear Error when no source works (callers must NOT continue with an action that depends on the media).
 *
 * FIX (Dec 2026): localPath wala cached file hamesha mil jaata tha chahe `url` ab kuch aur ho — matlab agar
 * kisi command (jaise .antiuserbot) ki video-URL code mein change kar di jaye, server par pehle se bani
 * purani cached file (data/*.mp4) wahi purani video dobara-dobara deti rehti thi, naya URL kabhi download
 * hi nahi hota tha (isi wajah se .antiuserbot ki video .kick wali hi dikhti rahi, naya link dene ke baad bhi).
 * Ab localPath ke saath ek chhota sidecar marker file (`<localPath>.src`) rakha jaata hai jisme woh URL likha
 * hota hai jisse woh file banayi gayi thi. Agar ab diya gaya `url` us marker se mismatch kare (ya marker ho hi
 * na — purani cache jo is fix se pehle ki hai), to local file ko stale maan kar naye `url` se dobara download
 * kiya jaata hai aur marker update ho jaata hai. Isse URL change hone par cache khud-ba-khud theek ho jaata hai.
 */
const fs = require('fs');
const path = require('path');
const _mem = new Map();
const MAX_BYTES = 60 * 1024 * 1024;

async function download(url, { timeout = 30_000, retries = 2 } = {}) {
  const axios = require('axios');
  let last;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await axios.get(url, { responseType: 'arraybuffer', timeout, maxContentLength: MAX_BYTES, maxBodyLength: MAX_BYTES });
      const buf = Buffer.from(res.data);
      if (!buf.length) throw new Error('empty download');
      return buf;
    } catch (e) { last = e; await new Promise(r => setTimeout(r, 400 * (i + 1))); }
  }
  throw new Error(`download failed: ${last && last.message}`);
}

async function getBuffer({ key, url, localPath, _download = download }) {
  if (key && _mem.has(key)) return _mem.get(key);

  const markerPath = localPath ? `${localPath}.src` : null;
  if (localPath) {
    try {
      const cachedUrl = markerPath && fs.existsSync(markerPath) ? fs.readFileSync(markerPath, 'utf8').trim() : null;
      // marker maujood hai AUR current url se match karta hai → purani cache bharose ke kaabil hai.
      // marker hi nahi hai (is fix se pehle ki cache) → stale maan lo, taaki ek baar fresh download ho kar
      // marker ban jaye (iske baad se yeh fast-path phir se milega, bas 1 dafa extra download hoga).
      if (cachedUrl && (!url || cachedUrl === url)) {
        const b = fs.readFileSync(localPath);
        if (b.length) { if (key) _mem.set(key, b); return b; }
      }
    } catch (_) {}
  }

  if (!url) {
    // url nahi diya — purani (bina-marker) cache hi sahara hai, use kar lo
    if (localPath) { try { const b = fs.readFileSync(localPath); if (b.length) { if (key) _mem.set(key, b); return b; } } catch (_) {} }
    throw new Error('no video source configured');
  }

  const buf = await _download(url);
  if (key) _mem.set(key, buf);
  if (localPath) {
    try {
      fs.mkdirSync(path.dirname(localPath), { recursive: true });
      fs.writeFileSync(localPath, buf);
      if (markerPath) fs.writeFileSync(markerPath, url);
    } catch (_) {}
  }
  return buf;
}
module.exports = { getBuffer, download, _mem };
