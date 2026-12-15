'use strict';
/**
 * utils/welcomeCard.js — shared "welcome card" (DP + stylish/custom caption) sender.
 *
 * Used by BOTH:
 *   - handler.js's auto-welcome (jab koi naya member group join kare, gs.welcome ON ho to)
 *   - Commands/admin/welcome.js ka manual trigger (.welcome @user / reply karke .welcome)
 *
 * Taaki dono jagah EXACT wahi design/behaviour ho — alag-alag copy na ho jaye jo waqt ke
 * saath ek doosre se alag ho jaye.
 *
 * Caption:
 *   - Agar group ne `.welcome set <message>` se custom message set kiya hai → wahi caption (DP/card ke saath).
 *   - Nahi to ek premium "stylish" default caption (jisme member ka naam, group ka naam, member count, time sab hota hai).
 *
 * DP/card: `sock.profilePictureUrl()` se naye member ki profile-picture li jati hai, phir ek welcome-card
 * image-generator API se banaa kar bheja jata hai. Agar image API fail ho jaye (timeout/down), text fallback
 * (same caption, bina image ke) bhejta hai — command kabhi "fail" nahi hoti, sirf DP wali picture chhoot jaati hai.
 */
const axios = require('axios');
const database = require('../database');

function defaultCaption(name, groupMetadata) {
  const config  = require('../config');
  const gName   = groupMetadata.subject || 'the group';
  const gDesc   = groupMetadata.desc || 'No description';
  const time    = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  const count   = groupMetadata.participants?.length || '?';
  return `╭╼━≪•𝙽𝙴𝚆 𝙼𝙴𝙼𝙱𝙴𝚁•≫━╾╮\n┃𝚆𝙴𝙻𝙲𝙾𝙼𝙴: @${name} 👋\n┃Member count: #${count}\n┃𝚃𝙸𝙼𝙴: ${time}⏰\n╰━━━━━━━━━━━━━━━╯\n\n*@${name}* Welcome to *${gName}*! 🎉\n*Group 𝙳𝙴𝚂𝙲𝚁𝙸𝙿𝚃𝙸𝙾𝙽*\n${gDesc}\n\n> *ᴘᴏᴡᴇʀᴇᴅ ʙʏ ${config.botName}*`;
}

function customCaption(tpl, name, groupMetadata) {
  return String(tpl)
    .replace(/@user/g, `@${name}`)
    .replace(/@group/g, groupMetadata.subject || 'the group');
}

function captionFor(gs, name, groupMetadata) {
  return gs.welcomeMessage ? customCaption(gs.welcomeMessage, name, groupMetadata) : defaultCaption(name, groupMetadata);
}

/**
 * @param {object} sock
 * @param {string} groupJid
 * @param {string} pJid        the member being welcomed
 * @param {object} groupMetadata
 * @param {object} [opts]      { name } — display name to show (defaults to the phone-number part of pJid)
 * @returns {Promise<boolean>} true if something was sent (image or text fallback)
 */
async function sendWelcomeCard(sock, groupJid, pJid, groupMetadata, opts = {}) {
  const pNum = String(pJid).split('@')[0];
  const name = opts.name || pNum;
  const gs   = database.getGroupSettings(groupJid);
  const caption = captionFor(gs, name, groupMetadata);

  let picUrl = 'https://img.pyrocdn.com/dbKUgahg.png';
  try { picUrl = await sock.profilePictureUrl(pJid, 'image'); } catch (_) {}
  const apiUrl = `https://api.some-random-api.com/welcome/img/7/gaming4?type=join&textcolor=white&username=${encodeURIComponent(name)}&guildName=${encodeURIComponent(groupMetadata.subject || 'the group')}&memberCount=${encodeURIComponent(groupMetadata.participants?.length || '?')}&avatar=${encodeURIComponent(picUrl)}`;

  try {
    const imgRes = await axios.get(apiUrl, { responseType: 'arraybuffer', timeout: 4000 });
    await sock.sendMessage(groupJid, { image: Buffer.from(imgRes.data), caption, mentions: [pJid] });
    return true;
  } catch (_) {
    try { await sock.sendMessage(groupJid, { text: caption, mentions: [pJid] }); return true; } catch (_) { return false; }
  }
}

module.exports = { sendWelcomeCard, defaultCaption, customCaption, captionFor };
