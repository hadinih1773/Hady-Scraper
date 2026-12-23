#!/usr/bin/env node
/* tubetranscript.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://tubetranscript.com/id
 */

'use strict';

const http = require('http');
const https = require('https');
const zlib = require('zlib');

const BASE_URL = 'https://tubetranscript.com/id';
const API_URL = 'https://yt-to-text.com/api/v1/Subtitles';
const OEMBED_URL = 'https://www.youtube.com/oembed';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const USAGE = `tubetranscript.js - Ambil transkrip video YouTube

Penggunaan:
  node tubetranscript.js "url"

Contoh:
  node tubetranscript.js https://youtu.be/tD4zgAa-PqM?is=XA9dsVLgG4ajNNe-
  node tubetranscript.js "https://www.youtube.com/watch?v=tD4zgAa-PqM"
  node tubetranscript.js "https://www.youtube.com/shorts/tD4zgAa-PqM"
  node tubetranscript.js tD4zgAa-PqM

Catatan:
  - Hasil berisi judul, channel, durasi, dan teks lengkap.
  - Video tanpa subtitle tidak bisa diambil.`;

/* ------------------------------ helper ------------------------------ */

function fail(message) {
  return { status: false, creator: 'Hady', result: null, message };
}

function request(url, options = {}) {
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = new URL(url);
    } catch (_) {
      reject(new Error(`URL tidak valid: ${url}`));
      return;
    }
    const redirectLeft = options.redirects === undefined ? 5 : options.redirects;
    const mod = target.protocol === 'http:' ? http : https;
    const headers = { 'accept-encoding': 'gzip, deflate, br', ...(options.headers || {}) };
    const parts = options.body ? [Buffer.from(options.body)] : null;
    if (parts) headers['content-length'] = parts[0].length;

    const req = mod.request(target, { method: options.method || 'GET', headers }, (res) => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && redirectLeft > 0) {
        res.resume();
        const keepBody = status === 307 || status === 308;
        request(new URL(res.headers.location, url).href, {
          method: keepBody ? options.method : 'GET',
          headers: options.headers,
          body: keepBody ? options.body : null,
          timeout: options.timeout,
          redirects: redirectLeft - 1
        }).then(resolve, reject);
        return;
      }
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => {
        let buffer = Buffer.concat(chunks);
        const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
        try {
          if (encoding.includes('br')) buffer = zlib.brotliDecompressSync(buffer);
          else if (encoding.includes('gzip')) buffer = zlib.gunzipSync(buffer);
          else if (encoding.includes('deflate')) buffer = zlib.inflateSync(buffer);
        } catch (_) {
          /* pakai isi asli kalau dekompresi gagal */
        }
        resolve({ status, headers: res.headers, buffer, url });
      });
    });
    req.setTimeout(options.timeout || 60000, () => {
      req.destroy(new Error('ETIMEDOUT'));
    });
    req.on('error', reject);
    if (parts) req.write(parts[0]);
    req.end();
  });
}

async function requestWithRetry(url, options = {}, tries = 3) {
  let lastError;
  for (let i = 0; i < tries; i += 1) {
    try {
      return await request(url, options);
    } catch (err) {
      lastError = err;
      if (i < tries - 1) await new Promise((done) => setTimeout(done, 800 * (i + 1)));
    }
  }
  throw lastError;
}

function netMessage(err) {
  const cause = err && err.cause ? err.cause : err;
  const code = (cause && (cause.code || cause.errno)) || '';
  const message = (cause && cause.message) || (err && err.message) || 'unknown';
  return code ? `${code}: ${message}` : message;
}

function hms(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function videoId(input = '') {
  const value = String(input).trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) return value;
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch (_) {
    return null;
  }
  const host = url.hostname.replace(/^www\.|^m\./i, '');
  if (host === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0];
    return /^[A-Za-z0-9_-]{11}$/.test(id || '') ? id : null;
  }
  if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
    const param = url.searchParams.get('v');
    if (param && /^[A-Za-z0-9_-]{11}$/.test(param)) return param;
    const parts = url.pathname.split('/').filter(Boolean);
    if (['shorts', 'embed', 'live', 'v'].includes(parts[0]) && /^[A-Za-z0-9_-]{11}$/.test(parts[1] || '')) {
      return parts[1];
    }
  }
  return null;
}

function cleanText(value = '') {
  return String(value).replace(/\s+/g, ' ').trim();
}

/* ------------------------------ scrape ------------------------------ */

async function fetchMetadata(id) {
  const watchUrl = `https://www.youtube.com/watch?v=${id}`;
  try {
    const res = await request(`${OEMBED_URL}?url=${encodeURIComponent(watchUrl)}&format=json`, {
      headers: { 'user-agent': UA, accept: 'application/json' }
    });
    if (res.status >= 400) return null;
    const json = JSON.parse(res.buffer.toString('utf8'));
    return {
      title: json.title || null,
      author: json.author_name || null,
      authorUrl: json.author_url || null,
      thumbnail: json.thumbnail_url || null
    };
  } catch (_) {
    return null;
  }
}

async function fetchSubtitles(id) {
  const body = JSON.stringify({ video_id: id });
  const res = await requestWithRetry(API_URL, {
    method: 'POST',
    headers: {
      'user-agent': UA,
      'content-type': 'application/json',
      accept: 'application/json',
      'x-app-version': '1.0',
      'x-source': 'tubetranscript',
      origin: 'https://tubetranscript.com',
      referer: 'https://tubetranscript.com/'
    },
    body,
    timeout: 90000
  });

  let json = null;
  try {
    json = JSON.parse(res.buffer.toString('utf8'));
  } catch (_) {
    throw new Error(`Server transkrip membalas tidak dikenal (HTTP ${res.status}).`);
  }

  const code = json.code || '';
  if (code) {
    if (code === 'NO_SUBTITLES') throw new Error('Video ini tidak punya subtitle. Transkrip tidak tersedia.');
    if (code === 'VIDEO_UNPLAYBLE') throw new Error('Video tidak bisa diputar. Akses dibatasi atau sudah dihapus.');
    if (code === 'AGE_RESTRICTION' || code === 'USER_RESTRICTED_ACCESS') {
      throw new Error('Video dibatasi umur atau akses. Video seperti ini tidak didukung.');
    }
    throw new Error(`Server transkrip menolak video ini (${code}).`);
  }
  if (res.status >= 400) throw new Error(`Server transkrip gagal (HTTP ${res.status}).`);

  const list = json.data && Array.isArray(json.data.transcripts) ? json.data.transcripts : [];
  if (!list.length) throw new Error('Transkrip kosong. Video mungkin belum punya subtitle.');
  return list;
}

async function transcript(target) {
  const id = videoId(target);
  if (!id) throw new Error('URL YouTube tidak valid. Contoh: node tubetranscript.js https://youtu.be/tD4zgAa-PqM');

  const meta = await fetchMetadata(id);
  const list = await fetchSubtitles(id);

  const segments = list.map((item) => ({
    start: Number(item.s) || 0,
    end: Number(item.e) || Number(item.s) || 0,
    text: cleanText(item.t || '')
  }));
  const duration = segments.reduce((max, item) => Math.max(max, item.end), 0);
  const text = segments.map((item) => item.text).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();

  return {
    url: `https://www.youtube.com/watch?v=${id}`,
    videoId: id,
    title: meta ? meta.title : null,
    author: meta ? meta.author : null,
    authorUrl: meta ? meta.authorUrl : null,
    thumbnail: meta ? meta.thumbnail : null,
    duration: Math.round(duration * 100) / 100,
    durationText: hms(duration),
    segmentCount: segments.length,
    charCount: text.length,
    transcript: text
  };
}

/* ------------------------------ cli ------------------------------ */

async function main() {
  const argv = process.argv.slice(2);
  const flags = argv.filter((arg) => arg.startsWith('-'));
  const args = argv.filter((arg) => !arg.startsWith('-'));
  if (!args.length || flags.includes('--help') || flags.includes('-h')) {
    console.log(USAGE);
    process.exit(1);
  }

  try {
    const result = await transcript(args[0]);
    console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
  } catch (err) {
    console.log(JSON.stringify(fail(err && err.message ? err.message : String(err)), null, 2));
    process.exitCode = 1;
  }
}

module.exports = { BASE_URL, API_URL, USAGE, transcript, videoId };

if (require.main === module) main();