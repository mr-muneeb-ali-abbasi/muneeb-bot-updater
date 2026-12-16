'use strict';
/**
 * utils/attitudeMessages.js — stylish "attitude" messages for kick / anti-userbot / admin-guard / link-shield.
 * Every list has several original variants; the same one is never picked twice in a row.
 * Placeholders:  {user}  → @number (use together with `mentions`)   {bot} → bot name   {reason} → free text   {admins} → pre-built "@num @num ..." string
 * Roasting is aimed at the removed member / the unwanted bot / the destructive action — never at bystanders.
 */
const botName = () => { try { return require('../config').botName || 'Mr.Muneeb Ali Bot'; } catch (_) { return 'Mr.Muneeb Ali Bot'; } };
const fill = (t, v = {}) => String(t).replace(/\{(\w+)\}/g, (_, k) => (k === 'bot' ? botName() : (v[k] != null ? v[k] : '')));

function picker(list) {
  let last = -1;
  return (vars) => {
    let i = Math.floor(Math.random() * list.length);
    if (list.length > 1 && i === last) i = (i + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length;
    last = i;
    return fill(list[i], vars);
  };
}

// ── .kick ─────────────────────────────────────────────────────────────────────────────────────────
const KICK_CAPTION = [
  '🎬😈 *{bot}* ka faisla aa raha hai…\n⏳ {user} ka hisaab abhi hota hai!',
  '🎥🔥 Rules todne ki saza ka trailer dekho!\n⏳ {user}, tera number aa gaya…',
  '🎞️⚡ Action loading…\n🚨 Target: {user}\n⏳ Bas video khatam, phir exit!',
  '📽️💀 Court lag gayi hai!\n⚖️ Mulzim: {user}\n⏳ Faisla video ke baad…',
];
const KICK_FINAL = [
  '😈🔥 OYE! GROUP KE RULES TODNE KA RESULT DEKH!\n\n👑 {bot} ne apna kaam kar diya!\n\n🚫 {user} — GROUP SE OUT!\n\n⚡ Yahan rules chalte hain, teri manmaani nahi!',
  '💥🚪 EXIT DOOR OPEN HUA!\n\n{user}, tere naam ka ticket kat gaya! 🎟️\n\n👑 Judge: {bot}\n⚖️ Faisla: Group se BAHAR!\n\n🔥 Agli baar soch kar entry maarna!',
  '☠️🔥 GAME OVER, {user}!\n\nTune socha tha yahan teri chalegi? 😏\n\n🛡️ {bot} active hai, aur system humara hai.\n🚫 Status: REMOVED!',
  '🚨⚡ ALERT CLEARED!\n\n{user} ko group se uda diya gaya 🌪️\n\n👑 Boss ka bot kabhi sota nahi, yaad rakhna!\n🔥 Rules todo ge to bahar jaoge!',
  '😎🧹 SAFAI ABHIYAAN COMPLETE!\n\nKachra uth gaya: {user} 🗑️\n\n👑 {bot} ki taraf se alvida (bina chai ke)!\n⚡ Discipline pehle, drama baad mein!',
  '🔥💀 {user} — TERA SAFAR YAHIN KHATAM!\n\nGroup ka rule simple hai: izzat do, izzat lo. Tune rule tode, hum ne tujhe! 😈\n\n👑 Action by {bot}\n🚫 Result: OUT!',
  '⚔️😤 FAISLA SUNA DIYA GAYA!\n\n{user} ko bahar ka rasta dikha diya 🚪\n\n👑 {bot} = No Mercy Mode ON\n⚡ Yahan manmaani ki jagah nahi!',
  '🎯💣 BOOM! TARGET ELIMINATED!\n\n{user} ab group ke bahar hai 🚫\n\n🛡️ {bot} ne sab kuch control mein rakha hai.\n🔥 Jisne rules tode, wo yahan nahi tikega!',
];

// ── anti-userbot (aimed at the unwanted BOT and its behaviour) ───────────────────────────────────────────────────────────
const UB_CAPTION = [
  '🚨🤖 *Unauthorized bot detected!*\n👤 {user}\n⏳ Alert chal raha hai, phir seedha bahar…',
  '🛰️💀 Doosre bot ki ghuspaith pakdi gayi!\n👤 {user}\n⏳ Video ke baad exit!',
  '🔍🔥 Scanner ne script pakad li!\n👤 {user}\n⏳ Removal incoming…',
];
const UB_FINAL = [
  '💀🔥 KYA SAMAJH RAHA THA?\n\nYahan apni manmaani karega? 😏\n\n👑 Tere saamne {bot} active hai!\n\n🚫 Unauthorized bot detected and removed: {user}\n📋 Wajah: {reason}\n\n⚡ Yahan system humara chalta hai, dhokebaazi nahi!',
  '🤖🚫 BOT PAKDA GAYA!\n\n{user}, tu insaan nahi, sirf ek script hai — aur script ka yahan koi kaam nahi! 😎\n\n📋 Wajah: {reason}\n🛡️ {bot} ne bahar kar diya!\n\n🔥 Doosre bot ki chaal yahan nahi chalti!',
  '⚡💣 INTRUDER ALERT KHATAM!\n\nGhusne ki himmat ki thi? {user} ko bahar fenk diya gaya 🚪\n\n📋 Wajah: {reason}\n👑 Security by {bot}\n\n🔥 Yahan sirf humara system chalega!',
  '☠️🛡️ UNAUTHORIZED BOT = DELETED!\n\n{user} ka kaam yahin tamam 🧨\n\n📋 Wajah: {reason}\n👑 {bot} ki nazar se koi bot nahi bachta!\n\n⚡ Dhokebaazi ka zamana gaya!',
  '🚨😈 SYSTEM ALERT — BOT OUT!\n\n{user} ne socha tha kisi ko pata nahi chalega? 🙄\n\n📋 Wajah: {reason}\n👑 {bot} 24x7 jaag raha hai!\n\n🔥 Automation yahan nahi chalegi!',
  '🧹🤖 KACHRA SAAF — BOT EDITION!\n\n{user} ko group se uda diya gaya 🌪️\n\n📋 Wajah: {reason}\n🛡️ Protection: {bot}\n\n⚡ Is group ka admin insaan hai, script nahi!',
];

// ── admin guard (aimed at the destructive ACTION; only sent after a real demotion) ───────────────────────────────────────────────────
const GUARD_WARN = [
  '🚨⚠️ ADMIN SECURITY ALERT!\n\nKya laga tha group khatam kar dega? 😏\n\n👑 {bot} yahan active hai!\n\n🔥 {user} ki suspicious destructive activity detect ho gayi ({count} members {sec}s mein).\n\n🚫 {user} ki admin privileges security ke liye revoke kar di gayi hain.\n\n⚡ Group ki security ke saath khelna band kar!',
  '🛡️💥 SECURITY SYSTEM TRIGGERED!\n\n{user} ne {count} members ko {sec} second mein nikalne ki koshish ki 😤\n\n🚫 Admin power wapas le li gayi.\n👑 Guard: {bot}\n\n⚡ Group ko barbaad karne ka plan fail!',
  '🚨🔥 MASS-REMOVAL ROK DI GAYI!\n\n{user}, naye admin ban ke sab kuch uda dene ka irada tha? 🙄\n\n🚫 Tera admin pad revoke ho gaya.\n🛡️ {bot} ne pehle hi pakad liya ({count} removals / {sec}s)!\n\n⚡ Yahan security sab se upar hai!',
  '⚠️😈 DESTRUCTION ATTEMPT BLOCKED!\n\nAdmin banne ke baad pehla kaam tabahi? {user}, yeh nahi chalega!\n\n🚫 Admin privileges: REVOKED\n📊 Trigger: {count} removals in {sec}s\n👑 {bot} yahan hai!\n\n🔥 Group safe hai.',
];

// ── auto link-shield (`.antilink` OFF hone par bhi group-invite link par — delete + group close) ───────────────────────
// {user} = jisne link bheja, {admins} = pehle se ready "@num @num ..." string (ya "_koi admin nahi mila_")
const LINK_SHIELD_FINAL = [
  '🚨🔗 *GROUP LINK ALERT* 🚨\n\n{user} ne yahan chupke se apni group ki link chipka di thi 😏\n\n🔒 Link *DELETE* ✅\n🚪 Group turant *CLOSE* — ab sirf admins bol sakte hain!\n\n💭 _Soch raha tha: "Admin shayad offline hoga, chal apni baji ki link yahan thok deta hoon…"_\n\n😎 Bhai isko kya pata tha — *{bot}* 24x7 active hai, aur hum teri baji ki link pehle hi utha chuke 🥷🔥\n\n{admins}\n📌 Ab faisla tum logon ka — isko group mein rakhna hai ya seedha nikalna hai? ⚖️\n\n> _Powered by {bot} 🛡️_',
  '⚡🔗 *UNAUTHORIZED LINK DROP!* ⚡\n\n{user} socha tha chupchap apni group promote kar lega 😏\n\n🗑️ Message *delete*, group *close* — sirf admins ab type kar sakte hain 🔒\n\n💭 _Plan tha: "Admin offline, maidan khaali, apni baji ki link ghusa do…"_\n\n😈 Lekin yahan *{bot}* soti nahi — teri baji ki link already uthayi ja chuki 🔥🥷\n\n{admins}\n📌 Decision admins ka — band karein ya bahar karein? ⚖️\n\n> _Powered by {bot} 🛡️_',
  '🛑🔗 *LINK SPAM CAUGHT RED-HANDED!* 🛑\n\n{user} apni group ki link yahan chipka raha tha, bina poochhe 😤\n\n✅ Link gayab, 🔒 group ab *CLOSED* (sirf admins ke liye)\n\n💭 _Dil mein tha: "Admin offline hoga, chal apni baji ki link pesh kar deta hoon…"_\n\n😎 Par {bot} ko kaun chakma de — teri baji ki link to pehle hi gayab kar di 🔥\n\n{admins}\n📌 Ab tum logon ki baari — rakhna hai ya nikalna hai? ⚖️\n\n> _Powered by {bot} 🛡️_',
];

module.exports = {
  kickCaption: picker(KICK_CAPTION), kickFinal: picker(KICK_FINAL),
  ubCaption: picker(UB_CAPTION), ubFinal: picker(UB_FINAL),
  guardWarn: picker(GUARD_WARN),
  linkShieldFinal: picker(LINK_SHIELD_FINAL),
  _lists: { KICK_CAPTION, KICK_FINAL, UB_CAPTION, UB_FINAL, GUARD_WARN, LINK_SHIELD_FINAL },
};
