'use strict';
/**
 * utils/exif.js — minimal animated-sticker helper used by .attp (Commands/general/attp.js).
 * Converts an mp4 buffer into a WhatsApp-ready animated webp sticker and embeds EXIF
 * metadata (packname/author), using the same node-webpmux convention already used
 * inline in Commands/media/sticker.js.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const webp = require('node-webpmux');
const { runAny } = require('./ffmpegBin');

async function mp4ToAnimatedWebp(mp4Buffer) {
  const tag    = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const tmpIn  = path.join(os.tmpdir(), `attp_in_${tag}.mp4`);
  const tmpOut = path.join(os.tmpdir(), `attp_out_${tag}.webp`);
  fs.writeFileSync(tmpIn, mp4Buffer);
  try {
    const args = [
      '-y', '-i', tmpIn,
      '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,fps=15,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000',
      '-c:v', 'libwebp', '-preset', 'default', '-loop', '0', '-vsync', '0',
      '-pix_fmt', 'yuva420p', '-quality', '75', '-compression_level', '6',
      tmpOut,
    ];
    const r = await runAny(args, { timeoutMs: 60_000 });
    if (r.code !== 0 || !fs.existsSync(tmpOut)) {
      throw new Error(`ffmpeg exit ${r.code}${r.bin ? ' (' + path.basename(r.bin) + ')' : ''}: ${String(r.err || '').trim().slice(-200)}`);
    }
    return fs.readFileSync(tmpOut);
  } finally {
    try { fs.unlinkSync(tmpIn); } catch (_) {}
    try { fs.unlinkSync(tmpOut); } catch (_) {}
  }
}

/** writeExifWebp(webpBuffer, { packname, author }) → same webp buffer + EXIF packname/author */
async function writeExifWebp(webpBuffer, { packname = 'Sticker', author = '' } = {}) {
  const img = new webp.Image();
  await img.load(webpBuffer);

  const json = {
    'sticker-pack-id': crypto.randomBytes(32).toString('hex'),
    'sticker-pack-name': packname,
    'sticker-pack-publisher': author,
    emojis: ['🤖'],
  };
  const exifAttr = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
  ]);
  const jsonBuffer = Buffer.from(JSON.stringify(json), 'utf8');
  const exif = Buffer.concat([exifAttr, jsonBuffer]);
  exif.writeUIntLE(jsonBuffer.length, 14, 4);
  img.exif = exif;
  return img.save(null);
}

/** writeExifVid(mp4Buffer, { packname, author }) → animated-webp sticker buffer with EXIF embedded */
async function writeExifVid(mp4Buffer, opts = {}) {
  const webpBuffer = await mp4ToAnimatedWebp(mp4Buffer);
  return writeExifWebp(webpBuffer, opts);
}

module.exports = { writeExifVid, writeExifWebp, mp4ToAnimatedWebp };
