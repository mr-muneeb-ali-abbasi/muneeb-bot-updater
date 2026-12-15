/**
 * Delete Command
 * Delete a replied message  —  normal message AUR Group Status post dono.
 *
 *   .delete          reply karke → message delete (group status ho to khud pehchan leta hai)
 *   .delete status   reply karke → group-status ke tareeqe se zabardasti delete (agar auto-pehchan na ho paye)
 *   Short forms: .del   .del status   .del gs
 *
 * NOTE: `botAdminNeeded: true` — bot group mein ADMIN na ho to handler.js command ko execute() tak
 * pahunchne hi nahi deta. Delete sirf tab hota hai jab bot admin ho (WhatsApp ki apni requirement).
 *
 * GROUP STATUS ka asli masla (research ke baad):
 *   Group status (groupStatusMessageV2) par admin ka delete tabhi lagta hai jab revoke stanza mein
 *   <meta is_group_status="true"/> node ho. Baileys ka normal `sock.sendMessage({ delete })` wo node
 *   nahi lagata — isliye normal message delete hota tha, status nahi. Ab group-status par hum
 *   utils/groupStatusRevoke.js se wo node ke saath admin-revoke bhejte hain (plus normal delete bhi).
 *   Bot ko group status khud nahi dikhta (Baileys use drop karta hai) — post tabhi milta hai jab uspar
 *   reply karo; reply ke contextInfo se post ka key aa jata hai.
 *   Har attempt console mein [DELETE] / [GS-REVOKE] lines ke saath log hota hai.
 *
 * LID-group fix: kai groups ab LID-based hain — reply ke contextInfo mein sirf ek JID-form aata hai, jo
 * exactly wahi form nahi hota jis par WhatsApp server revoke accept karta hai. Isliye group roster se
 * bhejne wale ke baaki forms (LID <-> phone) bhi nikal kar saath mein try karte hain.
 */

const { classify, deleteGroupMessage } = require('../../utils/groupStatusRevoke');

const FORCE = new Set(['status', 'gs', 'groupstatus', 's']);

module.exports = {
  name: 'delete',
  aliases: ['del'],
  description: 'Delete a replied message (works on Group Status posts too)',
  usage: '.delete (reply to a message) | .delete status (reply to a group status)',
  category: 'admin',
  groupOnly: true,
  adminOnly: true,
  botAdminNeeded: true,

  async execute(sock, msg, args, extra) {
    try {
      // reply kisi bhi message type ke saath ho sakta hai (text, image, sticker...) — contextInfo dhoondo
      const m = msg.message || {};
      const holder = m.extendedTextMessage || Object.values(m).find((v) => v && typeof v === 'object' && v.contextInfo);
      const ctx = holder?.contextInfo;

      if (!ctx?.stanzaId) {
        return extra.reply('🗑️ Reply to the message you want to delete.\n_Group status delete karne ke liye bhi uspar reply karke *.delete* likho._');
      }

      let forms = [...new Set([ctx.participant, ctx.participantPn, ctx.participantAlt].filter(Boolean))];

      // LID-group fix: bhejne wale ke baaki JID forms (LID <-> phone) group roster se nikaal lo, taaki sahi form ka revoke zaroor jaye
      try {
        const md  = await sock.groupMetadata(extra.from);
        const dig = (j) => String(j || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '');
        const have = new Set(forms.map(dig).filter(Boolean));
        for (const p of md?.participants || []) {
          const pf = [p.id, p.lid, p.phoneNumber, p.jid].filter(Boolean);
          if (pf.some((x) => have.has(dig(x)))) for (const x of pf) if (!forms.includes(x)) forms.push(x);
        }
        forms = forms.slice(0, 4);
      } catch (_) {}

      const force = FORCE.has(String(args?.[0] || '').toLowerCase());
      const kind  = classify(ctx.quotedMessage);

      console.log(`[DELETE] target=${ctx.stanzaId} kind=${kind || 'normal'}${force ? ' (forced status)' : ''} ` +
        `participants=[${forms.map((f) => String(f).split('@')[0]).join(', ')}] ` +
        `quotedKeys=[${Object.keys(ctx.quotedMessage || {}).join(', ')}]`);

      const res = await deleteGroupMessage(sock, extra.from, ctx.stanzaId, forms, { kind, forceStatus: force });
      for (const s of res.steps) console.log(`[DELETE]   ${s}`);

      if (!res.ok) {
        console.error('Delete command error (all attempts failed):', res.lastErr?.message || res.lastErr);
        return extra.reply(`❌ Failed to delete message${res.lastErr ? ': ' + res.lastErr.message : ''}.\n\n_Check karo ke bot is group mein ADMIN hai._`);
      }
    } catch (error) {
      console.error('Delete command error:', error);
      await extra.reply('❌ Failed to delete message.');
    }
  },
};
