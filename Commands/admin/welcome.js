'use strict';

/**
 * .welcome — naye member ke group join karne par welcome message.
 *
 *   .welcome              ya  .welcome status   → current status + message dikhao
 *   .welcome on                                 → welcome ON (group admin / bot owner)
 *   .welcome off                                → welcome OFF (group admin / bot owner)
 *   .welcome set <message>                      → custom message set karo (group admin / bot owner)
 *                                                  placeholders: @user (naye member ka mention), @group (group ka naam)
 *   .welcome @user   (ya kisi member ke message pe reply karke sirf .welcome)
 *                                                → USS member ko turant/manually welcome karo (DP-card ke saath,
 *                                                  bilkul auto-welcome jaisa) — "mention" word likhna zaroori NAHI hai,
 *                                                  bas @mention karo ya reply karo. Yeh GENERAL command hai: jab bot
 *                                                  public mood mein ho (selfMode OFF) to koi bhi group member use kar sakta hai.
 *   .welcome mention @user                      → same as upar (purana syntax bhi chalta rahega)
 *
 * NOTE: handler.js ka actual auto-welcome (join hone par) sirf tabhi chalta hai jab `.welcome on` kiya gaya ho —
 * ye command wahi missing switch hai. DP-card/caption ka design utils/welcomeCard.js mein hai — handler.js ka
 * auto-welcome aur yeh command dono wahi shared helper use karte hain, taaki dono jagah EXACT wahi look ho.
 */

const database    = require('../../database');
const perm        = require('../lib/perm');
const welcomeCard = require('../../utils/welcomeCard');

const DEFAULT_WELCOME = 'Welcome @user to @group! 👋';
const RECOGNIZED = new Set(['on', 'off', 'status', 'set', 'mention']);

module.exports = {
  name: 'welcome',
  aliases: ['setwelcome'],
  category: 'admin',
  description: 'Naye member ke join hone par welcome message — on/off, custom message, ya manual trigger',
  usage: '.welcome on | off | status | set <message> | @user',
  groupOnly: true,

  async execute(sock, msg, args, extra) {
    const { from, reply, isAdmin, isOwner, groupMetadata, prefix } = extra;
    const subRaw = (args[0] || '').toLowerCase();

    const ctx = msg.message?.extendedTextMessage?.contextInfo;
    const mentionedJids = ctx?.mentionedJid || [];
    const hasMentionOrReply = !!(mentionedJids.length || ctx?.participant);

    // ── Manual trigger — "mention" word likhna zaroori nahi, bas @mention ya reply se chal jata hai.
    //    GENERAL: koi bhi member use kar sakta hai (selfMode/public-mood check handler.js pehle se karta hai). ──
    const isMentionTrigger = subRaw === 'mention' || (hasMentionOrReply && !RECOGNIZED.has(subRaw));
    if (isMentionTrigger) {
      const targetJid = mentionedJids[0] || ctx?.participant;
      if (!targetJid) {
        return reply(`❌ Kisi member ko @mention karo ya unke message pe reply karke *${prefix}welcome* likho.`);
      }
      const pNum = String(targetJid).split('@')[0].split(':')[0];
      try {
        await welcomeCard.sendWelcomeCard(sock, from, targetJid, groupMetadata, { name: pNum });
      } catch (e) {
        console.error('[welcome mention]', e.message);
        return reply('❌ Welcome message bhejne mein masla hua, dobara try karo.');
      }
      return;
    }

    const sub = subRaw;
    // ── baaki sab (status/on/off/set) ke liye status free hai, par on/off/set admin-only ──
    const senderIsPrivileged = !!(isOwner || isAdmin || perm.isPrivileged(sock, msg, extra));

    if (!sub || sub === 'status') {
      const gs = database.getGroupSettings(from);
      return reply(
        `👋 *Welcome Message*\n\n` +
        `Status: ${gs.welcome ? '✅ ON' : '❌ OFF'}\n` +
        `Message: ${gs.welcomeMessage ? gs.welcomeMessage : `_(default)_ stylish DP-card (${DEFAULT_WELCOME})`}\n\n` +
        `📌 *Commands:*\n` +
        `• *${prefix}welcome on* — chalu karo (admin/owner)\n` +
        `• *${prefix}welcome off* — band karo (admin/owner)\n` +
        `• *${prefix}welcome set <message>* — custom message (admin/owner)\n` +
        `   _placeholders: @user, @group_\n` +
        `• *${prefix}welcome @user* (ya reply karke *${prefix}welcome*) — kisi member ko manually welcome karo (sab use kar sakte hain)`
      );
    }

    if (sub === 'on' || sub === 'off') {
      if (!senderIsPrivileged) return reply('🔒 Yeh sirf *group admin* ya *bot owner* kar sakta hai.');
      database.updateGroupSettings(from, { welcome: sub === 'on' });
      return reply(sub === 'on'
        ? '✅ Welcome message *ON* kar diya — naye members ko ab DP-card ke saath welcome milega.'
        : '❌ Welcome message *OFF* kar diya.');
    }

    if (sub === 'set') {
      if (!senderIsPrivileged) return reply('🔒 Yeh sirf *group admin* ya *bot owner* kar sakta hai.');

      // ── Raw text se nikalo, `args` se NAHI ──
      // `args` upar handler.js mein `body.split(/\s+/)` se bana hai — koi bhi whitespace run
      // (double-space, tab, special space) ek hi normal space mein collapse ho jata hai. Jo log
      // apna "bhalu"/ASCII-art welcome text (jisme spacing hi uski shape banati hai, jaise
      // "(\(\  (\(\ ") set karte hain, unka art args.join(' ') ke baad apni exact spacing kho deta
      // hai aur tuta hua dikhta hai — JABKI confirm-reply mein wahi (ab-tak collapse ho chuka) text
      // theek dikhta hai, isliye farak sirf actual welcome-send par hi nazar aata tha. Fix: original
      // message ke raw text se seedha ".welcome set " ke baad wala hissa nikalo, bina re-split/join kiye.
      const rawBody = String(msg.message?.conversation || msg.message?.extendedTextMessage?.text || '');
      const rawMatch = rawBody.match(/^\s*\S+\s+\S+\s?([\s\S]*)$/);   // [prefix+cmdname] [set] <rest — exact>
      const message = (rawMatch && rawMatch[1] ? rawMatch[1] : args.slice(1).join(' ')).trim();

      if (!message) {
        return reply(
          `❓ Likho: *${prefix}welcome set <message>*\n\n` +
          `Placeholders: @user (naye member), @group (group ka naam)\n` +
          `Example: *${prefix}welcome set Welcome @user to @group! Masti karo aur rules follow karo 🎉*\n\n` +
          `_Khali chhod do (kabhi set na karo) to hamara stylish default DP-card chalega._`
        );
      }
      database.updateGroupSettings(from, { welcomeMessage: message });
      return reply(`✅ Welcome message set ho gaya (DP-card ke saath yehi caption use hoga):\n\n${message}`);
    }

    return reply(`❓ Likho: *${prefix}welcome on | off | status | set <message> | @user*`);
  },
};
