#!/usr/bin/env node
/*
 * ssstik.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://ssstik.io
 */

'use strict';

const BASE_URL = 'https://ssstik.io';
const PAGE_URL = `${BASE_URL}/id`;
const ACTION_URL = `${BASE_URL}/abc?url=dl`;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const CREATOR = 'Hady';
const TIMEOUT = 60000;

const USAGE =
  'Penggunaan:\n  node ssstik.js "url tiktok"\nContoh:\n  node ssstik.js https://www.tiktok.com/@tiktok/video/7106594312292453675\n  node ssstik.js https://vt.tiktok.com/ZSxxxx/';

/* ------------------------------------------------------------------ *
 * Helper
 * ------------------------------------------------------------------ */

function ok(result) {
  return { status: true, creator: CREATOR, result };
}

function fail(message) {
  return { status: false, creator: CREATOR, result: null, message };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function cleanText(html) {
  return decodeEntities(String(html ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function isTikTokUrl(input) {
  try {
    const u = new URL(input);
    if (!/^https?:$/.test(u.protocol)) return false;
    const host = u.hostname.toLowerCase();
    return /(^|\.)tiktok\.com$/.test(host) || /(^|\.)tiktok\.v$/.test(host);
  } catch (_) {
    return false;
  }
}

async function fetchWithTimeout(url, options = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error(`Permintaan timeout setelah ${TIMEOUT / 1000} detik.`);
    throw new Error(`Gagal terhubung ke server: ${err.message}`);
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ *
 * Ambil token halaman
 * ------------------------------------------------------------------ */

async function getToken() {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetchWithTimeout(PAGE_URL, {
        headers: {
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'accept-language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
          'user-agent': USER_AGENT,
        },
      });
      if (!res.ok) {
        const err = new Error(`Gagal membuka halaman ssstik: HTTP ${res.status}`);
        if (res.status < 500) err.noRetry = true;
        throw err;
      }
      const html = await res.text();
      const m = html.match(/s_tt\s*=\s*['"]([^'"]+)['"]/);
      if (!m) {
        const err = new Error('Token halaman ssstik tidak ditemukan.');
        err.noRetry = true;
        throw err;
      }
      return m[1];
    } catch (err) {
      lastErr = err;
      if (err && err.noRetry) throw err;
      if (attempt < 2) await sleep(1500 * (attempt + 1));
    }
  }
  throw lastErr || new Error('Tidak bisa mengambil token.');
}

/* ------------------------------------------------------------------ *
 * Kirim URL ke endpoint download
 * ------------------------------------------------------------------ */

async function requestDownload(url, tt) {
  const body = new URLSearchParams({ id: url, locale: 'id', tt }).toString();
  let lastErr;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetchWithTimeout(ACTION_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
          accept: '*/*',
          'accept-language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
          origin: BASE_URL,
          referer: PAGE_URL,
          'hx-request': 'true',
          'hx-current-url': PAGE_URL,
          'hx-target': 'target',
          'user-agent': USER_AGENT,
        },
        body,
      });

      if (res.status >= 500) {
        const err = new Error(`Server membalas HTTP ${res.status}.`);
        if (attempt < 2) {
          await sleep(1500 * (attempt + 1));
          continue;
        }
        throw err;
      }
      if (!res.ok) {
        const err = new Error(`Permintaan gagal: HTTP ${res.status}`);
        err.noRetry = true;
        throw err;
      }
      return await res.text();
    } catch (err) {
      lastErr = err;
      if (err && err.noRetry) throw err;
      if (attempt < 2) await sleep(1500 * (attempt + 1));
    }
  }
  throw lastErr || new Error('Tidak ada respons dari server.');
}

/* ------------------------------------------------------------------ *
 * Parse hasil
 * ------------------------------------------------------------------ */

function pickAttr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i'));
  return m ? decodeEntities(m[1]) : null;
}

function parseResult(html) {
  const videoMatch = html.match(/<a\b[^>]*class="[^"]*\bwithout_watermark\b[^"]*"[^>]*>/i);
  const audioMatch = html.match(/<a\b[^>]*class="[^"]*\bmusic\b[^"]*"[^>]*>/i);
  const videoUrl = videoMatch ? pickAttr(videoMatch[0], 'href') : null;
  const audioUrl = audioMatch ? pickAttr(audioMatch[0], 'href') : null;

  if (!videoUrl && !audioUrl) {
    return { error: extractError(html) };
  }

  const authorMatch = html.match(/<div class="ssr-author">[\s\S]*?<h2>([\s\S]*?)<\/h2>/i);
  const avatarMatch = html.match(/<img\b[^>]*class="ssr-ava"[^>]*>/i);
  const captionMatch = html.match(/<p\b[^>]*class="ssr-caption"[^>]*>([\s\S]*?)<\/p>/i);
  const durationMatch = html.match(/<span class="ssr-dur">([\s\S]*?)<\/span>/i);
  const statsMatch = html.match(/<div class="ssr-stats">([\s\S]*?)<\/div>/i);
  const posterMatch = html.match(/result_overlay\s*\{\s*background-image:\s*url\(([^)]+)\)/i);
  const previewMatch = html.match(/ssrPreview\('([^']+)'\)/i);

  let stats = [];
  if (statsMatch) {
    for (const m of statsMatch[1].matchAll(/<span\b[^>]*>([\s\S]*?)<\/span>/gi)) {
      const text = cleanText(m[1]);
      if (text) stats.push(text);
    }
  }

  return {
    result: {
      author: authorMatch ? cleanText(authorMatch[1]) : null,
      caption: captionMatch ? cleanText(captionMatch[1]) : null,
      duration: durationMatch ? cleanText(durationMatch[1]) : null,
      thumbnail: posterMatch ? posterMatch[1].trim().replace(/^['"]|['"]$/g, '') : null,
      avatar: avatarMatch ? pickAttr(avatarMatch[0], 'src') : null,
      stats: {
        likes: stats[0] || null,
        comments: stats[1] || null,
        shares: stats[2] || null,
      },
      downloads: {
        video: videoUrl,
        audio: audioUrl,
      },
      preview_url: previewMatch ? decodeEntities(previewMatch[1]) : null,
    },
  };
}

function extractError(html) {
  const box = html.match(/<div\b[^>]*class="[^"]*error[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  const text = cleanText(box ? box[1] : html);
  if (!text) return 'Server tidak mengembalikan link download.';
  return text.length > 400 ? `${text.slice(0, 400)}...` : text;
}

/* ------------------------------------------------------------------ *
 * Scraper
 * ------------------------------------------------------------------ */

/**
 * Ambil link download video TikTok tanpa watermark dan MP3 dari ssstik.io.
 * @param {string} tiktokUrl URL video TikTok
 */
async function download(tiktokUrl) {
  const input = String(tiktokUrl ?? '').trim();
  if (!input) return fail(`URL TikTok wajib diisi.\n${USAGE}`);
  if (!isTikTokUrl(input)) return fail(`URL tidak valid: "${input}". Gunakan link video TikTok.`);

  try {
    const tt = await getToken();
    const html = await requestDownload(input, tt);
    const parsed = parseResult(html);

    if (parsed.error) return fail(parsed.error);

    return ok({
      input_url: input,
      ...parsed.result,
    });
  } catch (err) {
    return fail(err.message);
  }
}

/* ------------------------------------------------------------------ *
 * CLI
 * ------------------------------------------------------------------ */

function parseArgs(argv) {
  const out = { url: '', error: null };
  const args = argv.slice(2);
  const positional = [];

  for (const a of args) {
    if (a === '--help' || a === '-h') {
      out.error = USAGE;
      return out;
    }
    if (a.startsWith('-') && !/^-\d/.test(a)) {
      out.error = `Opsi tidak dikenal: ${a}\n${USAGE}`;
      return out;
    }
    positional.push(a);
  }

  if (!positional.length) {
    out.error = `Argumen kurang.\n${USAGE}`;
    return out;
  }
  out.url = positional.join(' ');
  return out;
}

async function main(argv) {
  const { url, error } = parseArgs(argv);
  if (error) return { out: fail(error), code: 1 };

  const out = await download(url);
  return { out, code: out.status ? 0 : 1 };
}

if (require.main === module) {
  main(process.argv).then(({ out, code }) => {
    console.log(JSON.stringify(out, null, 2));
    process.exitCode = code;
  });
}

module.exports = { BASE_URL, USAGE, download };