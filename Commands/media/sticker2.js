/**
 * .sticker2 / .s2 — WhatsApp ke naye "sound / voice sticker" (sticker jisme awaaz hoti hai)
 * YA kisi VIDEO (reply mein) se, uski asal awaaz nikaal kar wapas ek normal VOICE NOTE bana deta hai.
 *
 * Use: kisi STICKER ya kisi VIDEO ke REPLY mein ".sticker2" ya ".s2" likho.
 *   - Sticker: agar us sticker ke andar asal mein audio hai (WhatsApp ka naya sound-sticker format),
 *     to uski original awaaz voice note (ptt) ban kar wapas aa jaati hai.
 *   - Video: us video ke andar jo bhi awaaz/audio track hai, wahi voice note (ptt) ban kar nikal aati hai
 *     (video-note/short-video sab chalte hain — WhatsApp ke "video notes" bhi andar se normal videoMessage hi hote hain).
 *   - Agar media silent hai (koi audio stream hi nahi), to saaf bata diya jaata hai ke isme koi awaaz nahi.
 *
 * NOTE: "sound stickers" WhatsApp ka bilkul naya feature hai (abhi rollout ho raha hai) —
 * media ki underlying file download karke ffmpeg se dekha jaata hai ke uske andar
 * koi audio stream hai ya nahi, phir use ogg/opus voice note mein convert kar diya jaata hai.
 */
'use strict';

const fs   = require('fs');
const os   = require('os');
const path = require('path');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const ffmpegBin = require('../../utils/ffmpegBin');

const unlink = (p) => { try { if (p && fs.existsSync(p)) fs.unlinkSync(p); } catch (_) {} };

// current message ke andar quoted (reply kiya gaya) message dhoondo — ephemeral wrapper ke saath bhi
function getQuoted(msg) {
  let m = msg.message || {};
  if (m.ephemeralMessage) m = m.ephemeralMessage.message || {};
  if (m.viewOnceMessageV2) m = m.viewOnceMessageV2.message || {};
  if (m.viewOnceMessage) m = m.viewOnceMessage.message || {};
  const ctx =
    m.extendedTextMessage?.contextInfo ||
    m.imageMessage?.contextInfo ||
    m.videoMessage?.contextInfo ||
    m.stickerMessage?.contextInfo ||
    null;
  if (!ctx?.quotedMessage) return null;
  return { ctx, quotedMessage: ctx.quotedMessage };
}

// quoted message ke andar jo bhi actual "media" hai (sticker/video/audio — ephemeral/viewOnce wrapper ke saath bhi) nikaalo
function unwrapQuoted(q) {
  let m = q;
  for (let i = 0; m && i < 4; i++) {
    const w = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension'].find((k) => m[k]?.message);
    if (!w) break;
    m = m[w].message;
  }
  if (m?.stickerMessage) return { type: 'sticker', ext: 'webp' };
  if (m?.videoMessage)   return { type: 'video',   ext: 'mp4' };
  if (m?.audioMessage)   return { type: 'audio',   ext: 'ogg' };
  return null;
}

module.exports = {
  name: 'sticker2',
  aliases: ['s2', 'stickervoice', 'svoice', 'stickersound'],
  category: 'media',
  description: 'Voice/sound sticker YA video (reply mein) se uski asal awaaz nikaal kar voice note banata hai',
  usage: 'Kisi sticker ya video ke reply mein: .sticker2 (ya .s2)',

  async execute(sock, msg, args, ctx) {
    const chatId = msg.key.remoteJid;
    const reply  = (text) => sock.sendMessage(chatId, { text }, { quoted: msg });
    const react  = (emoji) => sock.sendMessage(chatId, { react: { text: emoji, key: msg.key } }).catch(() => {});

    const q = getQuoted(msg);
    const kind = q ? unwrapQuoted(q.quotedMessage) : null;
    if (!q || !kind) {
      return reply(
        '❌ *Kisi sticker YA video ke reply mein* `.sticker2` (ya `.s2`) *likho.*\n\n' +
        '🎙️ Us sticker/video ke andar jo bhi awaaz hai (WhatsApp ka naya "sound sticker" ho ya normal video), main uski original voice note nikaal dunga.'
      );
    }

    await react('⏳');

    const quotedMsgObj = {
      key: {
        remoteJid: chatId,
        id: q.ctx.stanzaId,
        participant: q.ctx.participant,
        fromMe: false,
      },
      message: q.quotedMessage,
    };

    let inPath = null, outPath = null;
    try {
      let buf;
      try {
        buf = await downloadMediaMessage(quotedMsgObj, 'buffer', {}, { reuploadRequest: sock.updateMediaMessage });
      } catch (e) {
        await react('❌');
        return reply(`❌ Is ${kind.type === 'video' ? 'video' : 'sticker'} ko download nahi kar paya: ${e.message}`);
      }
      if (!buf || !buf.length) {
        await react('❌');
        return reply(`❌ Download ho gaya lekin khaali nikla.`);
      }

      const stamp = Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      inPath  = path.join(os.tmpdir(), `stk_in_${stamp}.${kind.ext}`);
      outPath = path.join(os.tmpdir(), `stk_out_${stamp}.ogg`);
      fs.writeFileSync(inPath, buf);

      // sirf audio nikaalo (-vn): agar media mein koi audio stream hi nahi hai to ffmpeg fail ho jayega —
      // yahi hamara signal hai ke "yeh silent/normal (bina awaaz wala) media hai".
      const ffArgs = [
        '-y', '-i', inPath,
        '-vn', '-map', '0:a:0',
        '-c:a', 'libopus', '-ar', '48000', '-ac', '1', '-b:a', '32k',
        outPath,
      ];
      const r = await ffmpegBin.runAny(ffArgs, { timeoutMs: 30000 });

      if (r.code !== 0 || !fs.existsSync(outPath) || fs.statSync(outPath).size < 200) {
        await react('🔇');
        return reply(
          `🔇 *Is ${kind.type === 'video' ? 'video' : 'sticker'} mein koi awaaz nahi mili.*\n\n` +
          `Yeh ya to silent hai, ya tumhare server ke ffmpeg se abhi read nahi ho pa raha — ` +
          'agar tumhe pakka pata hai isme awaaz hai to iska screenshot/export bhej do, main dobara dekh lunga.'
        );
      }

      const audioBuf = fs.readFileSync(outPath);
      await sock.sendMessage(chatId, {
        audio: audioBuf,
        mimetype: 'audio/ogg; codecs=opus',
        ptt: true,
      }, { quoted: msg });
      await react('✅');
    } catch (e) {
      console.error('[Sticker2] Error:', e.message);
      await react('❌');
      try { await reply(`❌ Error: ${e.message}`); } catch (_) {}
    } finally {
      unlink(inPath);
      unlink(outPath);
    }
  },
};
