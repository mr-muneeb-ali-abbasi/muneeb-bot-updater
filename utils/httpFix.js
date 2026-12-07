'use strict';
/**
 * utils/httpFix.js — fixes "Parse Error: Header overflow" (Node HPE_HEADER_OVERFLOW) in EVERY download / search library.
 *
 * Node's HTTP parser rejects any response whose headers are bigger than 16 KB (--max-http-header-size). YouTube, Facebook, Instagram,
 * Pinterest … send huge Set-Cookie / header blocks, so yt-search, ruhend-scraper, axios, node-fetch … all fail with
 * "Parse Error: Header overflow" — while TikTok keeps working because it goes through the separate yt-dlp binary.
 *
 * This patches http/https request() and get() once per process to add `maxHeaderSize` (256 KB) to every outgoing request that does not
 * set its own. Works for any library that calls http(s).request/get at request time (axios/follow-redirects, node-fetch, yt-search, https).
 * Required from utils/commandLoader.js (loaded at bot start) and from utils/ytSearch.js.
 */
const http = require('http');
const https = require('https');

const MAX_HEADER = 256 * 1024;
const OPTS = { maxHeaderSize: MAX_HEADER };

function patch(mod) {
  for (const fn of ['request', 'get']) {
    const orig = mod[fn];
    if (typeof orig !== 'function' || orig.__muneebHdrFix) continue;
    const wrapped = function (...args) {
      try {
        const a0 = args[0], a1 = args[1];
        if (typeof a0 === 'string' || a0 instanceof URL) {
          if (a1 && typeof a1 === 'object') args[1] = { ...OPTS, ...a1 };
          else if (typeof a1 === 'function') args.splice(1, 0, { ...OPTS });
          else if (a1 === undefined) args[1] = { ...OPTS };
        } else if (a0 && typeof a0 === 'object') {
          if (a0.maxHeaderSize == null) args[0] = { ...OPTS, ...a0 };
        }
      } catch (_) { /* never break a request because of the patch */ }
      return orig.apply(this, args);
    };
    wrapped.__muneebHdrFix = true;
    mod[fn] = wrapped;
  }
}
if (!http.__muneebHdrPatched) { patch(http); patch(https); http.__muneebHdrPatched = true; }

// ── `require('yt-search')` → utils/ytSearch.js (same call shapes, multi-method search, no Googlebot header dump) ─────────────────
// song.js / video.js stay untouched. ytSearch.js itself still reaches the REAL package for its own fallback (parent check below).
const Module = require('module');
if (!Module.__muneebYtRedirect) {
  const _load = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'yt-search' && !(parent && /[\\/]ytSearch\.js$/.test(parent.filename || ''))) {
      try { return _load.call(this, require.resolve('./ytSearch'), parent, isMain); } catch (_) { /* fall back to the real package */ }
    }
    return _load.apply(this, arguments);
  };
  Module.__muneebYtRedirect = true;
}
module.exports = { MAX_HEADER, patch };
