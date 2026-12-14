/*
 * removal.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://removal.ai
 */

'use strict';

const fs = require('fs');
const path = require('path');

const BASE = 'https://removal.ai';
const API = 'https://api.removal.ai/3.0/remove';
const AJAX = `${BASE}/wp-admin/admin-ajax.php`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_SIZE = 12 * 1024 * 1024;
const FALLBACK_SECURITY = 'a9f4a4cf15';

const TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

/**
 * Read the WordPress security nonce from the homepage.
 */
async function getSecurity() {
  try {
    const res = await fetch(BASE, {
      headers: { 'user-agent': UA },
      signal: AbortSignal.timeout(20000),
    });
    const html = await res.text();
    const match = html.match(/ajax_upload_object\s*=\s*(\{[^}]*\})/);
    if (!match) return FALLBACK_SECURITY;
    try {
      return JSON.parse(match[1]).security || FALLBACK_SECURITY;
    } catch {
      return FALLBACK_SECURITY;
    }
  } catch {
    return FALLBACK_SECURITY;
  }
}

/**
 * Ask the site for a guest Web-Token.
 * @param {string} security
 */
async function getWebToken(security) {
  const url = `${AJAX}?action=ajax_get_webtoken&security=${encodeURIComponent(security)}`;
  const res = await fetch(url, {
    headers: { accept: 'application/json', origin: BASE, referer: `${BASE}/`, 'user-agent': UA },
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => null);
  const token = data?.data?.webtoken || data?.webtoken;
  if (!token) throw new Error('Gagal mengambil Web-Token dari removal.ai');
  return token;
}

/**
 * Send the image and get the result.
 * @param {FormData} form
 * @param {string} token
 */
async function post(form, token) {
  const res = await fetch(API, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      origin: BASE,
      referer: `${BASE}/`,
      'user-agent': UA,
      'web-token': token,
    },
    body: form,
    signal: AbortSignal.timeout(120000),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    const reason = data?.message || data?.error || `HTTP ${res.status}`;
    throw new Error(reason);
  }
  return data;
}

/**
 * Remove the background of a local image or an image URL.
 * @param {string} input File path or http(s) URL
 */
async function scrape(input) {
  const value = String(input || '').trim();
  if (!value) throw new Error('Input kosong');

  const isUrl = /^https?:\/\//i.test(value);
  let file = null;

  if (!isUrl) {
    file = path.resolve(value);
    if (!fs.existsSync(file)) throw new Error(`File tidak ditemukan: ${value}`);
    const ext = path.extname(file).toLowerCase();
    if (!TYPES[ext]) throw new Error('Format harus JPG, PNG, atau WEBP');
    const size = fs.statSync(file).size;
    if (size > MAX_SIZE) throw new Error('Ukuran file maksimal 12 MB');
  }

  const security = await getSecurity();
  let token = await getWebToken(security);

  const buildForm = () => {
    const form = new FormData();
    if (isUrl) {
      form.append('image_url', value);
    } else {
      const ext = path.extname(file).toLowerCase();
      form.append('image_file', new Blob([fs.readFileSync(file)], { type: TYPES[ext] }), path.basename(file));
    }
    return form;
  };

  let data;
  try {
    data = await post(buildForm(), token);
  } catch (err) {
    if (!/token/i.test(err.message)) throw err;
    token = await getWebToken(await getSecurity());
    data = await post(buildForm(), token);
  }

  return {
    width: data.original_width ?? null,
    height: data.original_height ?? null,
    previewUrl: data.url || null,
    lowResolution: data.low_resolution || null,
    highResolution: data.high_resolution || null,
    originalUrl: data.original || null,
    demo: data.demo ?? null,
  };
}

module.exports = { scrape };

if (require.main === module) {
  const input = process.argv.slice(2).join(' ').trim();

  if (!input) {
    console.log(JSON.stringify({
      status: false,
      creator: 'Hady',
      message: 'Cara pakai: node removal.js <file.jpg | https://link-gambar>',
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