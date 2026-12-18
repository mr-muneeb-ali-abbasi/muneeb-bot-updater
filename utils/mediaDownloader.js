'use strict';
/**
 * utils/mediaDownloader.js — minimal helper required by Commands/media/video.js.
 * This file was missing from the repo, which silently broke `.video`/`.ytvideo`
 * (commandLoader swallows the require error with no visible crash — the command
 * simply never registered).
 */
const fs = require('fs');

function deleteTempFile(filePath) {
  if (!filePath) return;
  try { fs.unlinkSync(filePath); } catch (_) {}
}

module.exports = { deleteTempFile };
