#!/usr/bin/env node
/* hadycdn.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://hadycdn.vercel.app
 */

'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const BASE_URL = 'https://hadycdn.vercel.app';
const API_UPLOAD = `${BASE_URL}/api/media/upload`;
const API_INIT = `${BASE_URL}/api/media/init`;
const API_PART = `${BASE_URL}/api/media/part`;
const API_COMPLETE = `${BASE_URL}/api/media/complete`;
const MAX_SINGLE = Math.floor(4.4 * 1024 * 1024); // batas satu request multipart
const MAX_TOTAL = 100 * 1024 * 1024; // batas satu file lewat alur potongan
const PART_SIZE = Math.floor(3.5 * 1024 * 1024); // ukuran potongan saat upload besar
const MAX_TRIES = 4; // percobaan ulang complete kalau potongan belum siap
const RETRY_WAIT = 20000; // jeda antar percobaan complete (ms)
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm',
  zip: 'application/zip',
  txt: 'text/plain',
  lua: 'text/plain',
  json: 'application/json'
};
const SUPPORTED = Object.keys(MIME);

const USAGE = `hadycdn.js - Upload media ke Hady CDN (hadycdn.vercel.app)

Penggunaan:
  node hadycdn.js "file"        Upload file atau URL (auto-detect)
  node hadycdn.js upload "path" Upload file dari disk
  node hadycdn.js url "link"    Upload file dari URL

Opsi:
  (tidak ada opsi tambahan, semua otomatis)

Batas:
  - Ekstensi: ${SUPPORTED.join(' ')}
  - Maksimal 4,4 MB per request, sampai 100 MB per file
    (file besar otomatis dipotong ±3,5 MB lewat init/part/complete)
  - Upload via URL maksimal 4,4 MB

Contoh:
  node hadycdn.js foto.png
  node hadycdn.js upload video.mp4
  node hadycdn.js url "https://contoh.com/gambar.jpg"`;

/* ------------------------------ helper ------------------------------ */

function fail(message) {
  return { status: false, creator: 'Hady', result: null, message };
}

function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

function sizeText(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024 * 1024) return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function mimeOf(ext) {
  return MIME[String(ext || '').toLowerCase()] || null;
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
    const mod = target.protocol === 'http:' ? http : https;
    const headers = { 'user-agent': UA, ...(options.headers || {}) };
    const body = options.body
      ? Array.isArray(options.body)
        ? options.body
        : [Buffer.from(String(options.body))]
      : null;
    if (body) headers['content-length'] = body.reduce((sum, part) => sum + part.length, 0);

    const req = mod.request(target, { method: options.method || 'GET', headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        let json = null;
        try {
          json = JSON.parse(buffer.toString('utf8'));
        } catch (_) {
          /* respons bukan JSON */
        }
        resolve({ status: res.statusCode || 0, headers: res.headers, buffer, json });
      });
    });
    req.setTimeout(options.timeout || 120000, () => {
      req.destroy(new Error('ETIMEDOUT'));
    });
    req.on('error', reject);
    if (body) body.forEach((part) => req.write(part));
    req.end();
  });
}

function buildMultipart(fields, files) {
  const boundary = `----hady${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  const parts = [];
  for (const field of fields) {
    parts.push(
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field.name}"\r\n\r\n${field.value}\r\n`)
    );
  }
  for (const file of files) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.name}"; filename="${file.filename}"\r\n` +
          `Content-Type: ${file.contentType}\r\n\r\n`
      )
    );
    parts.push(file.buffer);
    parts.push(Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: parts, contentType: `multipart/form-data; boundary=${boundary}` };
}

function messageOf(res, prefix) {
  if (res.json && res.json.message) return `${prefix}: ${res.json.message}`;
  return `${prefix}: HTTP ${res.status}`;
}

function resultOf(res, prefix) {
  if (res.status >= 400 || !res.json || res.json.status !== true || !res.json.result) {
    throw new Error(messageOf(res, prefix));
  }
  return res.json.result;
}

/* ------------------------------ upload ------------------------------ */

async function uploadBuffer(buffer, filename, mime) {
  const { body, contentType } = buildMultipart([], [
    { name: 'media', filename, contentType: mime, buffer }
  ]);
  const res = await request(API_UPLOAD, {
    method: 'POST',
    headers: { 'content-type': contentType, accept: 'application/json' },
    body,
    timeout: 180000
  });
  return resultOf(res, 'Upload gagal');
}

async function uploadLarge(absPath, filename, mime, size) {
  let res;
  try {
    res = await request(API_INIT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ filename, mime, size })
    });
  } catch (err) {
    throw new Error(`Init gagal (${err.message}).`);
  }
  const init = resultOf(res, 'Init gagal');
  const code = init.code;
  const parts = Number(init.parts) || 1;
  const partSize = Number(init.part_size) || PART_SIZE;

  const handle = await fs.promises.open(absPath, 'r');
  try {
    for (let index = 0; index < parts; index += 1) {
      const start = index * partSize;
      const length = Math.min(partSize, size - start);
      const chunk = Buffer.alloc(length);
      await handle.read(chunk, 0, length, start);
      const { body, contentType } = buildMultipart(
        [
          { name: 'code', value: String(code) },
          { name: 'index', value: String(index) },
          { name: 'size', value: String(size) },
          { name: 'filename', value: filename },
          { name: 'mime', value: mime }
        ],
        [{ name: 'media', filename: `${filename}.part${index}`, contentType: 'application/octet-stream', buffer: chunk }]
      );
      const partRes = await request(API_PART, {
        method: 'POST',
        headers: { 'content-type': contentType, accept: 'application/json' },
        body,
        timeout: 180000
      });
      resultOf(partRes, `Potongan ${index + 1}/${parts} gagal`);
    }
  } finally {
    await handle.close();
  }

  /* server butuh waktu memproses potongan, ulangi sampai link terbit */
  let lastError;
  for (let attempt = 1; attempt <= MAX_TRIES; attempt += 1) {
    let completeRes;
    try {
      completeRes = await request(API_COMPLETE, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ code, filename, mime, size })
      });
    } catch (err) {
      lastError = new Error(`Complete gagal (${err.message}).`);
      continue;
    }
    if (completeRes.status < 400 && completeRes.json && completeRes.json.status === true) {
      return completeRes.json.result;
    }
    lastError = new Error(messageOf(completeRes, 'Complete gagal'));
    if (completeRes.status === 400 && attempt < MAX_TRIES) {
      await sleep(RETRY_WAIT);
      continue;
    }
    break;
  }
  throw lastError || new Error('Complete gagal.');
}

async function uploadFile(filePath) {
  const abs = path.resolve(String(filePath || ''));
  let stat;
  try {
    stat = await fs.promises.stat(abs);
  } catch (_) {
    throw new Error(`File tidak ditemukan: ${filePath}`);
  }
  if (!stat.isFile()) throw new Error(`Bukan file: ${filePath}`);

  const filename = path.basename(abs);
  const ext = path.extname(filename).slice(1).toLowerCase();
  const mime = mimeOf(ext);
  if (!mime) {
    throw new Error(`Ekstensi ".${ext || '?'}" tidak didukung. Dukungan: ${SUPPORTED.join(', ')}.`);
  }
  if (stat.size > MAX_TOTAL) {
    throw new Error(`File ${sizeText(stat.size)} melebihi batas ${sizeText(MAX_TOTAL)}.`);
  }

  if (stat.size <= MAX_SINGLE) {
    const buffer = await fs.promises.readFile(abs);
    return uploadBuffer(buffer, filename, mime);
  }
  return uploadLarge(abs, filename, mime, stat.size);
}

async function uploadUrl(link) {
  const url = String(link || '').trim();
  if (!/^https?:\/\//i.test(url)) throw new Error(`URL tidak valid: ${link}`);
  let res;
  try {
    res = await request(API_UPLOAD, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ url }),
      timeout: 120000
    });
  } catch (err) {
    throw new Error(`Upload via URL gagal (${err.message}).`);
  }
  /* cadangan lewat GET kalau POST tidak diizinkan */
  if (res.status === 405) {
    res = await request(`${API_UPLOAD}?url=${encodeURIComponent(url)}`, {
      headers: { accept: 'application/json' },
      timeout: 120000
    });
  }
  return resultOf(res, 'Upload via URL gagal');
}

/* ------------------------------ cli ------------------------------ */

function looksLikeUrl(value) {
  return /^https?:\/\//i.test(String(value || '').trim());
}

async function main() {
  const argv = process.argv.slice(2);
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    process.exit(1);
  }

  let command = String(argv[0] || '').toLowerCase();
  let target = argv.slice(1).join(' ').trim();
  if (['upload', 'url'].includes(command)) {
    target = argv.slice(1).join(' ').trim();
  } else {
    /* tanpa perintah: auto-detect path file atau URL */
    command = looksLikeUrl(argv[0]) ? 'url' : 'upload';
    target = argv.join(' ').trim();
  }

  try {
    if (!target) {
      throw new Error(
        command === 'url'
          ? 'URL wajib diisi. Contoh: node hadycdn.js url "https://contoh.com/gambar.jpg"'
          : 'File wajib diisi. Contoh: node hadycdn.js upload foto.png'
      );
    }
    const result = command === 'url' ? await uploadUrl(target) : await uploadFile(target);
    console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
  } catch (err) {
    console.log(JSON.stringify(fail(err && err.message ? err.message : String(err)), null, 2));
    process.exitCode = 1;
  }
}

module.exports = { BASE_URL, USAGE, uploadFile, uploadUrl, uploadBuffer };

if (require.main === module) main();
