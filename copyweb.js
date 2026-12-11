/*
 * copyweb.js Scrape By Hady.
 * About Hady : https://hadinih.vercel.app.
 * Base URL : URL dari argumen (contoh : https://spotsaver.net).
 */

'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_BYTES = 40 * 1024 * 1024;

/* ------------------------------------------------------------------ */
/* ZIP writer (tanpa dependensi)                                       */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

function dosTime(date) {
  return {
    time: ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | ((date.getSeconds() >> 1) & 31),
    date: (((date.getFullYear() - 1980) & 127) << 9) | (((date.getMonth() + 1) & 15) << 5) | (date.getDate() & 31),
  };
}

function zipBuffer(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  const stamp = dosTime(new Date());

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8');
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = packed.length < data.length;
    const body = useDeflate ? packed : data;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(useDeflate ? 8 : 0, 8);
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    parts.push(local, name, body);

    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x0800, 8);
    dir.writeUInt16LE(useDeflate ? 8 : 0, 10);
    dir.writeUInt16LE(stamp.time, 12);
    dir.writeUInt16LE(stamp.date, 14);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(body.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt16LE(0, 30);
    dir.writeUInt16LE(0, 32);
    dir.writeUInt16LE(0, 34);
    dir.writeUInt16LE(0, 36);
    dir.writeUInt32LE(0, 38);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, name);

    offset += 30 + name.length + body.length;
  }

  const centralSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...parts, ...central, end]);
}

/* ------------------------------------------------------------------ */
/* Bantu URL                                                           */
/* ------------------------------------------------------------------ */

function safeDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function absolute(ref, base) {
  const raw = String(ref || '')
    .trim()
    .replace(/&amp;/g, '&')
    .replace(/&#0*38;/g, '&')
    .replace(/&#x0*26;/gi, '&');
  if (!raw) return null;
  if (/^(data|blob|mailto|javascript|tel|about):/i.test(raw)) return null;
  if (raw.startsWith('#')) return null;
  const fixed = raw.startsWith('//') ? `https:${raw}` : raw;
  try {
    const url = new URL(fixed, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';

    // Next.js image optimizer: simpan gambar aslinya, bukan tiap ukuran.
    if (/\/_next\/image\/?$/.test(url.pathname) && url.searchParams.get('url')) {
      const inner = absolute(url.searchParams.get('url'), `${url.origin}/`);
      if (inner) return inner;
    }

    return url.href;
  } catch {
    return null;
  }
}

function hashQuery(search) {
  return crypto.createHash('sha1').update(search).digest('hex').slice(0, 6);
}

function pathForUrl(url, origin) {
  const parsed = new URL(url);
  const same = parsed.origin === origin;

  let p = safeDecode(same ? parsed.pathname : `_ext/${parsed.hostname}${parsed.pathname}`);
  p = p.replace(/^\/+/, '');
  if (!p || p.endsWith('/')) p += 'index.html';

  if (parsed.search) {
    const tag = hashQuery(parsed.search);
    p = /^.*\.[^./]+$/.test(p) ? p.replace(/(\.[^./]+)$/, `.${tag}$1`) : `${p}.${tag}`;
  }

  p = p
    .replace(/\\/g, '/')
    .replace(/[<>:"|?*\x00-\x1f]/g, '_')
    .replace(/(^|\/)\.\.(?=\/|$)/g, '$1_')
    .replace(/^\/+/, '');

  return p || 'index.html';
}

function relativeTo(fromPath, toPath) {
  return path.posix.relative(path.posix.dirname(fromPath), toPath) || path.posix.basename(toPath);
}

function slugOf(url) {
  const host = new URL(url).hostname.replace(/^www\./i, '');
  const first = host.split('.')[0].replace(/[^a-z0-9-]/gi, '');
  return first || 'website';
}

/* ------------------------------------------------------------------ */
/* Ambil halaman dan file                                              */
/* ------------------------------------------------------------------ */

function isTextType(type, url) {
  if (/^(text\/|application\/(javascript|json|xml|xhtml\+xml|ecmascript))/i.test(type)) return true;
  if (/image\/svg\+xml/i.test(type)) return true;
  if (/\.(css|m?js|json|svg|html?|txt|map)(\?|$)/i.test(url)) return true;
  return false;
}

async function fetchFile(url) {
  let lastError = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        headers: {
          'user-agent': UA,
          accept: '*/*',
          'accept-language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(45000),
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_BYTES) throw new Error('File terlalu besar');

      const type = res.headers.get('content-type') || '';
      const text = isTextType(type, url) ? buf.toString('utf8') : null;
      return { buf, text, type, finalUrl: res.url || url };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || new Error('Gagal mengunduh');
}

/* ------------------------------------------------------------------ */
/* Temukan file yang dipakai halaman                                   */
/* ------------------------------------------------------------------ */

const SKIP_REL = /(^|\s)(preconnect|dns-prefetch|canonical|alternate|prefetch|prerender)(\s|$)/i;

function scanHtml(html, base) {
  const found = new Map();
  const push = (raw, kind) => {
    const abs = absolute(raw, base);
    if (abs && !found.has(abs)) found.set(abs, kind);
  };

  const tagRe = /<(script|link|img|source|video|audio|track|input)\b[^>]*>/gi;
  let tag;
  while ((tag = tagRe.exec(html))) {
    const block = tag[0];
    const name = tag[1].toLowerCase();

    if (name === 'link') {
      const rel = block.match(/\brel\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
      if (rel && SKIP_REL.test(rel[2] || rel[3] || rel[4] || '')) continue;
    }

    const attrRe = /\b(src|href|poster|data-src)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi;
    let attr;
    while ((attr = attrRe.exec(block))) {
      const raw = attr[3] ?? attr[4] ?? attr[5] ?? '';
      const key = attr[1].toLowerCase();
      if (key === 'href' && name !== 'link') continue;
      const kind = key === 'href' && /\.css(\?|$)/i.test(raw) ? 'css' : 'asset';
      push(raw, kind);
    }

    const srcset = block.match(/\bsrcset\s*=\s*("([^"]*)"|'([^']*)')/i);
    if (srcset) {
      for (const part of (srcset[2] || srcset[3] || '').split(',')) {
        push(part.trim().split(/\s+/)[0], 'asset');
      }
    }
  }

  return [...found.entries()];
}

function scanCss(text, base) {
  const found = new Map();
  const add = (raw, kind) => {
    const abs = absolute(raw, base);
    if (abs && !found.has(abs)) found.set(abs, kind);
  };

  text.replace(/@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\1\s*\)?/gi, (m, q, u) => {
    add(u, 'css');
    return m;
  });

  text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, q, u) => {
    if (!u.trim().startsWith('#')) add(u.trim(), 'asset');
    return m;
  });

  return [...found.entries()];
}

function scanJs(text, base) {
  const found = new Map();
  const add = (raw) => {
    const abs = absolute(raw, base);
    if (abs && new URL(abs).origin === new URL(base).origin && !found.has(abs)) found.set(abs, 'asset');
  };

  const re = /["'`](\/(?:[A-Za-z0-9_@%.\-~]+\/)*[A-Za-z0-9_@%.\-~]+\.(?:m?js|css|json|svg|png|jpe?g|webp|avif|gif|ico|woff2?|ttf|otf|mp4|webm|wasm))(?:\?[^"'`]*)?["'`]/g;
  let hit;
  while ((hit = re.exec(text))) add(hit[1]);
  return [...found.entries()];
}

/* ------------------------------------------------------------------ */
/* Tulis ulang tautan agar menunjuk file lokal                         */
/* ------------------------------------------------------------------ */

function localFor(raw, base, urls) {
  const abs = absolute(raw, base);
  if (!abs) return null;
  return urls.get(abs) || urls.get(abs.replace(/\/$/, '/index.html')) || null;
}

function rewriteCss(text, cssUrl, cssPath, urls) {
  return text
    .replace(/(@import\s+)(['"]?)([^'")\s;]+)\2/gi, (m, head, quote, raw) => {
      const target = localFor(raw, cssUrl, urls);
      return target ? `${head}${quote}${relativeTo(cssPath, target)}${quote}` : m;
    })
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, quote, raw) => {
      const value = raw.trim();
      if (!value || value.startsWith('#')) return m;
      const target = localFor(value, cssUrl, urls);
      return target ? `url("${relativeTo(cssPath, target)}")` : m;
    });
}

function rewriteSrcset(value, base, pagePath, urls) {
  return value
    .split(',')
    .map((part) => {
      const bits = part.trim().split(/\s+/);
      const target = localFor(bits[0], base, urls);
      if (!target) return part.trim();
      return [relativeTo(pagePath, target), ...bits.slice(1)].join(' ').trim();
    })
    .filter(Boolean)
    .join(', ');
}

function rewriteHtml(html, pageUrl, pagePath, urls) {
  const tags = /<(script|link|img|source|video|audio|track|input)\b[^>]*>/gi;

  return html.replace(tags, (block, name) => {
    const tag = name.toLowerCase();
    let out = block;

    out = out.replace(/\b(src|href|poster|data-src)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi, (m, attr, q, dq, sq, bare) => {
      const raw = dq ?? sq ?? bare ?? '';
      if (attr.toLowerCase() === 'href' && tag !== 'link') return m;
      const target = localFor(raw, pageUrl, urls);
      return target ? `${attr}="${relativeTo(pagePath, target)}"` : m;
    });

    if (tag === 'img' || tag === 'source') {
      out = out.replace(/\bsrcset\s*=\s*("([^"]*)"|'([^']*)')/i, (m, q, dq, sq) => {
        return `srcset="${rewriteSrcset(dq ?? sq ?? '', pageUrl, pagePath, urls)}"`;
      });
    }

    return out;
  }).replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (m, css) => {
    const fixed = rewriteCss(css, pageUrl, pagePath, urls);
    return m.replace(css, fixed);
  });
}

/* ------------------------------------------------------------------ */
/* Upload ke tmpfiles.org                                              */
/* ------------------------------------------------------------------ */

function humanSize(bytes) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = Number(bytes) || 0;
  let i = 0;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i++;
  }
  return `${size.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

function titleOf(html) {
  const hit = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!hit) return null;
  const text = hit[1]
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text || null;
}

// File yang biasanya tidak dirujuk halaman, tapi sering ada di root situs.
const PROBE_PATHS = [
  'package.json',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'tsconfig.json',
  'next.config.js',
  'vite.config.js',
  'composer.json',
  'manifest.json',
  'manifest.webmanifest',
  'site.webmanifest',
  'browserconfig.xml',
  'robots.txt',
  'sitemap.xml',
  'sitemap_index.xml',
  'humans.txt',
  'ads.txt',
  'security.txt',
  '.well-known/security.txt',
  'sw.js',
  'service-worker.js',
];

async function uploadTmpfiles(buf, filename) {
  const form = new FormData();
  form.append('file', new Blob([buf], { type: 'application/zip' }), filename);

  const res = await fetch('https://tmpfiles.org/api/v1/upload', {
    method: 'POST',
    body: form,
    headers: { 'user-agent': UA },
    signal: AbortSignal.timeout(180000),
  });

  const body = await res.text();
  let json = null;
  try {
    json = JSON.parse(body);
  } catch {
    json = null;
  }

  if (!res.ok || !json || json.status !== 'success' || !json.data || !json.data.url) {
    const detail = json && json.message ? json.message : body.slice(0, 200).replace(/\s+/g, ' ').trim();
    throw new Error(`Upload tmpfiles gagal (HTTP ${res.status})${detail ? `: ${detail}` : ''}`);
  }

  const pageUrl = String(json.data.url);

  // Link /dl/ tanpa tanda tangan hanya redirect ke halaman. Ambil link
  // langsung yang sudah ditandatangani dari halaman itu.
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
    downloadUrl = pageUrl.includes('://tmpfiles.org/dl/')
      ? pageUrl
      : pageUrl.replace('://tmpfiles.org/', '://tmpfiles.org/dl/');
  }

  return { pageUrl, downloadUrl };
}

/* ------------------------------------------------------------------ */
/* Alur utama                                                          */
/* ------------------------------------------------------------------ */

/**
 * Salin satu halaman beserta HTML, JS, CSS, gambar dan font.
 * Bila opts.upload tidak false, ZIP diunggah ke tmpfiles.org dan file lokal dihapus.
 * @param {string} input URL halaman
 * @param {{ max?: number, name?: string, out?: string, scanJs?: boolean, upload?: boolean, probe?: boolean, keep?: boolean }} [opts]
 */
async function scrape(input, opts = {}) {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('URL kosong');

  const start = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  const page = await fetchFile(start.href);

  if (!page.text) throw new Error('Halaman bukan HTML');

  const finalUrl = page.finalUrl;
  const origin = new URL(finalUrl).origin;
  const pagePath = 'index.html';

  const max = Number(opts.max) > 0 ? Number(opts.max) : 300;
  const files = new Map(); // path -> { data, text, url, kind }
  const urls = new Map(); // absolute url -> path
  const used = new Set([pagePath]);
  const queue = [];
  const failed = [];

  files.set(pagePath, { data: page.buf, text: page.text, url: finalUrl, kind: 'html' });
  urls.set(finalUrl, pagePath);

  const add = (rawUrl, kind, base) => {
    const abs = absolute(rawUrl, base || finalUrl);
    if (!abs) return null;
    if (urls.has(abs)) return urls.get(abs);
    if (files.size >= max) return null;

    let candidate = pathForUrl(abs, origin);
    let index = 1;
    while (used.has(candidate)) {
      candidate = /^.*\.[^./]+$/.test(candidate)
        ? candidate.replace(/(\.[^./]+)$/, `-${index}$1`)
        : `${candidate}-${index}`;
      index++;
    }

    used.add(candidate);
    urls.set(abs, candidate);
    queue.push({ url: abs, path: candidate, kind: kind || 'asset' });
    return candidate;
  };

  for (const [url, kind] of scanHtml(page.text, finalUrl)) add(url, kind, finalUrl);

  while (queue.length) {
    const batch = queue.splice(0, 8);

    await Promise.all(batch.map(async (item) => {
      try {
        const got = await fetchFile(item.url);
        files.set(item.path, { data: got.buf, text: got.text, url: item.url, kind: item.kind });

        if (item.kind === 'css' || /\.css(\?|$)/i.test(item.url)) {
          if (got.text) for (const [u, k] of scanCss(got.text, item.url)) add(u, k, item.url);
        }

        if (opts.scanJs !== false && /\.m?js(\?|$)/i.test(item.url) && got.text) {
          for (const [u, k] of scanJs(got.text, item.url)) add(u, k, item.url);
        }
      } catch (err) {
        failed.push({ url: item.url, error: err.message });
      }
    }));
  }

  // Coba file root yang tidak dirujuk halaman (package.json, robots.txt, dll).
  const probed = [];
  if (opts.probe !== false) {
    for (const rel of PROBE_PATHS) {
      const abs = absolute(rel, `${origin}/`);
      if (!abs || urls.has(abs)) continue;

      try {
        const got = await fetchFile(abs);

        // Banyak situs membalas 200 dengan halaman HTML untuk path yang tidak ada.
        // Lewati hasil seperti itu agar ZIP tidak berisi salinan index.html.
        const head = (got.text || '').trimStart().slice(0, 300).toLowerCase();
        if (/text\/html/i.test(got.type) || head.startsWith('<!doctype html') || head.startsWith('<html')) continue;

        let name = pathForUrl(abs, origin);
        let index = 1;
        while (used.has(name)) {
          name = /\./.test(name) ? name.replace(/\.([^./]+)$/, `-${index}.$1`) : `${name}-${index}`;
          index++;
        }
        used.add(name);
        urls.set(abs, name);
        files.set(name, { data: got.buf, text: got.text, url: abs, kind: 'extra' });
        probed.push(name);
      } catch {
        // Tidak ada di situs ini, lewati.
      }
    }
  }

  // Tulis ulang CSS lebih dulu, lalu HTML.
  for (const [filePath, entry] of files) {
    if (!entry.text) continue;
    if (entry.kind === 'css' || /\.css$/i.test(filePath)) {
      entry.data = Buffer.from(rewriteCss(entry.text, entry.url, filePath, urls), 'utf8');
    }
  }

  const html = rewriteHtml(page.text, finalUrl, pagePath, urls);
  files.set(pagePath, { ...files.get(pagePath), data: Buffer.from(html, 'utf8'), text: html });

  const title = titleOf(page.text);

  const entries = [...files.entries()]
    .filter(([, entry]) => entry.data && entry.data.length)
    .map(([name, entry]) => ({ name, data: entry.data }))
    .sort((a, b) => a.name.localeCompare(b.name));

  if (!entries.length) throw new Error('Tidak ada file yang bisa disimpan');

  const base = slugOf(finalUrl);
  const zipName = typeof opts.name === 'string' && opts.name.trim()
    ? (opts.name.trim().endsWith('.zip') ? opts.name.trim() : `${opts.name.trim()}.zip`)
    : `${base}-clone.zip`;

  const outPath = path.resolve(opts.out ? path.dirname(path.resolve(opts.out)) : process.cwd(), opts.out ? path.basename(path.resolve(opts.out)) : zipName);
  const zip = zipBuffer(entries);
  const size = zip.length;
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, zip);

  const list = [...files.keys()].sort();
  const counts = { html: 0, css: 0, js: 0, image: 0, font: 0, other: 0 };
  for (const name of list) {
    if (/\.html?$/i.test(name)) counts.html++;
    else if (/\.css$/i.test(name)) counts.css++;
    else if (/\.m?js$/i.test(name)) counts.js++;
    else if (/\.(png|jpe?g|gif|webp|avif|svg|ico|bmp)$/i.test(name)) counts.image++;
    else if (/\.(woff2?|ttf|otf|eot)$/i.test(name)) counts.font++;
    else counts.other++;
  }

  let uploaded = null;
  let uploadError = null;
  if (opts.upload !== false) {
    try {
      uploaded = await uploadTmpfiles(zip, zipName);
    } catch (err) {
      uploadError = err.message;
    }
  }

  // ZIP hanya disimpan di disk bila diminta (--keep) atau upload gagal.
  const keepFile = opts.keep === true || opts.upload === false || !uploaded;
  if (!keepFile) {
    try {
      fs.unlinkSync(outPath);
    } catch {
      // abaikan
    }
  }

  const result = {
    website: finalUrl,
    domain: new URL(finalUrl).hostname,
    ...(title ? { title } : {}),
    name: zipName,
    size,
    sizeText: humanSize(size),
    downloadUrl: uploaded ? uploaded.downloadUrl : null,
    pageUrl: uploaded ? uploaded.pageUrl : null,
    file: keepFile ? outPath : null,
    storedLocally: keepFile,
    total: entries.length,
    counts,
    files: list,
    ...(probed.length ? { probed } : {}),
    upload: uploaded
      ? {
        host: 'tmpfiles.org',
        downloadUrl: uploaded.downloadUrl,
        pageUrl: uploaded.pageUrl,
        expiresIn: '60 menit',
        note: 'link downloadUrl bertanda tangan bisa kedaluwarsa cepat; pakai pageUrl bila downloadUrl gagal',
        uploadedAt: new Date().toISOString(),
      }
      : { host: 'tmpfiles.org', status: 'gagal', error: uploadError },
    ...(failed.length ? { failed, failedCount: failed.length } : {}),
  };

  return result;
}

module.exports = { scrape, zipBuffer, pathForUrl, scanHtml, scanCss, scanJs, rewriteHtml, rewriteCss, slugOf, uploadTmpfiles, humanSize };

if (require.main === module) {
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith('--'));
  const input = args.find((a) => !a.startsWith('--')) || '';
  const flag = (name) => flags.find((f) => f.startsWith(`--${name}=`))?.split('=').slice(1).join('=');

  if (!input) {
    console.log(JSON.stringify({
      status: false,
      creator: 'Hady',
      message: 'Cara pakai: node copyweb.js <url> [--max=300] [--name=hasil.zip] [--out=path.zip] [--no-js] [--no-probe] [--no-upload] [--keep]',
    }, null, 2));
    process.exit(1);
  }

  scrape(input, {
    max: flag('max') ? Number(flag('max')) : undefined,
    name: flag('name') || undefined,
    out: flag('out') || undefined,
    scanJs: !flags.includes('--no-js'),
    probe: !flags.includes('--no-probe'),
    upload: !flags.includes('--no-upload'),
    keep: flags.includes('--keep'),
  })
    .then((result) => {
      console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
    })
    .catch((err) => {
      console.log(JSON.stringify({ status: false, creator: 'Hady', message: err.message }, null, 2));
      process.exit(1);
    });
}/*
 * copyweb.js Scrape By Hady.
 * About Hady : https://hadinih.vercel.app.
 * Base URL : URL dari argumen (contoh : https://spotsaver.net).
 */

'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_BYTES = 40 * 1024 * 1024;

/* ------------------------------------------------------------------ */
/* ZIP writer (tanpa dependensi)                                       */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

function dosTime(date) {
  return {
    time: ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | ((date.getSeconds() >> 1) & 31),
    date: (((date.getFullYear() - 1980) & 127) << 9) | (((date.getMonth() + 1) & 15) << 5) | (date.getDate() & 31),
  };
}

function zipBuffer(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  const stamp = dosTime(new Date());

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8');
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = packed.length < data.length;
    const body = useDeflate ? packed : data;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(useDeflate ? 8 : 0, 8);
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);

    parts.push(local, name, body);

    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x0800, 8);
    dir.writeUInt16LE(useDeflate ? 8 : 0, 10);
    dir.writeUInt16LE(stamp.time, 12);
    dir.writeUInt16LE(stamp.date, 14);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(body.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt16LE(0, 30);
    dir.writeUInt16LE(0, 32);
    dir.writeUInt16LE(0, 34);
    dir.writeUInt16LE(0, 36);
    dir.writeUInt32LE(0, 38);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, name);

    offset += 30 + name.length + body.length;
  }

  const centralSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...parts, ...central, end]);
}

/* ------------------------------------------------------------------ */
/* Bantu URL                                                           */
/* ------------------------------------------------------------------ */

function safeDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function absolute(ref, base) {
  const raw = String(ref || '')
    .trim()
    .replace(/&amp;/g, '&')
    .replace(/&#0*38;/g, '&')
    .replace(/&#x0*26;/gi, '&');
  if (!raw) return null;
  if (/^(data|blob|mailto|javascript|tel|about):/i.test(raw)) return null;
  if (raw.startsWith('#')) return null;
  const fixed = raw.startsWith('//') ? `https:${raw}` : raw;
  try {
    const url = new URL(fixed, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';

    // Next.js image optimizer: simpan gambar aslinya, bukan tiap ukuran.
    if (/\/_next\/image\/?$/.test(url.pathname) && url.searchParams.get('url')) {
      const inner = absolute(url.searchParams.get('url'), `${url.origin}/`);
      if (inner) return inner;
    }

    return url.href;
  } catch {
    return null;
  }
}

function hashQuery(search) {
  return crypto.createHash('sha1').update(search).digest('hex').slice(0, 6);
}

function pathForUrl(url, origin) {
  const parsed = new URL(url);
  const same = parsed.origin === origin;

  let p = safeDecode(same ? parsed.pathname : `_ext/${parsed.hostname}${parsed.pathname}`);
  p = p.replace(/^\/+/, '');
  if (!p || p.endsWith('/')) p += 'index.html';

  if (parsed.search) {
    const tag = hashQuery(parsed.search);
    p = /^.*\.[^./]+$/.test(p) ? p.replace(/(\.[^./]+)$/, `.${tag}$1`) : `${p}.${tag}`;
  }

  p = p
    .replace(/\\/g, '/')
    .replace(/[<>:"|?*\x00-\x1f]/g, '_')
    .replace(/(^|\/)\.\.(?=\/|$)/g, '$1_')
    .replace(/^\/+/, '');

  return p || 'index.html';
}

function relativeTo(fromPath, toPath) {
  return path.posix.relative(path.posix.dirname(fromPath), toPath) || path.posix.basename(toPath);
}

function slugOf(url) {
  const host = new URL(url).hostname.replace(/^www\./i, '');
  const first = host.split('.')[0].replace(/[^a-z0-9-]/gi, '');
  return first || 'website';
}

/* ------------------------------------------------------------------ */
/* Ambil halaman dan file                                              */
/* ------------------------------------------------------------------ */

function isTextType(type, url) {
  if (/^(text\/|application\/(javascript|json|xml|xhtml\+xml|ecmascript))/i.test(type)) return true;
  if (/image\/svg\+xml/i.test(type)) return true;
  if (/\.(css|m?js|json|svg|html?|txt|map)(\?|$)/i.test(url)) return true;
  return false;
}

async function fetchFile(url) {
  let lastError = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        headers: {
          'user-agent': UA,
          accept: '*/*',
          'accept-language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(45000),
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_BYTES) throw new Error('File terlalu besar');

      const type = res.headers.get('content-type') || '';
      const text = isTextType(type, url) ? buf.toString('utf8') : null;
      return { buf, text, type, finalUrl: res.url || url };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || new Error('Gagal mengunduh');
}

/* ------------------------------------------------------------------ */
/* Temukan file yang dipakai halaman                                   */
/* ------------------------------------------------------------------ */

const SKIP_REL = /(^|\s)(preconnect|dns-prefetch|canonical|alternate|prefetch|prerender)(\s|$)/i;

function scanHtml(html, base) {
  const found = new Map();
  const push = (raw, kind) => {
    const abs = absolute(raw, base);
    if (abs && !found.has(abs)) found.set(abs, kind);
  };

  const tagRe = /<(script|link|img|source|video|audio|track|input)\b[^>]*>/gi;
  let tag;
  while ((tag = tagRe.exec(html))) {
    const block = tag[0];
    const name = tag[1].toLowerCase();

    if (name === 'link') {
      const rel = block.match(/\brel\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
      if (rel && SKIP_REL.test(rel[2] || rel[3] || rel[4] || '')) continue;
    }

    const attrRe = /\b(src|href|poster|data-src)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi;
    let attr;
    while ((attr = attrRe.exec(block))) {
      const raw = attr[3] ?? attr[4] ?? attr[5] ?? '';
      const key = attr[1].toLowerCase();
      if (key === 'href' && name !== 'link') continue;
      const kind = key === 'href' && /\.css(\?|$)/i.test(raw) ? 'css' : 'asset';
      push(raw, kind);
    }

    const srcset = block.match(/\bsrcset\s*=\s*("([^"]*)"|'([^']*)')/i);
    if (srcset) {
      for (const part of (srcset[2] || srcset[3] || '').split(',')) {
        push(part.trim().split(/\s+/)[0], 'asset');
      }
    }
  }

  return [...found.entries()];
}

function scanCss(text, base) {
  const found = new Map();
  const add = (raw, kind) => {
    const abs = absolute(raw, base);
    if (abs && !found.has(abs)) found.set(abs, kind);
  };

  text.replace(/@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\1\s*\)?/gi, (m, q, u) => {
    add(u, 'css');
    return m;
  });

  text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, q, u) => {
    if (!u.trim().startsWith('#')) add(u.trim(), 'asset');
    return m;
  });

  return [...found.entries()];
}

function scanJs(text, base) {
  const found = new Map();
  const add = (raw) => {
    const abs = absolute(raw, base);
    if (abs && new URL(abs).origin === new URL(base).origin && !found.has(abs)) found.set(abs, 'asset');
  };

  const re = /["'`](\/(?:[A-Za-z0-9_@%.\-~]+\/)*[A-Za-z0-9_@%.\-~]+\.(?:m?js|css|json|svg|png|jpe?g|webp|avif|gif|ico|woff2?|ttf|otf|mp4|webm|wasm))(?:\?[^"'`]*)?["'`]/g;
  let hit;
  while ((hit = re.exec(text))) add(hit[1]);
  return [...found.entries()];
}

/* ------------------------------------------------------------------ */
/* Tulis ulang tautan agar menunjuk file lokal                         */
/* ------------------------------------------------------------------ */

function localFor(raw, base, urls) {
  const abs = absolute(raw, base);
  if (!abs) return null;
  return urls.get(abs) || urls.get(abs.replace(/\/$/, '/index.html')) || null;
}

function rewriteCss(text, cssUrl, cssPath, urls) {
  return text
    .replace(/(@import\s+)(['"]?)([^'")\s;]+)\2/gi, (m, head, quote, raw) => {
      const target = localFor(raw, cssUrl, urls);
      return target ? `${head}${quote}${relativeTo(cssPath, target)}${quote}` : m;
    })
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, quote, raw) => {
      const value = raw.trim();
      if (!value || value.startsWith('#')) return m;
      const target = localFor(value, cssUrl, urls);
      return target ? `url("${relativeTo(cssPath, target)}")` : m;
    });
}

function rewriteSrcset(value, base, pagePath, urls) {
  return value
    .split(',')
    .map((part) => {
      const bits = part.trim().split(/\s+/);
      const target = localFor(bits[0], base, urls);
      if (!target) return part.trim();
      return [relativeTo(pagePath, target), ...bits.slice(1)].join(' ').trim();
    })
    .filter(Boolean)
    .join(', ');
}

function rewriteHtml(html, pageUrl, pagePath, urls) {
  const tags = /<(script|link|img|source|video|audio|track|input)\b[^>]*>/gi;

  return html.replace(tags, (block, name) => {
    const tag = name.toLowerCase();
    let out = block;

    out = out.replace(/\b(src|href|poster|data-src)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi, (m, attr, q, dq, sq, bare) => {
      const raw = dq ?? sq ?? bare ?? '';
      if (attr.toLowerCase() === 'href' && tag !== 'link') return m;
      const target = localFor(raw, pageUrl, urls);
      return target ? `${attr}="${relativeTo(pagePath, target)}"` : m;
    });

    if (tag === 'img' || tag === 'source') {
      out = out.replace(/\bsrcset\s*=\s*("([^"]*)"|'([^']*)')/i, (m, q, dq, sq) => {
        return `srcset="${rewriteSrcset(dq ?? sq ?? '', pageUrl, pagePath, urls)}"`;
      });
    }

    return out;
  }).replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (m, css) => {
    const fixed = rewriteCss(css, pageUrl, pagePath, urls);
    return m.replace(css, fixed);
  });
}

/* ------------------------------------------------------------------ */
/* Upload ke tmpfiles.org                                              */
/* ------------------------------------------------------------------ */

function humanSize(bytes) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = Number(bytes) || 0;
  let i = 0;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i++;
  }
  return `${size.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

function titleOf(html) {
  const hit = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!hit) return null;
  const text = hit[1]
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text || null;
}

// File yang biasanya tidak dirujuk halaman, tapi sering ada di root situs.
const PROBE_PATHS = [
  'package.json',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'tsconfig.json',
  'next.config.js',
  'vite.config.js',
  'composer.json',
  'manifest.json',
  'manifest.webmanifest',
  'site.webmanifest',
  'browserconfig.xml',
  'robots.txt',
  'sitemap.xml',
  'sitemap_index.xml',
  'humans.txt',
  'ads.txt',
  'security.txt',
  '.well-known/security.txt',
  'sw.js',
  'service-worker.js',
];

async function uploadTmpfiles(buf, filename) {
  const form = new FormData();
  form.append('file', new Blob([buf], { type: 'application/zip' }), filename);

  const res = await fetch('https://tmpfiles.org/api/v1/upload', {
    method: 'POST',
    body: form,
    headers: { 'user-agent': UA },
    signal: AbortSignal.timeout(180000),
  });

  const body = await res.text();
  let json = null;
  try {
    json = JSON.parse(body);
  } catch {
    json = null;
  }

  if (!res.ok || !json || json.status !== 'success' || !json.data || !json.data.url) {
    const detail = json && json.message ? json.message : body.slice(0, 200).replace(/\s+/g, ' ').trim();
    throw new Error(`Upload tmpfiles gagal (HTTP ${res.status})${detail ? `: ${detail}` : ''}`);
  }

  const pageUrl = String(json.data.url);

  // Link /dl/ tanpa tanda tangan hanya redirect ke halaman. Ambil link
  // langsung yang sudah ditandatangani dari halaman itu.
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
    downloadUrl = pageUrl.includes('://tmpfiles.org/dl/')
      ? pageUrl
      : pageUrl.replace('://tmpfiles.org/', '://tmpfiles.org/dl/');
  }

  return { pageUrl, downloadUrl };
}

/* ------------------------------------------------------------------ */
/* Alur utama                                                          */
/* ------------------------------------------------------------------ */

/**
 * Salin satu halaman beserta HTML, JS, CSS, gambar dan font.
 * Bila opts.upload tidak false, ZIP diunggah ke tmpfiles.org dan file lokal dihapus.
 * @param {string} input URL halaman
 * @param {{ max?: number, name?: string, out?: string, scanJs?: boolean, upload?: boolean, probe?: boolean, keep?: boolean }} [opts]
 */
async function scrape(input, opts = {}) {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('URL kosong');

  const start = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  const page = await fetchFile(start.href);

  if (!page.text) throw new Error('Halaman bukan HTML');

  const finalUrl = page.finalUrl;
  const origin = new URL(finalUrl).origin;
  const pagePath = 'index.html';

  const max = Number(opts.max) > 0 ? Number(opts.max) : 300;
  const files = new Map(); // path -> { data, text, url, kind }
  const urls = new Map(); // absolute url -> path
  const used = new Set([pagePath]);
  const queue = [];
  const failed = [];

  files.set(pagePath, { data: page.buf, text: page.text, url: finalUrl, kind: 'html' });
  urls.set(finalUrl, pagePath);

  const add = (rawUrl, kind, base) => {
    const abs = absolute(rawUrl, base || finalUrl);
    if (!abs) return null;
    if (urls.has(abs)) return urls.get(abs);
    if (files.size >= max) return null;

    let candidate = pathForUrl(abs, origin);
    let index = 1;
    while (used.has(candidate)) {
      candidate = /^.*\.[^./]+$/.test(candidate)
        ? candidate.replace(/(\.[^./]+)$/, `-${index}$1`)
        : `${candidate}-${index}`;
      index++;
    }

    used.add(candidate);
    urls.set(abs, candidate);
    queue.push({ url: abs, path: candidate, kind: kind || 'asset' });
    return candidate;
  };

  for (const [url, kind] of scanHtml(page.text, finalUrl)) add(url, kind, finalUrl);

  while (queue.length) {
    const batch = queue.splice(0, 8);

    await Promise.all(batch.map(async (item) => {
      try {
        const got = await fetchFile(item.url);
        files.set(item.path, { data: got.buf, text: got.text, url: item.url, kind: item.kind });

        if (item.kind === 'css' || /\.css(\?|$)/i.test(item.url)) {
          if (got.text) for (const [u, k] of scanCss(got.text, item.url)) add(u, k, item.url);
        }

        if (opts.scanJs !== false && /\.m?js(\?|$)/i.test(item.url) && got.text) {
          for (const [u, k] of scanJs(got.text, item.url)) add(u, k, item.url);
        }
      } catch (err) {
        failed.push({ url: item.url, error: err.message });
      }
    }));
  }

  // Coba file root yang tidak dirujuk halaman (package.json, robots.txt, dll).
  const probed = [];
  if (opts.probe !== false) {
    for (const rel of PROBE_PATHS) {
      const abs = absolute(rel, `${origin}/`);
      if (!abs || urls.has(abs)) continue;

      try {
        const got = await fetchFile(abs);

        // Banyak situs membalas 200 dengan halaman HTML untuk path yang tidak ada.
        // Lewati hasil seperti itu agar ZIP tidak berisi salinan index.html.
        const head = (got.text || '').trimStart().slice(0, 300).toLowerCase();
        if (/text\/html/i.test(got.type) || head.startsWith('<!doctype html') || head.startsWith('<html')) continue;

        let name = pathForUrl(abs, origin);
        let index = 1;
        while (used.has(name)) {
          name = /\./.test(name) ? name.replace(/\.([^./]+)$/, `-${index}.$1`) : `${name}-${index}`;
          index++;
        }
        used.add(name);
        urls.set(abs, name);
        files.set(name, { data: got.buf, text: got.text, url: abs, kind: 'extra' });
        probed.push(name);
      } catch {
        // Tidak ada di situs ini, lewati.
      }
    }
  }

  // Tulis ulang CSS lebih dulu, lalu HTML.
  for (const [filePath, entry] of files) {
    if (!entry.text) continue;
    if (entry.kind === 'css' || /\.css$/i.test(filePath)) {
      entry.data = Buffer.from(rewriteCss(entry.text, entry.url, filePath, urls), 'utf8');
    }
  }

  const html = rewriteHtml(page.text, finalUrl, pagePath, urls);
  files.set(pagePath, { ...files.get(pagePath), data: Buffer.from(html, 'utf8'), text: html });

  const title = titleOf(page.text);

  const entries = [...files.entries()]
    .filter(([, entry]) => entry.data && entry.data.length)
    .map(([name, entry]) => ({ name, data: entry.data }))
    .sort((a, b) => a.name.localeCompare(b.name));

  if (!entries.length) throw new Error('Tidak ada file yang bisa disimpan');

  const base = slugOf(finalUrl);
  const zipName = typeof opts.name === 'string' && opts.name.trim()
    ? (opts.name.trim().endsWith('.zip') ? opts.name.trim() : `${opts.name.trim()}.zip`)
    : `${base}-clone.zip`;

  const outPath = path.resolve(opts.out ? path.dirname(path.resolve(opts.out)) : process.cwd(), opts.out ? path.basename(path.resolve(opts.out)) : zipName);
  const zip = zipBuffer(entries);
  const size = zip.length;
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, zip);

  const list = [...files.keys()].sort();
  const counts = { html: 0, css: 0, js: 0, image: 0, font: 0, other: 0 };
  for (const name of list) {
    if (/\.html?$/i.test(name)) counts.html++;
    else if (/\.css$/i.test(name)) counts.css++;
    else if (/\.m?js$/i.test(name)) counts.js++;
    else if (/\.(png|jpe?g|gif|webp|avif|svg|ico|bmp)$/i.test(name)) counts.image++;
    else if (/\.(woff2?|ttf|otf|eot)$/i.test(name)) counts.font++;
    else counts.other++;
  }

  let uploaded = null;
  let uploadError = null;
  if (opts.upload !== false) {
    try {
      uploaded = await uploadTmpfiles(zip, zipName);
    } catch (err) {
      uploadError = err.message;
    }
  }

  // ZIP hanya disimpan di disk bila diminta (--keep) atau upload gagal.
  const keepFile = opts.keep === true || opts.upload === false || !uploaded;
  if (!keepFile) {
    try {
      fs.unlinkSync(outPath);
    } catch {
      // abaikan
    }
  }

  const result = {
    website: finalUrl,
    domain: new URL(finalUrl).hostname,
    ...(title ? { title } : {}),
    name: zipName,
    size,
    sizeText: humanSize(size),
    downloadUrl: uploaded ? uploaded.downloadUrl : null,
    pageUrl: uploaded ? uploaded.pageUrl : null,
    file: keepFile ? outPath : null,
    storedLocally: keepFile,
    total: entries.length,
    counts,
    files: list,
    ...(probed.length ? { probed } : {}),
    upload: uploaded
      ? {
        host: 'tmpfiles.org',
        downloadUrl: uploaded.downloadUrl,
        pageUrl: uploaded.pageUrl,
        expiresIn: '60 menit',
        note: 'link downloadUrl bertanda tangan bisa kedaluwarsa cepat; pakai pageUrl bila downloadUrl gagal',
        uploadedAt: new Date().toISOString(),
      }
      : { host: 'tmpfiles.org', status: 'gagal', error: uploadError },
    ...(failed.length ? { failed, failedCount: failed.length } : {}),
  };

  return result;
}

module.exports = { scrape, zipBuffer, pathForUrl, scanHtml, scanCss, scanJs, rewriteHtml, rewriteCss, slugOf, uploadTmpfiles, humanSize };

if (require.main === module) {
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith('--'));
  const input = args.find((a) => !a.startsWith('--')) || '';
  const flag = (name) => flags.find((f) => f.startsWith(`--${name}=`))?.split('=').slice(1).join('=');

  if (!input) {
    console.log(JSON.stringify({
      status: false,
      creator: 'Hady',
      message: 'Cara pakai: node copyweb.js <url> [--max=300] [--name=hasil.zip] [--out=path.zip] [--no-js] [--no-probe] [--no-upload] [--keep]',
    }, null, 2));
    process.exit(1);
  }

  scrape(input, {
    max: flag('max') ? Number(flag('max')) : undefined,
    name: flag('name') || undefined,
    out: flag('out') || undefined,
    scanJs: !flags.includes('--no-js'),
    probe: !flags.includes('--no-probe'),
    upload: !flags.includes('--no-upload'),
    keep: flags.includes('--keep'),
  })
    .then((result) => {
      console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
    })
    .catch((err) => {
      console.log(JSON.stringify({ status: false, creator: 'Hady', message: err.message }, null, 2));
      process.exit(1);
    });
}