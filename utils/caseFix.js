'use strict';

/**
 * utils/caseFix.js — galat-case folders ko sahi naam par laata hai
 * ───────────────────────────────────────────────────────────────────────────────
 * Linux par `Commands/` aur `commands/` alag folders hain. Bot ka code `./commands/...` aur `./Panel/...`
 * maangta hai. Agar kisi server par purane zip/backup se `Commands/` ya `panel/` ban gaya ho to:
 *   • sirf wahi folder (galat case) hoga  → us ka naam sahi kar deta hai
 *   • dono maujood honge                  → galat-case wale ki bachi hui files sahi folder mein merge karta hai
 *                                           (jo file nayi ho wahi jeetti hai — modified-time se), phir galat folder hata deta hai
 *
 * Panel/Public/panel.html (admin panel /manage) bhi sahi jagah par laata hai: agar `Panel/public` (chhota p) aur
 * `Panel/Public` dono ho gaye hon (server.js `Public` ko pehle dekhta hai) to unhe merge karta hai, aur panel.html kisi
 * purani jagah par pada ho to `Panel/Public/` mein copy kar deta hai.
 *
 * Duplicate COMMAND FILES (sirf capital/small letter ka fark, jaise antiUserbot.js vs antiuserbot.js) — Linux par
 * `.update` purani file kabhi delete nahi karta, sirf naya copy karta hai, isliye server par donon reh jati thi aur
 * command loader dono load karta tha (confusion / inconsistent behaviour, server-se-server alag). removeStaleDuplicates()
 * ye khud-ba-khud saaf karta hai — har command-folder mein case-duplicate dhoondta hai, sirf asli command (jisme
 * `name:` aur `execute` ho) rakhta hai, baaki hata deta hai.
 *
 * Use: require('./caseFix').fixCase(botFolder)  →  ['Commands → commands (renamed)', ...]
 * Kabhi throw nahi karta.
 */

const fs   = require('fs');
const path = require('path');

// Sirf wahi folders jinka sahi naam code mein fixed hai (require('./commands/..'), require('./Panel/..'), ...)
const CANONICAL = ['commands', 'Panel', 'utils'];

function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } }

function moveFile(src, dest) {
  try { fs.renameSync(src, dest); }
  catch (_) { fs.copyFileSync(src, dest); fs.unlinkSync(src); }       // alag disk (EXDEV) par rename nahi chalta
}

// src ki files dest mein daalo.
//   • dest mein file nahi hai          → src ki file aa jati hai
//   • dono mein hai, src ki file NAYI  → src jeetti hai  (taaza .update ki files; pehle ye files chup-chaap phek di jati thi
//                                         aur update ke baad bhi purana code chalta rehta tha — "Commands/" vs "commands/" bug)
//   • dono mein hai, dest ki file nayi / barabar → dest jeetti hai (purane zip/backup se bana galat-case folder naye ko kharab na kare)
// "Nayi" = modified-time (copyFileSync / upload se aayi file ka waqt abhi ka hota hai; purane zip wali file ka purana).
const NEWER_BY_MS = 1000;
function isNewer(srcFile, destFile) {
  try { return fs.statSync(srcFile).mtimeMs > fs.statSync(destFile).mtimeMs + NEWER_BY_MS; } catch (_) { return false; }
}
function mergeDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name), d = path.join(dest, name);
    const lst = fs.lstatSync(s);
    if (lst.isDirectory()) {
      if (fs.existsSync(d) && isDir(d)) mergeDir(s, d);
      else if (!fs.existsSync(d)) { try { fs.renameSync(s, d); } catch (_) { mergeDir(s, d); } }
    } else if (!fs.existsSync(d) || isNewer(s, d)) {
      moveFile(s, d);
    }
  }
  fs.rmSync(src, { recursive: true, force: true });
}

// ── Admin panel: Panel/Public/panel.html ("panel.html not found" ka ilaaj) ─────────────────────────────────────────────────────────────
// panel/server.js pehle `Public` dekhta hai, na ho tabhi `public`. Update ke baad agar `Public` ban gaya (zip se)
// par panel.html purane `public` mein reh gaya, to /manage "panel.html not found" deta hai.
function healPanelHtml(root, done) {
  try {
    const panelDir = path.join(root, 'Panel');
    if (!isDir(panelDir)) return;
    const pubUp = path.join(panelDir, 'Public'), pubLo = path.join(panelDir, 'public');
    const names = fs.readdirSync(panelDir);
    // dono ho gaye (Linux) → chhote `public` ko bade `Public` mein merge karo (Public ki files jeetti hain)
    if (names.includes('Public') && names.includes('public') && isDir(pubUp) && isDir(pubLo)) {
      mergeDir(pubLo, pubUp);
      done.push('Panel/public → Panel/Public (merged)');
    }
    const target = path.join(pubUp, 'panel.html');
    if (fs.existsSync(target)) return;
    // abhi bhi nahi mila → jaani-pehchani purani jagahon mein dhundo
    const candidates = [
      path.join(panelDir, 'public', 'panel.html'), path.join(panelDir, 'panel.html'),
      path.join(root, 'Public', 'panel.html'), path.join(root, 'public', 'panel.html'), path.join(root, 'panel.html'),
    ];
    const found = candidates.find(f => { try { return fs.statSync(f).isFile(); } catch (_) { return false; } });
    if (found) {
      fs.mkdirSync(pubUp, { recursive: true });
      fs.copyFileSync(found, target);
      done.push(`panel.html ${path.relative(root, found)} → Panel/Public/panel.html (copied)`);
    } else {
      console.warn('[caseFix] ⚠️ panel.html kahin nahi mila — update repo mein Panel/Public/panel.html hona chahiye.');
    }
  } catch (e) { console.warn('[caseFix] panel.html:', e.message); }
}

// ── Duplicate command files (sirf capital/small letter ka fark) ───────────────────────────────────────────────────────────────────────
// Linux par `antiUserbot.js` aur `antiuserbot.js` DONO ek saath rehti hain (Windows/mac par ek hi hoti). `.update` sirf files copy karta hai,
// purani file kabhi delete nahi karta — isliye server par duplicate bach jata tha. Yahan: jo file asli command hai (name + execute) wahi rakhte hain,
// baaki (jo command nahi hai ya duplicate hai) hata dete hain. Agar dono asli command hon to chhote-akshar wali file rakhte hain (project ki convention).
// Jin file ke naam par koi doosri file nahi, use kabhi nahi chhuta.
const OBSOLETE = ['commands/admin/antiUserbot.js'];      // jaani-pehchani purani/ghalat file (utils/antiUserbot.js asli logic hai)
const looksLikeCommand = (f) => { try { const t = fs.readFileSync(f, 'utf8'); return /\bname\s*:\s*['"`]/.test(t) && /\bexecute\s*[:(]/.test(t); } catch (_) { return false; } };

function removeStaleDuplicates(root) {
  const removed = [];
  try {
    const cmdRoot = path.join(root, 'commands');
    if (!isDir(cmdRoot)) return removed;
    for (const cat of fs.readdirSync(cmdRoot)) {
      const dir = path.join(cmdRoot, cat);
      if (!isDir(dir)) continue;
      const groups = new Map();
      for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.js'))) {
        const k = f.toLowerCase();
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(f);
      }
      for (const files of groups.values()) {
        if (files.length < 2) continue;
        const cmds = files.filter(f => looksLikeCommand(path.join(dir, f)));
        let keep;
        if (cmds.length === 1) keep = cmds[0];
        else if (cmds.length > 1) keep = cmds.find(f => f === f.toLowerCase()) || cmds[0];
        else continue;                                           // koi bhi command nahi — kuch mat chhedo
        for (const f of files) {
          if (f === keep) continue;
          try { fs.unlinkSync(path.join(dir, f)); removed.push(`commands/${cat}/${f} (duplicate of ${keep})`); } catch (_) {}
        }
      }
    }
    for (const rel of OBSOLETE) {                                // case-insensitive FS par ye asli file ko na ud de — sirf tab hatao jab asli command alag naam se maujood ho
      const f = path.join(root, rel);
      const real = path.join(path.dirname(f), path.basename(f).toLowerCase());
      if (fs.existsSync(f) && real !== f && fs.existsSync(real) && fs.readdirSync(path.dirname(f)).includes(path.basename(f)) && !looksLikeCommand(f)) {
        try { fs.unlinkSync(f); removed.push(`${rel} (obsolete)`); } catch (_) {}
      }
    }
  } catch (e) { console.warn('[caseFix] duplicates:', e.message); }
  if (removed.length) console.log('[caseFix] duplicate files removed:', removed.join(' | '));
  return removed;
}

function fixCase(root) {
  const done = [];
  let entries;
  try { entries = fs.readdirSync(root); } catch (_) { return done; }

  for (const canon of CANONICAL) {
    try {
      const wrong = entries.filter(n => n.toLowerCase() === canon.toLowerCase() && n !== canon && isDir(path.join(root, n)));
      if (!wrong.length) continue;
      const canonPath = path.join(root, canon);
      // Case-insensitive FS (Windows/mac): `canon` aur `wrong` ek hi folder hote hain — sirf naam badlo
      const sameFolder = fs.existsSync(canonPath) && !entries.includes(canon);
      for (const w of wrong) {
        const wPath = path.join(root, w);
        if (sameFolder) {
          const tmp = path.join(root, `.casefix_${Date.now()}`);
          fs.renameSync(wPath, tmp); fs.renameSync(tmp, canonPath);
          done.push(`${w} → ${canon} (renamed)`);
        } else if (!fs.existsSync(canonPath)) {
          fs.renameSync(wPath, canonPath);
          done.push(`${w} → ${canon} (renamed)`);
        } else {
          mergeDir(wPath, canonPath);
          done.push(`${w} → ${canon} (merged)`);
        }
      }
    } catch (e) { console.warn(`[caseFix] ${canon}:`, e.message); }
  }
  healPanelHtml(root, done);
  for (const r of removeStaleDuplicates(root)) done.push('removed ' + r);
  if (done.length) console.log('[caseFix]', done.join(' | '));
  return done;
}

module.exports = { fixCase, removeStaleDuplicates };
