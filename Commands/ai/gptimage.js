/**
 * GPT Image Command
 * Multi-API fallback system for image analysis
 * By Mr.Muneeb Ali
 */

const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { webp2png } = require('../../utils/webp2mp4');
const sharp = require('sharp');

const { describe } = require('../../utils/vision');
const imageGen = require('../../utils/imageGen');

// GENERATION (no image replied): reuses utils/imageGen.js — keyed free tiers (Cloudflare / NVIDIA / Hugging Face) first when a key
// is stored, then Pollinations, Gemini, others, Stable Horde. An actual image buffer is delivered, never a link or plain text.
async function generateAndSend(sock, msg, extra, prompt, deps) {
  try { await sock.sendPresenceUpdate('composing', extra.from); } catch (_) {}
  let wait; try { wait = await sock.sendMessage(extra.from, { text: '🎨 Image ban rahi hai, 10-60 second lag sakte hain...' }, { quoted: msg }); } catch (_) {}
  try {
    const { buffer } = await deps.generate(prompt);
    let out = buffer;
    if (out.length > 5 * 1024 * 1024) { try { out = await sharp(out).jpeg({ quality: 82 }).toBuffer(); } catch (_) {} }
    await sock.sendMessage(extra.from, { image: out, caption: `🎨 ${prompt.slice(0, 150)}` }, { quoted: msg });
    if (wait && wait.key) { try { await sock.sendMessage(extra.from, { delete: wait.key }); } catch (_) {} }
  } catch (error) {
    console.error('[gptimage] generation failed:', String(error && error.message).slice(0, 200));
    if (wait && wait.key) { try { await sock.sendMessage(extra.from, { delete: wait.key }); } catch (_) {} }
    await extra.reply('❌ Abhi saari image services busy hain. Thodi der baad dobara try karo, ya prompt chhota/saaf likho (English me behtar chalta hai).\n\n_Owner ke liye: *.aikey providers* se Cloudflare/HuggingFace ki free key lagao, image zyada bharose se banegi._');
  }
}

async function callGeminiWithFallback(base64Image, prompt) {
  const { text } = await describe(Buffer.from(base64Image, 'base64'), prompt + '\n\n(Jawab usi zaban/lehje mein do jis mein sawaal poochha gaya hai.)');
  return text;
}

module.exports = {
  name: 'gptimage',
  aliases: ['gptimg', 'editimage', 'vision', 'gi'],
  category: 'ai',
  description: 'Generate an image from a prompt, or analyze a replied image (Vision AI)',
  usage: '.gptimage <prompt>  (generate)   |   .gptimage <question> (reply to image/sticker → analyze)',
  _deps: { generate: (p) => imageGen.generate(p) },   // overridable in tests

  async execute(sock, msg, args, extra) {
    try {

      // ── 1. Mode: replied image/sticker → analyze (unchanged);  otherwise → GENERATE an image ──
      const ctxInfo = msg.message?.extendedTextMessage?.contextInfo;
      const quotedMsg = ctxInfo?.quotedMessage;
      const isImage = !!quotedMsg?.imageMessage;
      const isSticker = !!quotedMsg?.stickerMessage;
      const prefix = extra.prefix || '.';

      if (!isImage && !isSticker) {
        const quotedText = quotedMsg?.conversation || quotedMsg?.extendedTextMessage?.text || '';
        const genPrompt = (args.join(' ').trim() || String(quotedText).trim()).replace(/\s+/g, ' ').slice(0, 600);
        if (!genPrompt) {
          return await extra.reply(
            '🎨 *GPT Image*\n\n' +
            `*Image banana:* ${prefix}gptimage <prompt>\n   Example: ${prefix}gptimage a cyberpunk city at night\n\n` +
            `*Image samajhna:* kisi image/sticker ko reply karke ${prefix}gptimage <sawaal>\n   Example: ${prefix}gptimage is image mein kya hai?`
          );
        }
        return await generateAndSend(sock, msg, extra, genPrompt, module.exports._deps);
      }

      // ── 2. Prompt (analysis mode) ──
      const prompt = args.join(' ').trim() || 'Is image mein kya hai? Detail mein batao.';

      // ── 4. Animated sticker check ──
      if (isSticker) {
        const stickerMsg = quotedMsg.stickerMessage;
        const isAnimated = stickerMsg.isAnimated || stickerMsg.mimetype?.includes('animated');
        if (isAnimated) {
          return await extra.reply('❌ Animated sticker support nahi. Static image use karo.');
        }
      }

      // ── 5. Processing message ──
      await extra.reply('⏳ Image analyze ho rahi hai...');

      // ── 6. Target message ──
      const targetMessage = {
        key: {
          remoteJid: extra.from,
          id: ctxInfo.stanzaId,
          participant: ctxInfo.participant,
        },
        message: ctxInfo.quotedMessage,
      };

      // ── 7. Download image ──
      let mediaBuffer = await downloadMediaMessage(
        targetMessage,
        'buffer',
        {},
        { logger: undefined, reuploadRequest: sock.updateMediaMessage }
      );

      if (!mediaBuffer) {
        return await extra.reply('❌ Image download nahi hui. Dobara try karo.');
      }

      // ── 8. Sticker to PNG convert ──
      if (isSticker) {
        try {
          mediaBuffer = await webp2png(mediaBuffer);
        } catch (err) {
          console.error('Sticker convert error:', err);
          return await extra.reply('❌ Sticker convert nahi hua. Regular image use karo.');
        }
      }

      // ── 9. JPEG convert ──
      let finalBuffer;
      try {
        finalBuffer = await sharp(mediaBuffer)
          .jpeg({ quality: 85 })
          .toBuffer();
      } catch (err) {
        console.error('Sharp error:', err);
        finalBuffer = mediaBuffer;
      }

      // ── 10. Base64 convert ──
      const base64Image = finalBuffer.toString('base64');

      // ── 11. Multi-API call with fallback ──
      const result = await callGeminiWithFallback(base64Image, prompt);

      // ── 12. Result send karo (clean, no extra caption) ──
      await sock.sendMessage(
        extra.from,
        {
          text: `✨ *Vision Result*\n\n${result}`
        },
        { quoted: msg }
      );

    } catch (error) {
      console.error('Gptimage command error:', error);

      return await extra.reply('❌ Abhi image analyze nahi ho saki (saari AI services busy hain). Thodi der baad dobara try karo.');
    }
  },
};
