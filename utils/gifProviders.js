'use strict';
/**
 * utils/gifProviders.js — FALLBACK chain for the fun/FAN GIF commands.
 *
 * Each command keeps its existing, working primary provider(s) EXACTLY as before (nekos.best / waifu.pics / purrbot chain for
 * hug-slap-bite-kiss-punch, Giphy for miss-love-queen-goodmorning-goodnight). Only when that primary fails
 * (DNS, rate limit, 403, empty result) the providers below are tried, in order, until one returns a GIF URL.
 * Download → MP4 conversion → send (with the @mention tag) stay in the commands, untouched.
 *
 * Giphy needs a key: env GIPHY_API_KEY / GIPHY_API_KEYS (comma separated) or config.giphyApiKey(s). No key is stored here.
 */
const axios = require('axios');
const UA = 'MrMuneebAliBot/1.0 (+https://github.com/mr-muneeb-ali-bot)';
const T = 10_000;

const nekos = (a) => async () => { const r = await axios.get(`https://nekos.best/api/v2/${a}`, { headers: { 'User-Agent': UA }, timeout: T }); return r.data?.results?.[0]?.url; };
const waifu = (a) => async () => { const r = await axios.get(`https://api.waifu.pics/sfw/${a}`, { headers: { 'User-Agent': UA }, timeout: T }); return r.data?.url; };
const purr  = (a) => async () => { const r = await axios.get(`https://purrbot.site/api/img/sfw/${a}/gif`, { headers: { 'User-Agent': UA }, timeout: T }); return r.data?.link; };
const otaku = (a) => async () => { const r = await axios.get('https://api.otakugifs.xyz/gif', { params: { reaction: a }, headers: { 'User-Agent': UA }, timeout: T }); return r.data?.url; };

function giphyKeys() {
  let cfg = {}; try { cfg = require('../config'); } catch (_) {}
  const list = [process.env.GIPHY_API_KEYS, process.env.GIPHY_API_KEY, ...[].concat(cfg.giphyApiKeys || [], cfg.giphyApiKey || [])].filter(Boolean).join(',').split(',').map(s => s.trim()).filter(Boolean);
  return [...new Set(list)];
}
const giphy = (queries) => async () => {
  const keys = giphyKeys(); if (!keys.length) throw new Error('no Giphy key configured');
  let last;
  for (const key of keys) for (const q of queries) {
    try {
      const r = await axios.get('https://api.giphy.com/v1/gifs/search', { params: { api_key: key, q, limit: 25, offset: Math.floor(Math.random() * 40), rating: 'pg-13', lang: 'en' }, headers: { 'User-Agent': UA }, timeout: T });
      const gifs = (Array.isArray(r.data?.data) ? r.data.data : []).map(i => i?.images?.original?.url || i?.images?.downsized_large?.url).filter(u => typeof u === 'string' && /\.gif(?:\?|$)/i.test(u));
      if (gifs.length) return gifs[Math.floor(Math.random() * gifs.length)];
    } catch (e) { last = e; if (e.response && (e.response.status === 403 || e.response.status === 429)) break; }   // this key is dead / limited → next key
  }
  throw last || new Error('Giphy: no result');
};

// Providers added AFTER the command's own primary one(s)
const AFTER = {
  hug:         [['otakugifs', otaku('hug')],   ['giphy', giphy(['anime hug', 'hug cute'])]],
  slap:        [['otakugifs', otaku('slap')],  ['giphy', giphy(['anime slap'])]],
  bite:        [['otakugifs', otaku('bite')],  ['giphy', giphy(['anime bite'])]],
  kiss:        [['purrbot', purr('kiss')],     ['giphy', giphy(['anime kiss'])]],
  punch:       [['otakugifs', otaku('punch')], ['giphy', giphy(['anime punch', 'punch reaction'])]],
  love:        [['otakugifs', otaku('love')],  ['nekos.best', nekos('cuddle')], ['waifu.pics', waifu('cuddle')]],
  miss:        [['nekos.best', nekos('cry')],  ['waifu.pics', waifu('cry')],   ['otakugifs', otaku('sad')]],
  queen:       [['otakugifs', otaku('cool')],  ['nekos.best', nekos('smug')]],
  goodmorning: [['nekos.best', nekos('wave')], ['otakugifs', otaku('wave')]],
  goodnight:   [['nekos.best', nekos('sleep')], ['otakugifs', otaku('sleep')]],
};

/** @returns {Promise<string>} a GIF url; throws `primaryErr` (so the command's own error text stays) when every fallback fails too */
async function fallback(action, primaryErr) {
  const chain = AFTER[action] || [];
  for (const [name, run] of chain) {
    try {
      const url = await run();
      if (url && typeof url === 'string') { console.log(`[${action}] fallback source used: ${name}`); return url; }
    } catch (e) { console.log(`[${action}] fallback ${name} failed: ${e && e.message}`); }
  }
  throw primaryErr || new Error(`No ${action} GIF available`);
}
module.exports = { fallback, AFTER, giphyKeys };
