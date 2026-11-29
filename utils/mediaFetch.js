'use strict';
/**
 * utils/mediaFetch.js — download a media file once, keep it in memory (and optionally on disk).
 * getBuffer({ key, url, localPath }) tries: memory → local file → download(url, with retries, size cap) → saves to localPath.
 * Throws a clear Error when no source works (callers must NOT continue with an action that depends on the media).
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
  if (localPath) { try { const b = fs.readFileSync(localPath); if (b.length) { if (key) _mem.set(key, b); return b; } } catch (_) {} }
  if (!url) throw new Error('no video source configured');
  const buf = await _download(url);
  if (key) _mem.set(key, buf);
  if (localPath) { try { fs.mkdirSync(path.dirname(localPath), { recursive: true }); fs.writeFileSync(localPath, buf); } catch (_) {} }
  return buf;
}
module.exports = { getBuffer, download, _mem };
