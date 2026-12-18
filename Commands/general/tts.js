'use strict';

/**
 * .tts — text ko saaf, natural, MALE voice-note mein badalta hai.
 *
 * Uses the same Edge-Neural TTS engine (utils/ttsEngine.js) jo voice-bot mein
 * istemaal hoti hai — saaf text-cleaning (emoji/markdown/symbols hata kar),
 * aur text ki script dekh kar (Hindi/Urdu/English) khud hi sahi awaaz chunti hai.
 *
 * NOTE: archive ka original version multi-language translate bhi karta tha
 * (".tts Hello spanish" jaisa), par woh `utils/voiceRouter.js`'s
 * detectTargetLang/LANG_NAMES/COUNTRY_TRIGGERS aur `utils/ttsEngine.js`'s
 * voicesForLang par depend karta tha — is live repo mein voiceRouter.js ek
 * BILKUL alag cheez hai (voice-bot ka command-router, language-detector
 * nahi) aur ttsEngine.js mein voicesForLang exist hi nahi karta. Isliye wahi
 * translate/multi-language hissa yahan se hata diya gaya hai — abhi .tts
 * sirf seedha text ko (jis zaban/script mein likha hai usi mein) bolta hai,
 * translate nahi karta. Multi-language chahiye to alag se bata dena, theek
 * se (apni dependencies ke sath) banaunga.
 */

const tts = require('../../utils/ttsEngine');
const config = require('../../config');

module.exports = {
  name: 'tts',
  aliases: ['texttospeech', 'speak'],
  category: 'general',
  desc: 'Text ko saaf, natural voice-note mein badlo',
  usage: '.tts <text>  ya kisi message pe reply karke .tts',

  async execute(sock, msg, args, extra) {
    const chatId = msg.key.remoteJid;
    const reply = (text) => (extra && typeof extra.reply === 'function')
      ? extra.reply(text)
      : sock.sendMessage(chatId, { text }, { quoted: msg });

    let text = args.join(' ').trim();

    // reply-to-message → uska text/caption uthao
    const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const quotedText = quoted?.conversation
      || quoted?.extendedTextMessage?.text
      || quoted?.imageMessage?.caption
      || quoted?.videoMessage?.caption
      || '';

    if (quotedText) text = quotedText;

    if (!text) {
      return reply('🗣️ *Usage:* .tts <text>\nMisal: .tts Hello World\n\nYa kisi message pe reply karke sirf *.tts* likho.');
    }

    try {
      await sock.sendPresenceUpdate('recording', chatId);
    } catch (_) {}

    try {
      const audioBuf = await tts.textToVoiceNote(text);

      // .tts ek branding/utility command hai (voice-bot ki tarah "saaf" rakhne
      // wali auto-chat nahi), isliye yahan channel button + logo jaan-bujh kar
      // manually laga rahe hain — global channelTag.js PTT voice-notes ko
      // (jaan-bujh kar) skip karta hai, is command ke liye alag se lagate hain.
      await sock.sendMessage(chatId, {
        audio: audioBuf,
        mimetype: 'audio/ogg; codecs=opus',
        ptt: true,
        contextInfo: {
          forwardingScore: 1,
          isForwarded: true,
          forwardedNewsletterMessageInfo: {
            newsletterJid: config.newsletterJid || '120363406636688300@newsletter',
            newsletterName: config.botName || 'Mr.Muneeb Ali Bot',
            serverMessageId: -1,
          },
        },
      }, { quoted: msg });
    } catch (err) {
      console.error('[TTS] Error:', err.message);
      await reply('❌ Voice note banane mein masla ho gaya, thodi der baad dobara try karein.');
    }
  },
};
