'use strict';

/**
 * .goodbye — member ke group chhodne/nikalne par goodbye message.
 *
 *   .goodbye              ya  .goodbye status   → current status + message dikhao
 *   .goodbye on                                 → goodbye ON (group admin / bot owner)
 *   .goodbye off                                → goodbye OFF (group admin / bot owner)
 *   .goodbye set <message>                      → custom message set karo (group admin / bot owner)
 *                                                  placeholders: @user, @group
 *
 * NOTE: agar `.readd` (auto re-add) ON hai, to handler.js us member ko wapas add karne ki
 * koshish karta hai aur goodbye kabhi nahi chalta — yeh readd ke OFF hone par hi fire hota hai.
 */

const database = require('../../database');
const perm     = require('../lib/perm');

const DEFAULT_GOODBYE = 'Goodbye @user 👋 We will never miss you! 💀';

module.exports = {
  name: 'goodbye',
  aliases: ['setgoodbye'],
  category: 'admin',
  description: 'Member ke group chhodne par goodbye message — on/off ya custom message',
  usage: '.goodbye on | off | status | set <message>',
  groupOnly: true,

  async execute(sock, msg, args, extra) {
    const { from, reply, isAdmin, isOwner, prefix } = extra;
    const sub = (args[0] || '').toLowerCase();
    const senderIsPrivileged = !!(isOwner || isAdmin || perm.isPrivileged(sock, msg, extra));

    if (!sub || sub === 'status') {
      const gs = database.getGroupSettings(from);
      return reply(
        `👋 *Goodbye Message*\n\n` +
        `Status: ${gs.goodbye ? '✅ ON' : '❌ OFF'}\n` +
        (gs.readd ? `⚠️ *${prefix}readd ON hai* — jab tak readd ON rahega, goodbye kabhi fire nahi hoga (bot member ko wapas add karne ki koshish karta hai).\n` : '') +
        `Message: ${gs.goodbyeMessage ? gs.goodbyeMessage : `_(default)_ ${DEFAULT_GOODBYE}`}\n\n` +
        `📌 *Commands:*\n` +
        `• *${prefix}goodbye on* — chalu karo (admin/owner)\n` +
        `• *${prefix}goodbye off* — band karo (admin/owner)\n` +
        `• *${prefix}goodbye set <message>* — custom message (admin/owner)\n` +
        `   _placeholders: @user, @group_`
      );
    }

    if (sub === 'on' || sub === 'off') {
      if (!senderIsPrivileged) return reply('🔒 Yeh sirf *group admin* ya *bot owner* kar sakta hai.');
      database.updateGroupSettings(from, { goodbye: sub === 'on' });
      return reply(sub === 'on'
        ? '✅ Goodbye message *ON* kar diya.'
        : '❌ Goodbye message *OFF* kar diya.');
    }

    if (sub === 'set') {
      if (!senderIsPrivileged) return reply('🔒 Yeh sirf *group admin* ya *bot owner* kar sakta hai.');
      const message = args.slice(1).join(' ').trim();
      if (!message) {
        return reply(
          `❓ Likho: *${prefix}goodbye set <message>*\n\n` +
          `Placeholders: @user, @group\n` +
          `Example: *${prefix}goodbye set Goodbye @user, @group mein phir mil lenge! 👋*`
        );
      }
      database.updateGroupSettings(from, { goodbyeMessage: message });
      return reply(`✅ Goodbye message set ho gaya:\n\n${message}`);
    }

    return reply(`❓ Likho: *${prefix}goodbye on | off | status | set <message>*`);
  },
};
