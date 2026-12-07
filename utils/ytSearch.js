'use strict';
/**
 * utils/ytSearch.js — YouTube search that does not die when one method breaks (drop-in for `require('yt-search')`).
 *
 *   yts('query')          → { videos: [{ videoId, url, title, seconds, timestamp, thumbnail, image, author:{name}, views, ago }] }
 *   yts({ videoId })      → { videoId, url, title, seconds, timestamp, thumbnail, author:{name} }
 *
 * Methods, in order (first one that returns results wins):
 *   1. YouTube InnerTube JSON API   2. youtube.com/results HTML (ytInitialData)   3. the old `yt-search` package   4. yt-dlp `ytsearch`
 * Every HTTPS call uses a large maxHeaderSize (see utils/httpFix.js) — the old "Parse Error: Header overflow" came from YouTube's big headers
 * (yt-search additionally identified itself as Googlebot, which makes YouTube answer with huge cookie headers).
 */
require('./httpFix');
const https = require('https');
const { execFile } = require('child_process');
const path = require('path');

const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const WEB = { clientName: 'WEB', clientVersion: '2.20250210.01.00', hl: 'en', gl: 'US' };

function request(url, { method = 'GET', headers = {}, body = null, timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request({
      protocol: u.protocol, hostname: u.hostname, path: u.pathname + u.search, method, maxHeaderSize: 262144, insecureHTTPParser: true,
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+cb; SOCS=CAI', ...headers, ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) },
    }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.setTimeout(timeout, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
const _deps = { request };      // overridable in tests

// ── parsing ────────────────────────────────────────────────────────────────────────────────────────
const secondsOf = (txt) => { const p = String(txt || '').split(':').map((x) => parseInt(x, 10)); if (!p.length || p.some(Number.isNaN)) return 0; return p.reduce((a, n) => a * 60 + n, 0); };
const stamp = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
const runsText = (o) => (o && (o.simpleText || (o.runs || []).map((r) => r.text).join(''))) || '';

function fromRenderer(v) {
  const secs = secondsOf(v.lengthText && v.lengthText.simpleText);
  const thumbs = (v.thumbnail && v.thumbnail.thumbnails) || [];
  const thumb = (thumbs[thumbs.length - 1] || {}).url || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`;
  return {
    type: 'video', videoId: v.videoId, url: `https://youtube.com/watch?v=${v.videoId}`, title: runsText(v.title), seconds: secs, timestamp: secs ? stamp(secs) : '',
    thumbnail: thumb.split('?')[0].startsWith('//') ? 'https:' + thumb : thumb, image: thumb, author: { name: runsText(v.ownerText || v.longBylineText) },
    views: runsText(v.viewCountText), ago: runsText(v.publishedTimeText), live: !v.lengthText,
  };
}
/** find every videoRenderer anywhere in the JSON (survives layout changes) */
function collect(root) {
  const out = []; const seen = new Set();
  const walk = (n, d) => {
    if (!n || typeof n !== 'object' || d > 40) return;
    if (Array.isArray(n)) { for (const x of n) walk(x, d + 1); return; }
    if (n.videoRenderer && n.videoRenderer.videoId && !seen.has(n.videoRenderer.videoId)) { seen.add(n.videoRenderer.videoId); out.push(fromRenderer(n.videoRenderer)); }
    for (const k of Object.keys(n)) if (k !== 'videoRenderer') walk(n[k], d + 1);
  };
  walk(root, 0);
  return out;
}
const playable = (list) => { const normal = list.filter((v) => v.seconds > 0); return normal.length ? normal : list; };

function initialDataFromHtml(html) {
  const m = html.match(/var ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/) || html.match(/ytInitialData"\]\s*=\s*(\{[\s\S]*?\});/) || html.match(/window\["ytInitialData"\]\s*=\s*(\{[\s\S]*?\});/);
  if (!m) return null; try { return JSON.parse(m[1]); } catch (_) { return null; }
}

// ── methods ──────────────────────────────────────────────────────────────────────────────────────
async function viaInnerTube(q) {
  const r = await _deps.request('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://www.youtube.com', 'X-YouTube-Client-Name': '1', 'X-YouTube-Client-Version': WEB.clientVersion }, body: JSON.stringify({ context: { client: WEB }, query: q, params: 'EgIQAQ%3D%3D' }) });
  if (r.status !== 200) throw new Error('innertube HTTP ' + r.status);
  return collect(JSON.parse(r.body));
}
async function viaHtml(q) {
  const r = await _deps.request(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=en&gl=US&sp=EgIQAQ%253D%253D`);
  if (r.status !== 200) throw new Error('results HTTP ' + r.status);
  const data = initialDataFromHtml(r.body); if (!data) throw new Error('ytInitialData not found');
  return collect(data);
}
async function viaPackage(q) {
  const lib = require('yt-search'); const res = await lib(q);
  return (res.videos || []).map((v) => ({ type: 'video', videoId: v.videoId, url: v.url, title: v.title, seconds: v.seconds || 0, timestamp: v.timestamp || '', thumbnail: v.thumbnail || v.image, image: v.image || v.thumbnail, author: { name: (v.author && v.author.name) || '' }, views: v.views, ago: v.ago }));
}
function ytdlpBin() { return path.join(__dirname, '..', 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp'); }
async function viaYtdlp(q) {
  const out = await new Promise((resolve, reject) => execFile(ytdlpBin(), ['--flat-playlist', '-J', '--no-warnings', `ytsearch8:${q}`], { timeout: 45000, maxBuffer: 20 * 1024 * 1024 }, (e, so) => (e ? reject(e) : resolve(so))));
  const j = JSON.parse(out);
  return (j.entries || []).filter((e) => e && e.id).map((e) => ({ type: 'video', videoId: e.id, url: `https://youtube.com/watch?v=${e.id}`, title: e.title || '', seconds: Math.round(e.duration || 0), timestamp: e.duration ? stamp(Math.round(e.duration)) : '', thumbnail: (e.thumbnails && e.thumbnails.length ? e.thumbnails[e.thumbnails.length - 1].url : `https://i.ytimg.com/vi/${e.id}/hqdefault.jpg`), image: `https://i.ytimg.com/vi/${e.id}/hqdefault.jpg`, author: { name: e.uploader || e.channel || '' }, views: e.view_count, ago: '' }));
}
const METHODS = [['innertube', viaInnerTube], ['html', viaHtml], ['yt-search', viaPackage], ['yt-dlp', viaYtdlp]];

async function search(q) {
  q = String(q || '').trim(); if (!q) return { videos: [] };
  const errs = [];
  for (const [name, fn] of METHODS) {
    try { const list = playable(await fn(q)); if (list.length) return { videos: list, via: name }; errs.push(`${name}: no results`); }
    catch (e) { errs.push(`${name}: ${String((e && e.message) || e).replace(/\{[\s\S]*$/, '').split('\n')[0].trim().slice(0, 80)}`); }   // never put a raw request/option dump into chat
  }
  console.log('[ytSearch] all methods failed → ' + errs.join(' | '));
  const e = new Error('YouTube search failed (' + errs[0] + ')'); e.attempts = errs; throw e;
}

async function details(videoId) {
  try {
    const r = await _deps.request('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://www.youtube.com' }, body: JSON.stringify({ context: { client: WEB }, videoId }) });
    const d = JSON.parse(r.body).videoDetails;
    if (d && d.videoId) { const s = parseInt(d.lengthSeconds, 10) || 0; return { videoId: d.videoId, url: `https://youtube.com/watch?v=${d.videoId}`, title: d.title || '', seconds: s, timestamp: s ? stamp(s) : '', thumbnail: ((d.thumbnail && d.thumbnail.thumbnails) || []).slice(-1)[0]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, author: { name: d.author || '' } }; }
  } catch (_) { /* next method */ }
  try {
    const r = await _deps.request(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&hl=en`);
    const len = r.body.match(/"lengthSeconds":"(\d+)"/), ttl = r.body.match(/<title>([^<]+)<\/title>/);
    if (len) { const s = parseInt(len[1], 10); return { videoId, url: `https://youtube.com/watch?v=${videoId}`, title: ttl ? ttl[1].replace(/ - YouTube$/, '') : '', seconds: s, timestamp: stamp(s), thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, author: { name: '' } }; }
  } catch (_) { /* next */ }
  try { return await require('yt-search')({ videoId }); } catch (_) { return {}; }
}

/** same call shapes as the yt-search package */
async function yts(arg) { return (arg && typeof arg === 'object' && arg.videoId) ? details(arg.videoId) : search(arg); }
yts.search = search; yts.details = details; yts._deps = _deps; yts._internal = { collect, fromRenderer, initialDataFromHtml, secondsOf, stamp, METHODS };
module.exports = yts;
