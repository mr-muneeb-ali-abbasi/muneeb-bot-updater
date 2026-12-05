'use strict';
/**
 * .adminguard — ADMIN WATCHDOG (see utils/adminGuard.js for how it works and its limits)
 *
 *   .adminguard                      status of THIS group
 *   .adminguard on | off             enable / disable (bot owner or group creator only)
 *   .adminguard trust @user          never monitor / demote this admin (owner / creator only)
 *   .adminguard untrust @user
 *   .adminguard trusted              list trusted admins
 *   .adminguard set removals 5 20    demote when a monitored admin removes 5 members within 20 s
 *   .adminguard set demotes 3 60     …or demotes 3 admins within 60 s
 *   .adminguard watch @user          start the 24 h monitoring manually   |   .adminguard unwatch @user  (manual override)
 *   .adminguard log [n]              last security-log entries of this group (any admin)
 *
 * Changing anything requires the bot owner or the group creator — a (new) admin can never switch the guard off or trust himself.
 */
const guard = require('../../utils/adminGuard');

const num = (j) => guard.digits(j);
const mention = (j) => '@' + num(j);

function targetsFrom(msg, args) {
  const ctx = msg.message?.extendedTextMessage?.contextInfo || {};
  const out = [];
  for (const j of ctx.mentionedJid || []) out.push(j);
  if (!out.length && ctx.participant && ctx.quotedMessage) out.push(ctx.participant);
  for (const a of args || []) { const d = String(a).replace(/[^0-9]/g, ''); if (/^\+?\d{7,15}$/.test(String(a).trim()) && d) out.push(d + '@s.whatsapp.net'); }
  return [...new Set(out)];
}
/** every id variant (phone / LID) of a target, completed from the group's participant list */
function idsFor(jid, meta) { return guard.completeIds(meta, guard.idsOf(jid)); }

module.exports = {
  name: 'adminguard',
  aliases: ['adminwatchdog', 'agd', 'adminwatch'],
  category: 'admin',
  description: 'Admin Watchdog: monitors new admins for 24h and stops mass-removal attacks',
  usage: '.adminguard on|off|status|trust @user|untrust @user|trusted|set removals N S|watch @user|unwatch @user|log',
  groupOnly: true,
  adminOnly: true,
  botAdminNeeded: false,

  async execute(sock, msg, args, extra) {
    try {
      const from = extra.from;
      const sub = String(args[0] || 'status').toLowerCase();
      let meta = null; try { meta = await sock.groupMetadata(from); } catch (_) {}

      const senderJids = [msg.key.participant, msg.key.participantPn, msg.key.senderPn, extra.sender].filter(Boolean);
      const senderIds = guard.completeIds(meta, [...new Set(senderJids.flatMap((j) => guard.idsOf(j)))]);
      const isCreator = !!meta && senderIds.some((i) => guard.creatorIds(meta).includes(i));
      const canManage = !!(extra.isOwner || extra.isSuperAdmin || extra.isMainDeveloper || isCreator);
      const deny = () => extra.reply('🔒 Ye setting sirf *bot owner* ya *group creator* badal sakta hai (taaki koi naya admin guard band na kar sake).');

      if (sub === 'status' || sub === 'get') {
        const st = guard.status(from);
        const kind = meta?.isCommunityAnnounce ? '📣 Community announcement group' : (meta?.linkedParent ? '🏘️ Community sub-group' : (meta?.isCommunity ? '🏘️ Community' : '👥 Normal group'));
        const watching = st.watching.length ? st.watching.map((w) => `• @${w.key} — ${w.hoursLeft.toFixed(1)}h baaki${w.manual ? ' (manual)' : ''}`).join('\n') : '— koi naya admin monitor nahi ho raha';
        return sock.sendMessage(from, {
          text:
            `🛡️ *ADMIN GUARD*\n${kind}\n\n` +
            `Status : *${st.enabled ? '🟢 ON' : '🔴 OFF'}*\n` +
            `Limit  : ${st.removals} removals / ${st.seconds}s  •  ${st.demotes} demotes / ${st.demoteSeconds}s\n` +
            `Trusted: ${st.trusted.length ? st.trusted.map((t) => '@' + t).join(' ') : '—'}\n\n` +
            `👀 *Monitoring (24h):*\n${watching}\n\n` +
            `*Commands:* .adminguard on/off • trust @u • untrust @u • trusted • set removals N S • set demotes N S • watch @u • unwatch @u • log\n` +
            `_Sirf naye admin (promote hone ke 24 ghante) monitor hote hain. Owner, group creator aur trusted par kuch nahi lagta._`,
          mentions: [...st.trusted.map((t) => t + '@s.whatsapp.net'), ...st.watching.map((w) => w.key + '@s.whatsapp.net')],
        }, { quoted: msg });
      }

      if (sub === 'log') {
        const n = Math.min(20, Math.max(1, parseInt(args[1], 10) || 8));
        const rows = guard.readLog(from, n);
        if (!rows.length) return extra.reply('📜 Is group ka security log khaali hai.');
        return extra.reply('📜 *Admin Guard log*\n\n' + rows.map((r) => `• ${r.at.replace('T', ' ').slice(0, 19)} — *${r.event}*${r.actor ? ' @' + r.actor : ''}${r.reason ? '\n   ' + String(r.reason).slice(0, 140) : ''}`).join('\n'));
      }

      if (sub === 'trusted') {
        const st = guard.status(from);
        return sock.sendMessage(from, { text: st.trusted.length ? '🤝 *Trusted admins:*\n' + st.trusted.map((t) => '• @' + t).join('\n') : '🤝 Koi trusted admin set nahi hai.', mentions: st.trusted.map((t) => t + '@s.whatsapp.net') }, { quoted: msg });
      }

      // everything below changes settings → owner / creator only
      if (!['on', 'off', 'trust', 'untrust', 'set', 'watch', 'unwatch'].includes(sub)) return extra.reply('❌ Use: .adminguard on | off | status | trust @user | untrust @user | trusted | set | watch | unwatch | log');
      if (!canManage) return deny();

      if (sub === 'on') {
        guard.setEnabled(from, true);
        const adminNote = extra.isBotAdmin === false ? '\n\n⚠️ Bot is group ka *admin nahi* hai — admin banao, warna demote nahi kar paunga.' : '';
        return extra.reply('✅ *Admin Guard ON*\nAb jo bhi naya admin banega wo 24 ghante monitor hoga; mass-removal par uska admin hata diya jayega.' + adminNote);
      }
      if (sub === 'off') { guard.setEnabled(from, false); return extra.reply('🔴 *Admin Guard OFF*'); }

      if (sub === 'set') {
        const what = String(args[1] || '').toLowerCase();
        if (!['removals', 'demotes'].includes(what) || !/^\d+$/.test(String(args[2] || ''))) return extra.reply('Use: *.adminguard set removals 5 20*  (5 removals / 20 sec)  ya  *.adminguard set demotes 3 60*');
        const g = what === 'removals' ? guard.setThresholds(from, { removals: args[2], seconds: args[3] }) : guard.setThresholds(from, { demotes: args[2], demoteSeconds: args[3] });
        return extra.reply(`✅ Limit set: *${g.removals} removals / ${g.seconds}s* • *${g.demotes} demotes / ${g.demoteSeconds}s*`);
      }

      const targets = targetsFrom(msg, args.slice(1));
      if (!targets.length) return extra.reply(`👤 Kisi ko @mention karo ya reply karo: *.adminguard ${sub} @user*`);
      const done = [];
      for (const t of targets) {
        const ids = idsFor(t, meta);
        if (sub === 'trust') { guard.trust(from, ids); done.push(t); }
        else if (sub === 'untrust') { guard.untrust(from, ids); done.push(t); }
        else if (sub === 'watch') {
          const why = guard.exemptReason(guard.status(from) && { trusted: guard.status(from).trusted }, ids, sock, meta);
          if (why) { await extra.reply(`ℹ️ ${mention(t)} par monitoring nahi lag sakti (${why}).`); continue; }
          guard.startWatch(from, ids, t, num(senderJids[0]), true); done.push(t);
        } else if (sub === 'unwatch') { if (guard.stopWatch(from, ids, 'manual override by owner/creator')) done.push(t); }
      }
      const verb = { trust: '🤝 Trusted', untrust: '↩️ Trust hata diya', watch: '👀 24h monitoring shuru', unwatch: '🛑 Monitoring band (manual override)' }[sub];
      if (!done.length) return extra.reply('ℹ️ Kuch change nahi hua.');
      return sock.sendMessage(from, { text: `${verb}: ${done.map(mention).join(' ')}`, mentions: done }, { quoted: msg });
    } catch (e) {
      console.error('[adminguard] error:', e);
      await extra.reply('❌ Admin Guard error: ' + e.message);
    }
  },
};
