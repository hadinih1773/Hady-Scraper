/*
 * yudxz.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://yudxzz.my.id
 */

'use strict';

const fs = require('fs');
const path = require('path');

const SITE = (process.env.YUDXZ_BASE || 'https://yudxzz.my.id').replace(/\/+$/, '');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const PASTE_MAX = 200 * 1024; // batas paste yudxzz (tanpa kunci API)
const UPLOAD_MAX = 24 * 1024 * 1024; // batas /api/upload yudxzz

// Jenis file yang diterima /api/upload yudxzz (butuh kunci API).
const UPLOAD_EXTS = ['mp3', 'wav', 'ogg', 'm4a', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'mp4', 'webm', 'pdf'];

// Nama bahasa untuk paste, dipakai di halaman /t.
const LANG = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', tsx: 'typescript',
  jsx: 'javascript', json: 'json', html: 'html', htm: 'html', xml: 'xml', css: 'css',
  scss: 'css', py: 'python', java: 'java', c: 'c', h: 'c', cpp: 'cpp', cs: 'csharp',
  php: 'php', rb: 'ruby', go: 'go', rs: 'rust', swift: 'swift', kt: 'kotlin',
  lua: 'lua', sql: 'sql', sh: 'bash', bash: 'bash', yml: 'yaml', yaml: 'yaml',
  ini: 'ini', toml: 'ini', md: 'markdown', diff: 'diff', patch: 'diff',
};

const MIME = {
  txt: 'text/plain', md: 'text/markdown', json: 'application/json', js: 'text/javascript',
  css: 'text/css', html: 'text/html', xml: 'application/xml', csv: 'text/csv',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', mp3: 'audio/mpeg', wav: 'audio/wav',
  ogg: 'audio/ogg', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm',
  pdf: 'application/pdf', zip: 'application/zip',
};

/* ------------------------------------------------------------------ */
/* Bantu                                                              */
/* ------------------------------------------------------------------ */

function extOf(name) {
  return String(name || '').toLowerCase().split('.').pop() || '';
}

function mimeOf(name) {
  return MIME[extOf(name)] || 'application/octet-stream';
}

function humanSize(n) {
  const unit = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = Number(n) || 0;
  while (v >= 1024 && i < unit.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i === 0 ? v : v.toFixed(2)} ${unit[i]}`;
}

function looksText(buf) {
  const head = buf.subarray(0, Math.min(buf.length, 8192));
  if (head.includes(0)) return false;
  return !head.some((b) => b < 7 || (b > 13 && b < 32));
}

async function readJson(res) {
  const text = await res.text();
  try {
    return { json: JSON.parse(text), text };
  } catch {
    return { json: null, text };
  }
}

/* ------------------------------------------------------------------ */
/* yudxzz : paste tanpa kunci API (teks, maks 200 KB)                  */
/* ------------------------------------------------------------------ */

async function pasteYudxzz(buf, name, expire) {
  const body = JSON.stringify({
    content: buf.toString('utf8'),
    title: name,
    lang: LANG[extOf(name)] || 'text',
    expire: expire || 'never',
  });

  const res = await fetch(`${SITE}/api/paste?format=json`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': UA },
    body,
    signal: AbortSignal.timeout(60000),
  });

  const { json, text } = await readJson(res);
  if (!res.ok || !json || !json.url) {
    const msg = (json && json.error) || text.slice(0, 200).replace(/\s+/g, ' ').trim();
    throw new Error(`Paste yudxzz gagal (HTTP ${res.status})${msg ? `: ${msg}` : ''}`);
  }

  const result = {
    host: 'yudxzz.my.id',
    mode: 'paste',
    id: json.id || null,
    url: json.url,
    downloadUrl: json.raw || `${json.url}/raw`,
    expires: expire && expire !== 'never' ? expire : null,
  };

  // Pastikan isi yang tersimpan sama persis dengan file asli.
  try {
    const check = await fetch(result.downloadUrl, {
      headers: { 'user-agent': UA },
      signal: AbortSignal.timeout(30000),
    });
    const back = Buffer.from(await check.arrayBuffer());
    if (!back.equals(buf)) throw new Error('isi berubah');
  } catch (err) {
    throw new Error(`Paste yudxzz tidak utuh (${err.message})`);
  }

  return result;
}

/* ------------------------------------------------------------------ */
/* yudxzz : /api/upload dengan kunci API (file asli)                   */
/* ------------------------------------------------------------------ */

async function uploadYudxzz(buf, name, key) {
  const ext = extOf(name);
  if (!UPLOAD_EXTS.includes(ext)) {
    throw new Error(`/api/upload yudxzz tidak menerima .${ext}. Jenis yang bisa: ${UPLOAD_EXTS.join(', ')}`);
  }
  if (buf.length > UPLOAD_MAX) throw new Error('File lebih dari 24 MB untuk /api/upload yudxzz');

  const form = new FormData();
  form.append('file', new Blob([buf], { type: mimeOf(name) }), name);

  const res = await fetch(`${SITE}/api/upload`, {
    method: 'POST',
    headers: { 'user-agent': UA, 'x-api-key': key },
    body: form,
    signal: AbortSignal.timeout(180000),
  });

  const { json, text } = await readJson(res);
  if (!res.ok || !json || !json.url) {
    const msg = (json && json.error) || text.slice(0, 200).replace(/\s+/g, ' ').trim();
    throw new Error(`Upload yudxzz gagal (HTTP ${res.status})${msg ? `: ${msg}` : ''}`);
  }

  return { host: 'yudxzz.my.id', mode: 'upload', id: null, url: json.url, downloadUrl: json.url, expires: null };
}

/* ------------------------------------------------------------------ */
/* Cadangan tanpa kunci API : tmpfiles.org                             */
/* ------------------------------------------------------------------ */

async function uploadTmpfiles(buf, name) {
  const form = new FormData();
  form.append('file', new Blob([buf], { type: mimeOf(name) }), name);

  const res = await fetch('https://tmpfiles.org/api/v1/upload', {
    method: 'POST',
    headers: { 'user-agent': UA },
    body: form,
    signal: AbortSignal.timeout(180000),
  });

  const { json, text } = await readJson(res);
  if (!res.ok || !json || json.status !== 'success' || !json.data || !json.data.url) {
    const msg = (json && json.message) || text.slice(0, 200).replace(/\s+/g, ' ').trim();
    throw new Error(`Upload tmpfiles gagal (HTTP ${res.status})${msg ? `: ${msg}` : ''}`);
  }

  const pageUrl = String(json.data.url);

  // Link /dl/ tanpa tanda tangan hanya redirect. Ambil link langsung dari halaman.
  let downloadUrl = null;
  try {
    const pageRes = await fetch(pageUrl, {
      headers: { 'user-agent': UA },
      signal: AbortSignal.timeout(30000),
    });
    const html = await pageRes.text();
    const hit = html.match(/https:\/\/tmpfiles\.org\/dl\/[^"'<>\s]+/);
    if (hit) downloadUrl = hit[0];
  } catch {
    downloadUrl = null;
  }

  if (!downloadUrl) {
    downloadUrl = pageUrl.replace('://tmpfiles.org/', '://tmpfiles.org/dl/');
  }

  return { host: 'tmpfiles.org', mode: 'mirror', id: null, url: pageUrl, downloadUrl, expires: '60 menit' };
}

/* ------------------------------------------------------------------ */
/* Cadangan tanpa kunci API : gofile.io                                */
/* ------------------------------------------------------------------ */

async function uploadGofile(buf, name) {
  const srvRes = await fetch('https://api.gofile.io/servers', {
    headers: { 'user-agent': UA },
    signal: AbortSignal.timeout(30000),
  });
  const srv = await readJson(srvRes);
  const server = srv.json && srv.json.data && srv.json.data.servers && srv.json.data.servers[0] && srv.json.data.servers[0].name;
  if (!server) throw new Error('Server gofile tidak tersedia');

  const form = new FormData();
  form.append('file', new Blob([buf], { type: mimeOf(name) }), name);

  const res = await fetch(`https://${server}.gofile.io/contents/uploadfile`, {
    method: 'POST',
    headers: { 'user-agent': UA },
    body: form,
    signal: AbortSignal.timeout(300000),
  });

  const { json, text } = await readJson(res);
  if (!res.ok || !json || json.status !== 'ok' || !json.data || !json.data.downloadPage) {
    const msg = (json && json.status) || text.slice(0, 200).replace(/\s+/g, ' ').trim();
    throw new Error(`Upload gofile gagal (HTTP ${res.status})${msg ? `: ${msg}` : ''}`);
  }

  return {
    host: 'gofile.io',
    mode: 'mirror',
    id: json.data.code || null,
    url: json.data.downloadPage,
    downloadUrl: json.data.downloadPage,
    expires: null,
  };
}

/* ------------------------------------------------------------------ */
/* Alur utama                                                         */
/* ------------------------------------------------------------------ */

async function uploadFile(filePath, opts = {}) {
  const file = path.resolve(String(filePath || ''));
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    throw new Error(`File tidak ditemukan: ${filePath}`);
  }
  if (!stat.isFile()) throw new Error(`Bukan file: ${filePath}`);
  if (stat.size === 0) throw new Error('File kosong');

  const buf = fs.readFileSync(file);
  const name = path.basename(file);
  const ext = extOf(name);
  const text = looksText(buf);

  const base = {
    website: SITE,
    domain: new URL(SITE).hostname,
    fileName: name,
    extension: ext || null,
    mime: mimeOf(name),
    size: buf.length,
    sizeText: humanSize(buf.length),
    isText: text,
    createdAt: new Date().toISOString(),
  };

  const host = String(opts.host || 'auto').toLowerCase();
  const key = opts.key || process.env.YUDXZ_API_KEY || '';

  let res;
  let note = null;

  if (host === 'yudxzz' || (host === 'auto' && key)) {
    if (!key) throw new Error('Host yudxzz butuh kunci API. Isi --key=KUNCI atau simpan di YUDXZ_API_KEY');
    res = await uploadYudxzz(buf, name, key);
  } else if (host === 'tmpfiles') {
    res = await uploadTmpfiles(buf, name);
  } else if (host === 'gofile') {
    res = await uploadGofile(buf, name);
  } else if (host === 'paste') {
    res = await pasteYudxzz(buf, name, opts.expire);
  } else if (host === 'auto' && text && buf.length <= PASTE_MAX) {
    try {
      res = await pasteYudxzz(buf, name, opts.expire);
    } catch (err) {
      note = `Paste yudxzz gagal (${err.message}), file dikirim ke host publik`;
      res = await uploadTmpfiles(buf, name).catch(() => uploadGofile(buf, name));
    }
  } else {
    // Tanpa kunci API dan bukan teks kecil : pakai host publik tanpa kunci.
    try {
      res = await uploadTmpfiles(buf, name);
    } catch (err) {
      note = err.message;
      res = await uploadGofile(buf, name);
    }
    if (!key) note = note || 'yudxzz /api/upload butuh kunci API, jadi file dikirim ke host publik tanpa kunci';
  }

  return {
    ...base,
    host: res.host,
    mode: res.mode,
    apiKeyUsed: res.mode === 'upload',
    id: res.id,
    url: res.url,
    downloadUrl: res.downloadUrl,
    direct: Boolean(res.downloadUrl && res.downloadUrl !== res.url),
    expires: res.expires,
    note,
  };
}

/* ------------------------------------------------------------------ */
/* CLI                                                                */
/* ------------------------------------------------------------------ */

const HELP = `yudxz.js Scrape By Hady.
About Hady : https://hadinih-dev.vercel.app.
Base URL : ${SITE}

Cara pakai:
  node yudxz.js <file>                 teks <= 200 KB ke paste yudxzz, tanpa kunci API
  node yudxz.js <file> --expire=1d     umur paste: 10m, 1h, 1d, 1w, 1mo, never
  node yudxz.js <file> --key=KUNCI     pakai /api/upload yudxzz (file asli, maks 24 MB)
  node yudxz.js <file> --host=tmpfiles ke tmpfiles.org tanpa kunci API
  node yudxz.js <file> --host=gofile   ke gofile.io tanpa kunci API
  node yudxz.js <file> --raw           cetak URL download saja
  node yudxz.js <file> --json          cetak seluruh JSON

Kunci API juga bisa disimpan di env YUDXZ_API_KEY.`;

function parseArgs(argv) {
  const opts = {};
  let file = null;
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--raw') opts.raw = true;
    else if (arg === '--json') opts.json = true;
    else if (arg.startsWith('--key=')) opts.key = arg.slice(6).trim();
    else if (arg.startsWith('--expire=')) opts.expire = arg.slice(9).trim();
    else if (arg.startsWith('--host=')) opts.host = arg.slice(7).trim();
    else if (arg.startsWith('--')) throw new Error(`Opsi tidak dikenal: ${arg}`);
    else if (file) throw new Error('Hanya satu file per perintah');
    else file = arg;
  }
  return { file, opts };
}

async function main() {
  const { file, opts } = parseArgs(process.argv.slice(2));
  if (opts.help || !file) {
    console.log(HELP);
    process.exit(file ? 0 : 1);
  }

  const result = await uploadFile(file, opts);

  if (opts.raw) {
    console.log(result.downloadUrl || result.url);
    return;
  }

  console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
}

if (require.main === module) {
  main().catch((err) => {
    console.log(JSON.stringify({ status: false, creator: 'Hady', message: err.message }, null, 2));
    process.exit(1);
  });
}

module.exports = { uploadFile, pasteYudxzz, uploadYudxzz, uploadTmpfiles, uploadGofile };
