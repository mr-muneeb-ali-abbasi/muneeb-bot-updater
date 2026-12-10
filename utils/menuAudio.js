'use strict';
/**
 * utils/menuAudio.js — the short voice clip played at the bottom of `.menu`.
 *
 * The source file (GitHub raw URL below) may not actually be an OGG/OPUS voice
 * note on disk — it is converted through ffmpeg into a proper WhatsApp voice
 * note (OGG/OPUS, mono, 48kHz) regardless of what format the source file is
 * really in (audio or video container; ffmpeg just pulls the audio track).
 *
 * The converted buffer is cached in memory so the network fetch + ffmpeg
 * conversion only happens once per process lifetime (not on every `.menu`).
 * If it fails once, we don't keep retrying on every single `.menu` call —
 * a restart (e.g. after `.update`) tries again.
 */

const { PassThrough } = require('stream');
const ffmpeg          = require('fluent-ffmpeg');
const ffmpegPath      = require('ffmpeg-static');
ffmpeg.setFfmpegPath(ffmpegPath);

const MENU_AUDIO_URL = 'https://github.com/mr-muneeb-ali-abbasi/Muneeb-Bot-videos-/raw/refs/heads/main/VID-20261208-WA0135';

let _cache  = null;   // converted ogg/opus Buffer, once successful
let _failed = false;  // don't hammer the network every single .menu call if it failed once this process

function fetchBuffer(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('Too many redirects'));
    const https = require('https');
    const req = https.get(url, { headers: { 'User-Agent': 'MuneebAliBot-Menu/1.0' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        return fetchBuffer(new URL(res.headers.location, url).toString(), redirects + 1).then(resolve).catch(reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}`)); }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(15000, () => req.destroy(new Error('Download timed out')));
  });
}

// Same shape as the proven toVN() helper already used by Commands/admin/groupstatus.js
function toOpusVoiceNote(inputBuf) {
  return new Promise((resolve, reject) => {
    const input  = new PassThrough();
    const output = new PassThrough();
    const chunks = [];
    input.end(inputBuf);
    ffmpeg(input)
      .noVideo()
      .audioCodec('libopus')
      .format('ogg')
      .audioChannels(1)
      .audioFrequency(48000)
      .on('error', (e) => reject(new Error(`FFmpeg: ${e.message}`)))
      .on('end', () => resolve(Buffer.concat(chunks)))
      .pipe(output);
    output.on('data', (c) => chunks.push(c));
  });
}

/** Returns a WhatsApp-ready OGG/OPUS voice-note Buffer, or null if it couldn't be fetched/converted. */
async function getMenuVoiceNote() {
  if (_cache) return _cache;
  if (_failed) return null;
  try {
    const raw = await fetchBuffer(MENU_AUDIO_URL);
    const ogg = await toOpusVoiceNote(raw);
    if (!ogg || ogg.length < 512) throw new Error(`empty output (${ogg?.length ?? 0} bytes)`);
    _cache = ogg;
    return _cache;
  } catch (e) {
    console.warn('[menuAudio] fetch/convert failed:', e.message);
    _failed = true;
    return null;
  }
}

module.exports = { getMenuVoiceNote };
