/*
 * insta.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://instavideodl.com
 */

'use strict';

const BASE = 'https://instavideodl.com';
const API = `${BASE}/api`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT = 20000;

/**
 * Fetch JSON from the API with browser-like headers.
 * @param {string} path
 * @returns {Promise<any>}
 */
async function request(path) {
  const res = await fetch(BASE + path, {
    headers: {
      'user-agent': UA,
      accept: 'application/json, text/plain, */*',
      referer: `${BASE}/`,
      origin: BASE,
    },
    signal: AbortSignal.timeout(TIMEOUT),
  });

  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Respon bukan JSON (HTTP ${res.status}): ${text.slice(0, 120)}`);
  }

  if (!res.ok || data.error) {
    throw new Error(data.message || data.error || `HTTP ${res.status}`);
  }
  return data;
}

/**
 * Turn a relative /api/proxy link into a full URL.
 * @param {string} url
 * @returns {string}
 */
function absolute(url) {
  return /^https?:\/\//i.test(url) ? url : BASE + url;
}

/**
 * Normalize the fallback map into a small list.
 * @param {Record<string, string>|undefined} fallback
 * @returns {{ source: string, proxy: string }[]}
 */
function normalizeFallback(fallback) {
  if (!fallback || typeof fallback !== 'object') return [];
  return Object.entries(fallback).map(([source, proxy]) => ({
    source,
    proxy: absolute(String(proxy)),
  }));
}

/**
 * Clean one media item.
 * @param {any} item
 */
function normalizeItem(item) {
  return {
    kind: item.kind || null,
    width: item.width ?? null,
    height: item.height ?? null,
    duration: item.duration ?? null,
    audioAvailable: item.audioAvailable ?? null,
    filename: item.filename || null,
    previewUrl: item.previewUrl || null,
    downloadUrl: item.downloadUrl || null,
    coverUrl: item.coverUrl || null,
  };
}

/**
 * Download info for a post, reel, TV video or carousel.
 * @param {string} url Instagram URL
 */
async function download(url) {
  const data = await request(`/api/resolve?url=${encodeURIComponent(String(url).trim())}`);
  return {
    type: data.type || null,
    shortcode: data.shortcode || null,
    author: data.author || null,
    caption: data.caption || null,
    notice: data.notice || null,
    items: Array.isArray(data.items) ? data.items.map(normalizeItem) : [],
    fallback: normalizeFallback(data.fallback),
  };
}

/**
 * Stories, highlights and recent posts of a profile.
 * @param {string} username Instagram username, with or without "@"
 */
async function stories(username) {
  const name = String(username).trim().replace(/^@/, '');
  if (!name) throw new Error('Username kosong');
  const data = await request(`/api/stories?username=${encodeURIComponent(name)}`);
  return {
    author: data.author || null,
    stories: data.stories || [],
    highlights: data.highlights || [],
    recent: data.recent || [],
    fallback: normalizeFallback(data.fallback),
  };
}

/**
 * Pick the right endpoint from the input.
 * @param {string} input URL, username or @username
 */
async function scrape(input) {
  const value = String(input || '').trim();
  if (!value) throw new Error('Input kosong');

  const isPost = /\/(p|reel|reels|tv|share)\//i.test(value);
  const isLink = /^https?:\/\//i.test(value) || /instagram\.com/i.test(value);

  if (isPost) return download(value);
  if (isLink || /^@?[\w.]{1,30}$/.test(value)) {
    return stories(value.replace(/^.*instagram\.com\//i, '').replace(/[/?#].*$/, ''));
  }
  return download(value);
}

module.exports = { scrape, download, stories };

if (require.main === module) {
  const input = process.argv.slice(2).join(' ').trim();

  if (!input) {
    console.log(JSON.stringify({
      status: false,
      creator: 'Hady',
      message: 'Cara pakai: node insta.js <url instagram | username>',
    }, null, 2));
    process.exit(1);
  }

  scrape(input)
    .then((result) => {
      console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
    })
    .catch((err) => {
      console.log(JSON.stringify({ status: false, creator: 'Hady', message: err.message }, null, 2));
      process.exit(1);
    });
}
