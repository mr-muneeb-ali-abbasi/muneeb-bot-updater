'use strict';

/**
 * .welcome — naye member ke group join karne par welcome message.
 *
 *   .welcome              ya  .welcome status   → current status + message dikhao
 *   .welcome on                                 → welcome ON (group admin / bot owner)
 *   .welcome off                                → welcome OFF (group admin / bot owner)
 *   .welcome set <message>                      → custom message set karo (group admin / bot owner)
 *                                                  placeholders: @user (naye member ka mention), @group (group ka naam)
 *   .welcome mention [@user]  (ya kisi member ke message pe reply karke)
 *                                                → USS member ko turant/manually welcome karo — yeh
 *                                                  GENERAL command hai, jab bot public mood mein ho
 *                                                  (selfMode OFF) to koi bhi group member use kar sakta hai.
 *
 * NOTE: handler.js ka actual auto-welcome (join hone par) sirf tabhi chalta hai jab
 * `.welcome on` kiya gaya ho — ye command wahi missing switch hai.
 */

const database = require('../../database');
const perm     = require('../lib/perm');

const DEFAULT_WELCOME = 'Welcome @user to @group! 👋';

function buildMessage(tpl, pNum, groupName) {
  return (tpl || DEFAULT_WELCOME)
    .replace(/@user/g, `@${pNum}`)
    .replace(/@group/g, groupName || 'the group');
}

module.exports = {
  name: 'welcome',
  aliases: ['setwelcome'],
  category: 'admin',
  description: 'Naye member ke join hone par welcome message — on/off, custom message, ya manual trigger',
  usage: '.welcome on | off | status | set <message> | mention @user',
  groupOnly: true,

  async execute(sock, msg, args, extra) {
    const { from, reply, isAdmin, isOwner, groupMetadata, prefix } = extra;
    const sub = (args[0] || '').toLowerCase();

    // ── .welcome mention — GENERAL: koi bhi member use kar sakta hai ─────────────────
    if (sub === 'mention') {
      const ctx = msg.message?.extendedTextMessage?.contextInfo;
      const mentionedJids = ctx?.mentionedJid || [];
      const targetJid = mentionedJids[0] || ctx?.participant;
      if (!targetJid) {
        return reply(`❌ Kisi member ko @mention karo ya unke message pe reply karke *${prefix}welcome mention* likho.`);
      }
      const pNum  = String(targetJid).split('@')[0].split(':')[0];
      const gs    = database.getGroupSettings(from);
      const gName = groupMetadata?.subject || 'the group';
      const text  = buildMessage(gs.welcomeMessage, pNum, gName);
      return sock.sendMessage(from, { text, mentions: [targetJid] }, { quoted: msg });
    }

    // ── baaki sab (status/on/off/set) ke liye status free hai, par on/off/set admin-only ──
    const senderIsPrivileged = !!(isOwner || isAdmin || perm.isPrivileged(sock, msg, extra));

    if (!sub || sub === 'status') {
      const gs = database.getGroupSettings(from);
      return reply(
        `👋 *Welcome Message*\n\n` +
        `Status: ${gs.welcome ? '✅ ON' : '❌ OFF'}\n` +
        `Message: ${gs.welcomeMessage ? gs.welcomeMessage : `_(default)_ ${DEFAULT_WELCOME}`}\n\n` +
        `📌 *Commands:*\n` +
        `• *${prefix}welcome on* — chalu karo (admin/owner)\n` +
        `• *${prefix}welcome off* — band karo (admin/owner)\n` +
        `• *${prefix}welcome set <message>* — custom message (admin/owner)\n` +
        `   _placeholders: @user, @group_\n` +
        `• *${prefix}welcome mention @user* — kisi member ko manually welcome karo (sab use kar sakte hain)`
      );
    }

    if (sub === 'on' || sub === 'off') {
      if (!senderIsPrivileged) return reply('🔒 Yeh sirf *group admin* ya *bot owner* kar sakta hai.');
      database.updateGroupSettings(from, { welcome: sub === 'on' });
      return reply(sub === 'on'
        ? '✅ Welcome message *ON* kar diya — naye members ko ab welcome milega.'
        : '❌ Welcome message *OFF* kar diya.');
    }

    if (sub === 'set') {
      if (!senderIsPrivileged) return reply('🔒 Yeh sirf *group admin* ya *bot owner* kar sakta hai.');
      const message = args.slice(1).join(' ').trim();
      if (!message) {
        return reply(
          `❓ Likho: *${prefix}welcome set <message>*\n\n` +
          `Placeholders: @user (naye member), @group (group ka naam)\n` +
          `Example: *${prefix}welcome set Welcome @user to @group! Masti karo aur rules follow karo 🎉*`
        );
      }
      database.updateGroupSettings(from, { welcomeMessage: message });
      return reply(`✅ Welcome message set ho gaya:\n\n${message}`);
    }

    return reply(`❓ Likho: *${prefix}welcome on | off | status | set <message> | mention @user*`);
  },
};
