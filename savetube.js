/*
 * savetube.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://save-tube.com
 */

'use strict';

const crypto = require('node:crypto');
const http2 = require('node:http2');

const BASE = 'https://save-tube.com';
const MEDIA = 'https://media.savetube.vip';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// The site decrypts the /v2/info answer with this key. AES-128-CBC, IV = first 16 bytes.
const AES_KEY = 'C5D58EF67A7584E4A29F6C35BBC4EB12';

const VIDEO_QUALITY = [2160, 1440, 1080, 720, 480, 360, 240, 144];

/**
 * Read a YouTube video ID from a link or a bare ID.
 * @param {string} input
 */
function parseInput(input) {
  const text = String(input || '').trim();
  if (!text) throw new Error('URL atau ID kosong');

  const patterns = [
    /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|v\/|live\/))([A-Za-z0-9_-]{11})/,
    /(?:youtu\.be\/)([A-Za-z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return m[1];
  }

  if (/^[A-Za-z0-9_-]{11}$/.test(text)) return text;

  throw new Error('Bukan link YouTube atau ID video yang valid');
}

/**
 * Decrypt the payload that /v2/info returns.
 * @param {string} data base64 text
 */
function decrypt(data) {
  const raw = Buffer.from(String(data), 'base64');
  if (raw.length <= 16) throw new Error('Data converter rusak');

  const decipher = crypto.createDecipheriv('aes-128-cbc', Buffer.from(AES_KEY, 'hex'), raw.subarray(0, 16));
  const text = Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]).toString('utf8');

  return JSON.parse(text);
}

/**
 * Send a GET request.
 * @param {string} url
 */
async function json(url) {
  const res = await fetch(url, {
    headers: {
      accept: 'application/json, text/plain, */*',
      'accept-language': 'en-US,en;q=0.9',
      origin: BASE,
      referer: `${BASE}/`,
      'user-agent': UA,
    },
    signal: AbortSignal.timeout(60000),
  });

  const data = await res.json().catch(() => null);
  if (!data) throw new Error(`Respon tidak valid (HTTP ${res.status})`);
  return data;
}

/**
 * Send a POST request over HTTP/2. The server rejects HTTP/1.1 here.
 * @param {string} url
 * @param {any} payload
 */
function postJson(url, payload) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const client = http2.connect(target.origin);

    client.setTimeout(60000, () => client.destroy(new Error('Timeout (60 detik)')));
    client.on('error', (err) => reject(err));

    const req = client.request({
      ':method': 'POST',
      ':path': `${target.pathname}${target.search}`,
      accept: 'application/json, text/plain, */*',
      'content-type': 'application/json',
    });

    let text = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { text += chunk; });
    req.on('error', (err) => { client.close(); reject(err); });
    req.on('end', () => {
      client.close();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
      if (!data) return reject(new Error('Respon tidak valid'));
      return resolve(data);
    });

    req.end(JSON.stringify(payload));
  });
}

/**
 * Get one of the media servers. The site picks a random one.
 */
async function getCdn() {
  const data = await json(`${MEDIA}/api/random-cdn`);
  if (!data.cdn) throw new Error('Gagal mengambil server media');
  return data.cdn;
}

/**
 * Read the video data. Retry on another server if one fails.
 * @param {string} url
 */
async function getInfo(url) {
  let lastError = null;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const cdn = await getCdn();
      const data = await postJson(`https://${cdn}/v2/info`, { url });

      if (data.status && typeof data.data === 'string') {
        return { cdn, info: decrypt(data.data) };
      }
      throw new Error(data.message || 'Video tidak ditemukan');
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || new Error('Video tidak ditemukan');
}

/**
 * Find a video format. A format with a direct link is used first.
 * @param {any} info
 * @param {number} quality
 */
function pickVideo(info, quality) {
  const list = (info.video_formats || []).filter((f) => f && f.height);

  const exact = list.filter((f) => Number(f.height) === quality);
  if (exact.length) return exact.find((f) => f.url) || exact[0];

  const lower = list
    .filter((f) => Number(f.height) <= quality)
    .sort((a, b) => Number(b.height) - Number(a.height));
  if (lower.length) return lower.find((f) => f.url) || lower[0];

  return list.sort((a, b) => Number(a.height) - Number(b.height))[0] || null;
}

/**
 * Ask the server for a ready file link.
 * @param {string} cdn
 * @param {'video'|'audio'} downloadType
 * @param {string} quality
 * @param {string} key
 */
async function getDownload(cdn, downloadType, quality, key) {
  const data = await postJson(`https://${cdn}/download`, { downloadType, quality: String(quality), key });
  const link = data && data.data && data.data.downloadUrl;
  if (!link) throw new Error(data.message || 'Link download tidak tersedia');
  return link;
}

/**
 * Full flow: read the video, pick a format, return the direct link.
 * @param {string} input
 * @param {{ format?: 'mp4'|'mp3', quality?: number }} [opts]
 */
async function scrape(input, opts = {}) {
  const videoId = parseInput(input);
  const url = `https://www.youtube.com/watch?v=${videoId}`;
  const format = opts.format === 'mp3' ? 'mp3' : 'mp4';

  const { cdn, info } = await getInfo(url);

  let quality;
  let link;

  if (format === 'mp3') {
    quality = 128;
    link = await getDownload(cdn, 'audio', quality, info.key);
  } else {
    const wanted = Number(opts.quality) || 720;
    const chosen = pickVideo(info, wanted);
    if (!chosen) throw new Error('Tidak ada format video');
    quality = Number(chosen.height);

    if (chosen.url) {
      const title = String(info.title || 'video').replaceAll('#', '');
      link = `${chosen.url}&title=${encodeURIComponent(title)}`;
    } else {
      link = await getDownload(cdn, 'video', quality, info.key);
    }
  }

  return {
    videoId: info.id || videoId,
    title: info.title || null,
    thumbnail: info.thumbnail || null,
    duration: info.duration ?? null,
    durationLabel: info.durationLabel || null,
    format,
    quality: format === 'mp3' ? '320kbps' : `${quality}p`,
    url: link,
    formats: { video: VIDEO_QUALITY, audio: [320] },
  };
}

module.exports = { scrape, getInfo, parseInput, decrypt };

if (require.main === module) {
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith('--'));
  const input = args.find((a) => !a.startsWith('--')) || '';

  const formatFlag = flags.find((f) => f.startsWith('--format='))?.split('=')[1];
  const qualityFlag = flags.find((f) => f.startsWith('--quality='))?.split('=')[1];

  const opts = {
    format: formatFlag === 'mp3' ? 'mp3' : 'mp4',
    quality: qualityFlag ? Number(qualityFlag) : undefined,
  };

  if (!input) {
    console.log(JSON.stringify({
      status: false,
      creator: 'Hady',
      message: 'Cara pakai: node savetube.js <link youtube | id> [--format=mp4|mp3] [--quality=720]',
    }, null, 2));
    process.exit(1);
  }

  scrape(input, opts)
    .then((result) => {
      console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
    })
    .catch((err) => {
      console.log(JSON.stringify({ status: false, creator: 'Hady', message: err.message }, null, 2));
      process.exit(1);
    });
}