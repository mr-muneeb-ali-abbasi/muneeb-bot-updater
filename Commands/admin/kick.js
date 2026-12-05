/**
 * Kick Command
 * Remove mentioned or replied users from the group
 * Includes robust self-kick prevention for PN/LID IDs
 */

const config = require('../../config');
const handler = require('../../handler');
const attitude = require('../../utils/attitudeMessages');
const mediaFetch = require('../../utils/mediaFetch');
const path = require('path');

// 🎬 Kick video (own GitHub repo). Cached in memory + data/kick-video.mp4 after the first download.
const KICK_VIDEO_URL = config.kickVideoUrl || 'https://github.com/mrmuneebali907-byte/Muneeb-Bot-videos-/raw/refs/heads/main/VID-20260611-WA0103.mp4';
const KICK_VIDEO_FILE = path.join(__dirname, '..', '..', 'data', 'kick-video.mp4');


module.exports = {
  name: 'kick',
  aliases: ['remove'],
  category: 'admin',
  description: 'Kick mentioned/replied members from the group',
  usage: '.kick @user  (video first, then removal)  |  .kick @user force  (no video)',
  groupOnly: true,
  adminOnly: true,
  botAdminNeeded: true,
  
  _deps: { getKickVideo: () => mediaFetch.getBuffer({ key: 'kick', url: KICK_VIDEO_URL, localPath: KICK_VIDEO_FILE }) },   // overridable in tests

  async execute(sock, msg, args, extra) {
    try {
      const chatId = extra.from;
      const ctx = msg.message?.extendedTextMessage?.contextInfo;
      const mentioned = ctx?.mentionedJid || [];
      let usersToKick = [];
      
      if (mentioned && mentioned.length > 0) {
        usersToKick = mentioned;
      } else if (ctx?.participant && ctx.stanzaId && ctx.quotedMessage) {
        usersToKick = [ctx.participant];
      }
      
      if (usersToKick.length === 0) {
        return extra.reply('👤 Mention or reply to the user you want to kick.');
      }

      // ============================================================
      // 👑 OWNER PROTECTION — Same deep logic jo bot ke liye hai
      // ============================================================
      const OWNER_NUMBER = '923196615238';

      const metadata = await sock.groupMetadata(chatId);
      const participants = metadata.participants || [];

      // Owner ke saare possible JID formats nikalo group participants se
      const ownerParticipant = participants.find((p) => {
        const pId = (p.id || '').replace('@s.whatsapp.net', '').replace('@lid', '').replace('@c.us', '').split(':')[0];
        const pPhoneNumber = (p.phoneNumber || '').replace('@s.whatsapp.net', '').split(':')[0];
        return pId === OWNER_NUMBER || pPhoneNumber === OWNER_NUMBER || (p.id || '').includes(OWNER_NUMBER);
      });

      const isTryingToKickOwner = usersToKick.some((userId) => {
        const userNum = userId.replace('@s.whatsapp.net', '').replace('@lid', '').replace('@c.us', '').split(':')[0];
        const userLidNumeric = userId.includes('@lid') ? userId.split('@')[0].split(':')[0] : '';

        // Direct phone number match
        if (userNum === OWNER_NUMBER || userId.includes(OWNER_NUMBER)) return true;

        // Participant-based cross match (LID <-> PN)
        if (ownerParticipant) {
          const pFullId = ownerParticipant.id || '';
          const pFullLid = ownerParticipant.lid || '';
          const pId = pFullId.split('@')[0].split(':')[0];
          const pLid = pFullLid.split('@')[0].split(':')[0];

          if (
            userId === pFullId ||
            userId === pFullLid ||
            userNum === pId ||
            userNum === pLid ||
            (userLidNumeric && pLid && userLidNumeric === pLid)
          ) return true;
        }

        return false;
      });

      if (isTryingToKickOwner) {
        await extra.reply(
          `⚠️ *Permission Denied ⚠️*\n\n` +
          `👑 *He is my Owner!* I cannot kick my owner. 😎✨\n\n` +
          `*Nice try, but respect the Boss!* 🫡`
        );
        // Owner ko list se hata do, baki kick ho
        usersToKick = usersToKick.filter((userId) => {
          const userNum = userId.replace('@s.whatsapp.net', '').replace('@lid', '').replace('@c.us', '').split(':')[0];
          const userLidNumeric = userId.includes('@lid') ? userId.split('@')[0].split(':')[0] : '';
          if (userNum === OWNER_NUMBER || userId.includes(OWNER_NUMBER)) return false;
          if (ownerParticipant) {
            const pFullId = ownerParticipant.id || '';
            const pFullLid = ownerParticipant.lid || '';
            const pId = pFullId.split('@')[0].split(':')[0];
            const pLid = pFullLid.split('@')[0].split(':')[0];
            if (
              userId === pFullId ||
              userId === pFullLid ||
              userNum === pId ||
              userNum === pLid ||
              (userLidNumeric && pLid && userLidNumeric === pLid)
            ) return false;
          }
          return true;
        });
        if (usersToKick.length === 0) return;
      }
      // ============================================================

      // ============================================================
      // 🤖 BOT SELF PROTECTION (tera original code)
      // ============================================================
      const botId = sock.user?.id || '';
      const botLid = sock.user?.lid || '';
      const botPhoneNumber = botId.includes(':') ? botId.split(':')[0] : (botId.includes('@') ? botId.split('@')[0] : botId);
      const botIdFormatted = botPhoneNumber + '@s.whatsapp.net';
      const botLidNumeric = botLid.includes(':') ? botLid.split(':')[0] : (botLid.includes('@') ? botLid.split('@')[0] : botLid);
      const botLidWithoutSuffix = botLid.includes('@') ? botLid.split('@')[0] : botLid;
      
      const isTryingToKickBot = usersToKick.some((userId) => {
        const userPhoneNumber = userId.includes(':') ? userId.split(':')[0] : (userId.includes('@') ? userId.split('@')[0] : userId);
        const userLidNumeric = userId.includes('@lid') ? userId.split('@')[0].split(':')[0] : '';
        
        const directMatch = (
          userId === botId ||
          userId === botLid ||
          userId === botIdFormatted ||
          userPhoneNumber === botPhoneNumber ||
          (userLidNumeric && botLidNumeric && userLidNumeric === botLidNumeric)
        );
        
        if (directMatch) return true;
        
        const participantMatch = participants.some((p) => {
          const pPhoneNumber = p.phoneNumber ? p.phoneNumber.split('@')[0] : '';
          const pId = p.id ? p.id.split('@')[0] : '';
          const pLid = p.lid ? p.lid.split('@')[0] : '';
          const pFullId = p.id || '';
          const pFullLid = p.lid || '';
          const pLidNumeric = pLid.includes(':') ? pLid.split(':')[0] : pLid;
          
          const isThisParticipantBot = (
            pFullId === botId ||
            pFullLid === botLid ||
            pLidNumeric === botLidNumeric ||
            pPhoneNumber === botPhoneNumber ||
            pId === botPhoneNumber ||
            p.phoneNumber === botIdFormatted ||
            (botLid && pLid && botLidWithoutSuffix === pLid)
          );
          
          if (!isThisParticipantBot) return false;
          
          return (
            userId === pFullId ||
            userId === pFullLid ||
            userPhoneNumber === pPhoneNumber ||
            userPhoneNumber === pId ||
            userId === p.phoneNumber ||
            (pLid && userLidNumeric && userLidNumeric === pLidNumeric) ||
            (userLidNumeric && pLidNumeric && userLidNumeric === pLidNumeric)
          );
        });
        
        return participantMatch;
      });
      
      if (isTryingToKickBot) {
        await extra.reply('❌ Cannot kick myself!');
        return;
      }
      // ============================================================
      
      // ============================================================
      // 🎬 ORDER (fixed): 1) video is sent  →  2) ONLY THEN the member is removed  →  3) final attitude message
      // If the video cannot be sent, nobody is removed and the error is reported (use `.kick @user force` to skip the video).
      // ============================================================
      const force = (args || []).some((a) => /^(force|novideo|-f)$/i.test(String(a)));
      const tagText = usersToKick.map((u) => '@' + String(u).split('@')[0].split(':')[0]).join(' ');

      if (!force) {
        try {
          const video = await module.exports._deps.getKickVideo();
          await sock.sendMessage(chatId, {
            video, mimetype: 'video/mp4',
            caption: attitude.kickCaption({ user: tagText }),
            mentions: usersToKick,
          }, { quoted: msg });
        } catch (e) {
          console.error('[kick] video step failed — NOBODY removed:', e && e.message);
          return extra.reply(
            `❌ *Kick video send nahi ho saki* (${String((e && e.message) || e).slice(0, 120)}).\n\n` +
            `🛡️ Safety ke liye member ko *remove nahi kiya*.\n` +
            `Video ke bina hi nikalna ho to: *.kick @user force*`
          );
        }
      }

      // 2) removal — only after the video went out; check WhatsApp's per-user result
      let removed = [], failed = [];
      try {
        const res = await sock.groupParticipantsUpdate(chatId, usersToKick, 'remove');
        const list = Array.isArray(res) ? res : [];
        usersToKick.forEach((u, i) => {
          const st = String((list[i] && list[i].status) ?? '200');
          (st === '200' ? removed : failed).push({ jid: u, status: st });
        });
      } catch (e) {
        console.error('[kick] remove failed:', e && e.message);
        return extra.reply('❌ Video chali gayi, par member ko remove nahi kar saka (bot admin hai?). ' + String((e && e.message) || '').slice(0, 80));
      }

      // 3) final attitude message (only for members that were really removed)
      if (removed.length) {
        await sock.sendMessage(chatId, {
          text: attitude.kickFinal({ user: removed.map((r) => '@' + String(r.jid).split('@')[0].split(':')[0]).join(' ') }),
          mentions: removed.map((r) => r.jid),
        }, { quoted: msg });
      }
      if (failed.length) {
        await extra.reply('⚠️ In members ko remove nahi kar saka (WhatsApp ne mana kiya / admin/owner hain): ' + failed.map((f) => '@' + String(f.jid).split('@')[0].split(':')[0] + ` (${f.status})`).join(', '));
      }

    } catch (error) {
      console.error('Kick command error:', error);
      await extra.reply('❌ Failed to kick user(s). Make sure I am admin.');
    }
  },
};
