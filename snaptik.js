/*
 * snaptik.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://snaptik.fi
 */

'use strict';

const BASE = 'https://snaptik.fi';
const PAGE = `${BASE}/id/download-tiktok-video`;
const API = `${BASE}/api/tiktok`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const RETRY = 3;
const RETRY_DELAY = 1500;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isTikTokUrl(value) {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host === 'tiktok.com' || host.endsWith('.tiktok.com');
  } catch {
    return false;
  }
}

/**
 * POST a TikTok URL and return the parsed JSON.
 * Retries on network errors, 429, 5xx and Cloudflare challenges.
 * @param {string} url
 */
async function request(url) {
  let lastError;

  for (let attempt = 1; attempt <= RETRY; attempt += 1) {
    let res;
    try {
      res = await fetch(API, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          origin: BASE,
          referer: PAGE,
          'user-agent': UA,
        },
        body: JSON.stringify({ url }),
        signal: AbortSignal.timeout(30000),
      });
    } catch (err) {
      lastError = new Error(`Gagal menghubungi server: ${err.message}`);
    }

    if (res) {
      const text = await res.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }

      if (data && res.ok) return data;

      if (data) {
        throw new Error(data.message || data.error || data.detail || `HTTP ${res.status}`);
      }

      if (text.trimStart().startsWith('<')) {
        lastError = new Error('Ditolak Cloudflare (challenge). Coba lagi nanti.');
      } else {
        lastError = new Error(`Respon tidak dikenal (HTTP ${res.status})`);
      }

      if (res.status !== 403 && res.status !== 429 && res.status < 500) {
        throw lastError;
      }
    }

    if (attempt < RETRY) await sleep(RETRY_DELAY * attempt);
  }

  throw lastError;
}

/**
 * Normalize the raw API result.
 * @param {any} d
 */
function normalize(d) {
  const link = d.download_link || {};
  const author = d.author || {};
  const photos = Array.isArray(d.photos) ? d.photos.map((p) => p?.url || null).filter(Boolean) : [];
  const noWatermark = Array.isArray(link.no_watermark) ? link.no_watermark : null;

  return {
    title: d.title || null,
    description: d.description || null,
    artist: d.artist || null,
    duration: d.duration ?? null,
    statistics: d.statistics || null,
    author: {
      nickname: author.nickname || null,
      username: author.uniqueId || null,
      signature: author.signature || null,
      avatar: author.avatar || null,
    },
    cover: d.cover || null,
    dynamicCover: d.dynamic_cover || null,
    audio: d.audio || null,
    photos,
    download: {
      noWatermark: noWatermark ? noWatermark[0] || null : link.no_watermark || null,
      allNoWatermark: noWatermark,
      noWatermarkHd: link.no_watermark_hd || null,
      mp3: link.mp3 || null,
      slideshow: link.download_slideshow_link || null,
      zip: link.download_zip_link || null,
      thumbnail: link.thumbnail || null,
    },
  };
}

/**
 * Get download links for a TikTok video, photo post or slideshow.
 * @param {string} input
 */
async function scrape(input) {
  const url = String(input || '').trim();
  if (!url) throw new Error('URL kosong');
  if (!isTikTokUrl(url)) throw new Error('URL TikTok tidak valid');

  const data = await request(url);
  if (!data || (!data.download_link && !data.photos?.length)) {
    throw new Error(data?.message || 'Media tidak ditemukan');
  }

  return normalize(data);
}

module.exports = { scrape };

if (require.main === module) {
  const url = process.argv.slice(2).join(' ').trim();

  if (!url) {
    console.log(JSON.stringify({
      status: false,
      creator: 'Hady',
      message: 'Cara pakai: node snaptik.js <url tiktok>',
    }, null, 2));
    process.exit(1);
  }

  scrape(url)
    .then((result) => {
      console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
    })
    .catch((err) => {
      console.log(JSON.stringify({ status: false, creator: 'Hady', message: err.message }, null, 2));
      process.exit(1);
    });
}