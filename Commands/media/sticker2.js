/**
 * .sticker2 / .s2 — WhatsApp ke naye "sound / voice sticker" (sticker jisme awaaz hoti hai)
 * ko wapas ek normal VOICE NOTE mein nikaal deta hai.
 *
 * Use: kisi sticker ke REPLY mein ".sticker2" ya ".s2" likho.
 *   - Agar us sticker ke andar asal mein audio hai (WhatsApp ka naya sound-sticker format),
 *     to uski original awaaz voice note (ptt) ban kar wapas aa jaati hai.
 *   - Agar sticker normal (silent) hai, to saaf bata diya jaata hai ke isme koi awaaz nahi.
 *
 * NOTE: "sound stickers" WhatsApp ka bilkul naya feature hai (abhi rollout ho raha hai) —
 * sticker ki underlying media file download karke ffmpeg se dekha jaata hai ke uske andar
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

module.exports = {
  name: 'sticker2',
  aliases: ['s2', 'stickervoice', 'svoice', 'stickersound'],
  category: 'media',
  description: 'Voice/sound sticker (reply mein) se uski asal awaaz nikaal kar voice note banata hai',
  usage: 'Kisi sticker ke reply mein: .sticker2 (ya .s2)',

  async execute(sock, msg, args, ctx) {
    const chatId = msg.key.remoteJid;
    const reply  = (text) => sock.sendMessage(chatId, { text }, { quoted: msg });
    const react  = (emoji) => sock.sendMessage(chatId, { react: { text: emoji, key: msg.key } }).catch(() => {});

    const q = getQuoted(msg);
    if (!q || !q.quotedMessage.stickerMessage) {
      return reply(
        '❌ *Kisi sticker ke reply mein* `.sticker2` (ya `.s2`) *likho.*\n\n' +
        '🎙️ Agar us sticker ke andar awaaz hai (WhatsApp ka naya "sound sticker"), to main uski original voice note nikaal dunga.'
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
        return reply(`❌ Is sticker ko download nahi kar paya: ${e.message}`);
      }
      if (!buf || !buf.length) {
        await react('❌');
        return reply('❌ Sticker download ho gaya lekin khaali nikla.');
      }

      const stamp = Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      inPath  = path.join(os.tmpdir(), `stk_in_${stamp}.webp`);
      outPath = path.join(os.tmpdir(), `stk_out_${stamp}.ogg`);
      fs.writeFileSync(inPath, buf);

      // sirf audio nikaalo (-vn): agar sticker mein koi audio stream hi nahi hai to ffmpeg fail ho jayega —
      // yahi hamara signal hai ke "yeh normal/silent sticker hai".
      const args = [
        '-y', '-i', inPath,
        '-vn', '-map', '0:a:0',
        '-c:a', 'libopus', '-ar', '48000', '-ac', '1', '-b:a', '32k',
        outPath,
      ];
      const r = await ffmpegBin.runAny(args, { timeoutMs: 30000 });

      if (r.code !== 0 || !fs.existsSync(outPath) || fs.statSync(outPath).size < 200) {
        await react('🔇');
        return reply(
          '🔇 *Is sticker mein koi awaaz nahi mili.*\n\n' +
          'Yeh ya to ek normal (silent) sticker hai, ya tumhare WhatsApp ka "sound sticker" format abhi is server ke ffmpeg se read nahi ho pa raha — ' +
          'agar tumhe pakka pata hai is sticker mein awaaz hai to iska screenshot/export bhej do, main dobara dekh lunga.'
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
