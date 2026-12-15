/**
 * Antiforward Command — koi bhi forwarded message (text/image/video/document/audio/sticker)
 * group mein allowed nahi. warn/delete/kick configurable.
 *
 *   .antiforward            → status dikhao
 *   .antiforward on         → chalu (default action: delete)
 *   .antiforward off        → band
 *   .antiforward set warn | delete | kick
 *   .antiforward get        → current config dikhao
 *   .antiforward reset      → off + action wapas default (delete) par
 */

const database = require('../../database');

module.exports = {
  name: 'antiforward',
  aliases: ['noforward'],
  category: 'admin',
  description: 'Forwarded messages group mein block karo (warn/delete/kick)',
  usage: '.antiforward on | off | set warn|delete|kick | get | reset',
  groupOnly: true,
  adminOnly: true,
  botAdminNeeded: true,

  async execute(sock, msg, args, extra) {
    try {
      const { from, reply } = extra;

      if (!args[0]) {
        const settings = database.getGroupSettings(from);
        const status = settings.antiforward ? 'ON' : 'OFF';
        const action = settings.antiforwardAction || 'delete';
        return reply(
          `↪️ *Antiforward Status*\n\n` +
          `Status: *${status}*\n` +
          `Action: *${action}*\n\n` +
          `Usage:\n` +
          `  .antiforward on\n` +
          `  .antiforward off\n` +
          `  .antiforward set warn | delete | kick\n` +
          `  .antiforward get\n` +
          `  .antiforward reset`
        );
      }

      const opt = args[0].toLowerCase();

      if (opt === 'on') {
        if (database.getGroupSettings(from).antiforward) {
          return reply('*Antiforward is already on*');
        }
        database.updateGroupSettings(from, { antiforward: true });
        return reply(`✅ *Antiforward ON*\nAction: *${database.getGroupSettings(from).antiforwardAction || 'delete'}* (badalne ke liye: .antiforward set warn | delete | kick)`);
      }

      if (opt === 'off') {
        database.updateGroupSettings(from, { antiforward: false });
        return reply('❌ *Antiforward OFF*');
      }

      if (opt === 'set') {
        if (args.length < 2) {
          return reply('❓ *Likho: .antiforward set warn | delete | kick*');
        }
        const setAction = args[1].toLowerCase();
        if (!['warn', 'delete', 'kick'].includes(setAction)) {
          return reply('❌ *Invalid action. Choose warn, delete ya kick.*');
        }
        database.updateGroupSettings(from, {
          antiforwardAction: setAction,
          antiforward: true,   // set karte hi auto-enable
        });
        const _d = { warn: 'Message delete + warning (3 warnings = remove)', delete: 'Message sirf delete (silent)', kick: 'Message delete + user remove' }[setAction];
        return reply(`✅ *Antiforward action set: ${setAction}*\n${_d}\n\n(Antiforward ab *ON* hai)`);
      }

      if (opt === 'get') {
        const settings = database.getGroupSettings(from);
        const status = settings.antiforward ? 'ON' : 'OFF';
        const action = settings.antiforwardAction || 'delete';
        return reply(`*Antiforward Configuration:*\nStatus: ${status}\nAction: ${action}`);
      }

      if (opt === 'reset') {
        database.updateGroupSettings(from, { antiforward: false, antiforwardAction: 'delete' });
        return reply('🔄 *Antiforward reset* — OFF, action wapas default (*delete*) par.');
      }

      return reply('*Use .antiforward for usage.*');

    } catch (error) {
      await extra.reply(`❌ Error: ${error.message}`);
    }
  }
};
