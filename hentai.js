#!/usr/bin/env node
/* hentai.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://nontonhentai.org
 */

'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const zlib = require('zlib');

const BASE_URL = 'https://nontonhentai.org';
const TMPFILES_API = 'https://tmpfiles.org/api/v1/upload';
const TMP_DIR = path.join(process.cwd(), 'tmp', 'hentai');
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const USAGE = `hentai.js - Scraper nontonhentai.org

Penggunaan:
  node hentai.js search "keyword" [--page N]
  node hentai.js genre "genre" [--page N]
  node hentai.js uncensored [--page N]
  node hentai.js download "url" [--ep N] [--max-mb N] [--keep]

Opsi:
  --page N     Halaman hasil. Default 1.
  --ep N       Unduh 1 episode saja. Untuk URL series.
  --max-mb N   Ukuran maksimal 1 file sebelum dipecah. Default 95.
  --keep       Simpan file video di tmp/hentai.

Contoh:
  node hentai.js search "Anime"
  node hentai.js search "Anime" --page 1
  node hentai.js genre 3d-hentai
  node hentai.js genre 3d-hentai --page 2
  node hentai.js uncensored
  node hentai.js uncensored --page 3
  node hentai.js download "https://nontonhentai.org/series/mahou-shoujo-ai-san-the-anime-uncensored/"
  node hentai.js download "https://nontonhentai.org/series/mahou-shoujo-ai-san-the-anime-uncensored/" --ep 1
  node hentai.js download "https://nontonhentai.org/mahou-shoujo-ai-san-the-anime-uncensored-episode-1-subtitle-indonesia/"

Catatan:
  - Pencarian situs hanya 1 halaman (9 hasil), --page tidak menambah hasil.
  - Hasil unduhan diunggah ke tmpfiles.org (maksimal 100 MB per file).
  - File lebih besar dari --max-mb dipecah menjadi beberapa part.`;

/* ------------------------------ helper ------------------------------ */

function fail(message) {
  return { status: false, creator: 'Hady', result: null, message };
}

function decodeEntities(input = '') {
  const named = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    hellip: '…',
    mdash: '—',
    ndash: '–',
    rsquo: '’',
    lsquo: '‘',
    ldquo: '“',
    rdquo: '”'
  };
  return String(input).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, key) => {
    if (key[0] === '#') {
      const code = key[1] === 'x' || key[1] === 'X' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return named[key] !== undefined ? named[key] : match;
  });
}

function cleanText(input = '') {
  return decodeEntities(String(input))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugOf(url = '') {
  return String(url).replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop() || '';
}

function safeName(input = '') {
  return (
    String(input)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 60)
      .replace(/^-+|-+$/g, '') || 'video'
  );
}

function hms(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function sizeText(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024 * 1024) return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

const dnsCache = new Map();

/* DNS lokal diblokir ISP (mengembalikan halaman blokir), jadi resolve via DoH. */
async function resolveHost(hostname) {
  const key = String(hostname || '').toLowerCase();
  if (!key || dnsCache.has(key)) return dnsCache.get(key) || null;
  let ip = null;
  const dohServers = ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve'];
  for (const doh of dohServers) {
    try {
      const res = await request(`${doh}?name=${encodeURIComponent(key)}&type=A`, {
        headers: { accept: 'application/dns-json' },
        timeout: 6000,
        redirects: 3,
        skipResolve: true
      });
      if (res.status !== 200) continue;
      const json = JSON.parse(res.buffer.toString('utf8'));
      const hit = (json.Answer || []).find(
        (answer) => answer && answer.type === 1 && /^\d{1,3}(\.\d{1,3}){3}$/.test(String(answer.data))
      );
      if (hit) {
        ip = String(hit.data);
        break;
      }
    } catch (_) {
      /* coba DoH berikutnya */
    }
  }
  dnsCache.set(key, ip);
  return ip;
}

async function request(url, options = {}) {
  let target;
  try {
    target = new URL(url);
  } catch (_) {
    throw new Error(`URL tidak valid: ${url}`);
  }
  let ip = null;
  if (target.protocol === 'https:' && !options.skipResolve) ip = await resolveHost(target.hostname);
  return new Promise((resolve, reject) => {
    const redirectLeft = options.redirects === undefined ? 5 : options.redirects;
    const mod = target.protocol === 'http:' ? http : https;
    const headers = { 'accept-encoding': 'gzip, deflate, br', ...(options.headers || {}) };
    const parts = options.body ? (Array.isArray(options.body) ? options.body : [options.body]) : null;
    if (parts) headers['content-length'] = parts.reduce((sum, part) => sum + part.length, 0);

    const requestOptions = { method: options.method || 'GET', headers };
    if (ip) {
      /* SNI + Host tetap domain asli, hanya IP yang diganti */
      headers.host = target.host;
      requestOptions.hostname = ip;
      requestOptions.port = target.port || 443;
      requestOptions.path = `${target.pathname}${target.search}`;
      requestOptions.servername = target.hostname;
    }
    const req = ip
      ? mod.request(requestOptions, (res) => handleResponse(res))
      : mod.request(target, requestOptions, (res) => handleResponse(res));

    function handleResponse(res) {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && redirectLeft > 0) {
        res.resume();
        const next = new URL(res.headers.location, url).href;
        const keepBody = status === 307 || status === 308;
        request(next, {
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
    }
    req.setTimeout(options.timeout || 60000, () => {
      req.destroy(new Error('ETIMEDOUT'));
    });
    req.on('error', reject);
    if (parts) parts.forEach((part) => req.write(part));
    req.end();
  });
}

function netMessage(err) {
  const cause = err && err.cause ? err.cause : err;
  const code = (cause && (cause.code || cause.errno)) || '';
  const message = (cause && cause.message) || (err && err.message) || 'unknown';
  return code ? `${code}: ${message}` : message;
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

async function get(url, options = {}) {
  const headers = {
    'user-agent': UA,
    'accept-language': 'id,en;q=0.9',
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
  };
  if (options.referer) headers.referer = options.referer;
  let res;
  try {
    res = await requestWithRetry(url, { headers, timeout: options.timeout || 45000 });
  } catch (err) {
    throw new Error(`Koneksi ke situs gagal (${netMessage(err)}). Cek internet atau DNS lalu coba lagi.`);
  }
  return { status: res.status, url: res.url, html: res.buffer.toString('utf8') };
}

function pageTitle(html, fallback = '') {
  const h1 = html.match(/<h1[^>]*class="entry-title"[^>]*>([\s\S]*?)<\/h1>/);
  if (h1) return cleanText(h1[1]);
  const gen = html.match(/<div class="releases">\s*<h1>\s*<span>([^<]+)<\/span>/);
  if (gen) return cleanText(gen[1]);
  const title = html.match(/<title>([\s\S]*?)<\/title>/);
  if (title) return cleanText(title[1]).split('|')[0].trim();
  return cleanText(fallback);
}

/* ------------------------------ parser ------------------------------ */

function parseItems(html) {
  const items = [];
  const chunks = String(html).split('<article').slice(1);
  for (const chunk of chunks) {
    const block = chunk.split('</article>')[0];
    const link = block.match(/href="([^"]+)"[^>]*(?:itemprop="url"|class="tip")/);
    if (!link) continue;
    const title = block.match(/title="([^"]*)"/);
    const rel = block.match(/\brel="(\d+)"/);
    const type = block.match(/class="typez[^"]*">([^<]*)</);
    const status = block.match(/class="epx">([^<]*)</);
    const sub = block.match(/class="sb[^"]*">([^<]*)</);
    const lazy = block.match(/data-src="([^"]+)"/);
    const plain = block.match(/<img[^>]+src="([^"]+)"/);
    const image = lazy ? lazy[1] : plain ? plain[1] : null;
    const url = link[1].startsWith('http') ? link[1] : BASE_URL + link[1];
    items.push({
      title: title ? decodeEntities(title[1]) : '',
      url,
      slug: slugOf(url),
      id: rel ? Number(rel[1]) : null,
      type: type ? cleanText(type[1]) : null,
      status: status ? cleanText(status[1]) : null,
      sub: sub ? cleanText(sub[1]) : null,
      image: image ? decodeEntities(image) : null
    });
  }
  return items;
}

function parsePagination(html) {
  const info = { current: 1, total: 1, next: null };
  const box = html.match(/<div class="pagination">([\s\S]*?)<\/div>/);
  if (!box) return info;
  const inner = box[1];
  const current = inner.match(/class="page-numbers current">(\d+)</);
  const numbers = [...inner.matchAll(/class="page-numbers"[^>]*>(\d+)</g)].map((m) => Number(m[1]));
  const next = inner.match(/class="next page-numbers" href="([^"]+)"/);
  if (current) info.current = Number(current[1]);
  if (numbers.length) info.total = Math.max(...numbers);
  if (next) info.next = decodeEntities(next[1]);
  return info;
}

function seriesEpisodes(html) {
  const episodes = [];
  const box = html.match(/<div class="eplister">([\s\S]*?)<\/ul>/);
  if (!box) return episodes;
  for (const li of box[1].split('<li').slice(1)) {
    const href = li.match(/href="([^"]+)"/);
    if (!href) continue;
    const num = li.match(/class="epl-num">([^<]*)</);
    const title = li.match(/class="epl-title">([^<]*)</);
    const date = li.match(/class="epl-date">([^<]*)</);
    episodes.push({
      number: num ? cleanText(num[1]) : null,
      title: title ? decodeEntities(title[1]) : null,
      date: date ? cleanText(date[1]) : null,
      url: href[1]
    });
  }
  return episodes;
}

/* ------------------------------ commands ------------------------------ */

async function search(keyword, page = 1) {
  const query = String(keyword || '').trim();
  if (!query) throw new Error('Keyword tidak boleh kosong.');
  const p = Number(page) > 0 ? Number(page) : 1;
  const url = `${BASE_URL}/?s=${encodeURIComponent(query)}${p > 1 ? `&page=${p}` : ''}`;
  const res = await get(url);
  if (res.status >= 400) throw new Error(`Gagal membuka halaman pencarian (HTTP ${res.status}).`);
  const results = parseItems(res.html);
  return {
    keyword: query,
    page: p,
    totalPage: 1,
    total: results.length,
    url,
    note: 'Situs hanya menampilkan 1 halaman hasil pencarian (9 item).',
    results
  };
}

function genreSlug(input) {
  let value = String(input || '').trim();
  if (/^https?:\/\//i.test(value)) value = value.replace(/^https?:\/\/[^/]+/i, '');
  value = value.split('?')[0].replace(/\/+$/, '').replace(/^\/+/, '');
  value = value.replace(/^genres?\//i, '');
  value = value.replace(/\/page\/\d+$/i, '');
  return value.trim();
}

async function genre(slug, page = 1) {
  const key = genreSlug(slug);
  if (!key) throw new Error('Genre tidak boleh kosong.');
  const p = Number(page) > 0 ? Number(page) : 1;
  const url = `${BASE_URL}/genres/${encodeURIComponent(key)}/${p > 1 ? `page/${p}/` : ''}`;
  const res = await get(url);
  if (res.status === 404 && p > 1) {
    const first = await genre(key, 1);
    throw new Error(
      `Halaman ${p} tidak ada. Genre "${key}" hanya punya ${first.totalPage} halaman.`
    );
  }
  if (res.status >= 400) throw new Error(`Genre "${key}" tidak ditemukan (HTTP ${res.status}).`);
  const results = parseItems(res.html);
  const info = parsePagination(res.html);
  return {
    genre: { name: pageTitle(res.html, key), slug: key, url },
    page: info.current,
    totalPage: info.total,
    total: results.length,
    hasNext: Boolean(info.next),
    results
  };
}

async function uncensored(page = 1) {
  const data = await genre('uncensored', page);
  data.genre.name = data.genre.name.replace(/\s*Sub Indo.*$/i, '') || 'Uncensored';
  return data;
}

/* ------------------------------ download ------------------------------ */

function normalizeUrl(target = '') {
  const value = String(target).trim();
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith('/')) return BASE_URL + value;
  return `${BASE_URL}/${value.replace(/^\/+/, '')}`;
}

function collectEmbeds(html) {
  const found = new Set();
  for (const m of String(html).matchAll(/<iframe[^>]+src="([^"]+)"/g)) {
    found.add(decodeEntities(m[1]));
  }
  for (const m of String(html).matchAll(/<option value="([A-Za-z0-9+/=]{40,})"/g)) {
    try {
      const decoded = Buffer.from(m[1], 'base64').toString('utf8');
      for (const f of decoded.matchAll(/src="([^"]+)"/g)) found.add(decodeEntities(f[1]));
    } catch (_) {
      /* lewati opsi yang bukan base64 */
    }
  }
  return [...found];
}

async function m3u8FromEmbed(embedUrl) {
  if (/\.m3u8(\?|$)/i.test(embedUrl)) return embedUrl;
  const res = await get(embedUrl, { referer: `${BASE_URL}/` });
  if (res.status >= 400) throw new Error(`Server video menolak (HTTP ${res.status}).`);
  const hit =
    res.html.match(/"file":"([^"]+\.m3u8[^"]*)"/i) || res.html.match(/file:\s*'([^']+\.m3u8[^']*)'/i);
  if (!hit) return null;
  return decodeEntities(hit[1].replace(/\\\//g, '/'));
}

async function resolveMedia(pageUrl, html) {
  if (/\.m3u8(\?|$)/i.test(pageUrl)) return { embed: null, m3u8: pageUrl };
  const page = html || (await get(pageUrl, { referer: `${BASE_URL}/` })).html;
  const embeds = collectEmbeds(page);
  if (!embeds.length) throw new Error('Server video tidak ditemukan di halaman ini.');
  const errors = [];
  for (const embed of embeds) {
    try {
      const m3u8 = await m3u8FromEmbed(embed);
      if (m3u8) return { embed, m3u8 };
      errors.push(`${embed}: tanpa .m3u8`);
    } catch (err) {
      errors.push(`${embed}: ${err.message}`);
    }
  }
  throw new Error(`Link video tidak ditemukan (${errors.join('; ')}).`);
}

async function loadPlaylist(url, referer, depth = 0) {
  const res = await get(url, { referer, timeout: 60000 });
  if (res.status >= 400) throw new Error(`Playlist menolak (HTTP ${res.status}).`);
  const lines = res.html.split(/\r?\n/).map((line) => line.trim());
  const variant = lines.findIndex((line) => line.startsWith('#EXT-X-STREAM-INF'));
  if (variant >= 0 && depth < 2) {
    const next = lines.slice(variant + 1).find((line) => line && !line.startsWith('#'));
    if (next) return loadPlaylist(new URL(next, url).href, referer, depth + 1);
  }
  const segments = [];
  let duration = 0;
  let step = 0;
  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) {
      step = parseFloat(line.slice(8).split(',')[0]) || 0;
      duration += step;
      continue;
    }
    if (!line || line.startsWith('#')) continue;
    segments.push({ url: new URL(line, url).href, duration: step });
  }
  if (!segments.length) throw new Error('Playlist video kosong.');
  return { url, duration, segments };
}

async function fetchSegment(segment, referer, tries = 3) {
  let lastError;
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await request(segment.url, {
        headers: { 'user-agent': UA, referer },
        timeout: 60000
      });
      if (res.status >= 400) throw new Error(`HTTP ${res.status}`);
      return res.buffer;
    } catch (err) {
      lastError = err;
      if (i < tries - 1) await new Promise((done) => setTimeout(done, 500));
    }
  }
  throw new Error(`Gagal mengunduh potongan video (${netMessage(lastError)}).`);
}

async function downloadSegments(segments, referer, concurrency = 6) {
  const buffers = new Array(segments.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, segments.length) }, async () => {
    while (cursor < segments.length) {
      const index = cursor;
      cursor += 1;
      buffers[index] = await fetchSegment(segments[index], referer);
    }
  });
  await Promise.all(workers);
  return buffers;
}

function splitParts(buffers, maxBytes) {
  const parts = [];
  let chunks = [];
  let size = 0;
  for (const buffer of buffers) {
    if (size && size + buffer.length > maxBytes) {
      parts.push({ chunks, size });
      chunks = [];
      size = 0;
    }
    chunks.push(buffer);
    size += buffer.length;
  }
  if (chunks.length) parts.push({ chunks, size });
  return parts;
}

async function uploadTmpfiles(buffer, name) {
  const boundary = `----hentai${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  const fileName = String(name).replace(/["\r\n]/g, '');
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\n` +
      'Content-Type: video/mp2t\r\n\r\n'
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  let res;
  try {
    res = await requestWithRetry(
      TMPFILES_API,
      {
        method: 'POST',
        headers: {
          'user-agent': UA,
          'content-type': `multipart/form-data; boundary=${boundary}`,
          accept: 'application/json'
        },
        body: [head, buffer, tail],
        timeout: 300000
      },
      2
    );
  } catch (err) {
    throw new Error(`Upload ke tmpfiles gagal (${netMessage(err)}).`);
  }
  let json = null;
  try {
    json = JSON.parse(res.buffer.toString('utf8'));
  } catch (_) {
    throw new Error(
      `Upload ke tmpfiles gagal (HTTP ${res.status}). File mungkin lebih dari 100 MB, kecilkan --max-mb.`
    );
  }
  if (json.status !== 'success' || !json.data || !json.data.url) {
    throw new Error(`Upload ke tmpfiles gagal: ${json.message || 'respons tidak dikenal'}.`);
  }
  const pageUrl = String(json.data.url);
  let direct = null;
  try {
    const page = await request(pageUrl, { headers: { 'user-agent': UA }, timeout: 30000 });
    const hit = page.buffer.toString('utf8').match(/href="(https:\/\/tmpfiles\.org\/dl\/[^"]+)"/);
    if (hit) direct = decodeEntities(hit[1]);
  } catch (_) {
    /* tautan langsung hanya bonus */
  }
  return { url: pageUrl, direct };
}

async function processMedia(options) {
  const { title, pageUrl, m3u8, maxBytes, keep, series, episode, referer } = options;
  const playlist = await loadPlaylist(m3u8, referer || `${BASE_URL}/`);
  const buffers = await downloadSegments(playlist.segments, referer || `${BASE_URL}/`);
  const total = buffers.reduce((sum, buffer) => sum + buffer.length, 0);
  const parts = splitParts(buffers, maxBytes);
  const base = safeName(title || 'video');
  if (keep) await fs.promises.mkdir(TMP_DIR, { recursive: true });

  const files = [];
  for (let i = 0; i < parts.length; i += 1) {
    const name = `${base}${parts.length > 1 ? `-part${i + 1}` : ''}.ts`;
    const buffer = Buffer.concat(parts[i].chunks);
    if (keep) await fs.promises.writeFile(path.join(TMP_DIR, name), buffer);
    const uploaded = await uploadTmpfiles(buffer, name);
    files.push({
      part: i + 1,
      name,
      size: buffer.length,
      sizeText: sizeText(buffer.length),
      url: uploaded.url,
      direct: uploaded.direct
    });
  }

  const result = {
    title: title || base,
    url: pageUrl,
    m3u8,
    duration: Math.round(playlist.duration),
    durationText: hms(playlist.duration),
    segments: playlist.segments.length,
    size: total,
    sizeText: sizeText(total),
    partCount: parts.length,
    maxPartMb: Math.round((maxBytes / (1024 * 1024)) * 10) / 10,
    files
  };
  if (series) result.series = series;
  if (episode) result.episode = episode;
  return result;
}

async function download(target, options = {}) {
  if (!target) throw new Error('URL wajib diisi.');
  const maxMb = Number(options.maxMb) > 0 ? Number(options.maxMb) : 95;
  const maxBytes = Math.floor(maxMb * 1024 * 1024);
  const url = normalizeUrl(target);

  if (/\.m3u8(\?|$)/i.test(url)) {
    const title = slugOf(url).replace(/\.m3u8$/i, '');
    return processMedia({
      title,
      pageUrl: url,
      m3u8: url,
      maxBytes,
      keep: Boolean(options.keep),
      referer: new URL(url).origin + '/'
    });
  }

  const page = await get(url, { referer: `${BASE_URL}/` });
  if (page.status >= 400) throw new Error(`Gagal membuka halaman (HTTP ${page.status}).`);
  const html = page.html;
  const title = pageTitle(html);
  const isSeries =
    /\/series\//i.test(url) && /<div class="eplister">/i.test(html) && !/select class="mirror"/i.test(html);

  if (isSeries) {
    const episodes = seriesEpisodes(html);
    if (!episodes.length) throw new Error('Daftar episode tidak ditemukan.');
    let picked = episodes;
    if (options.ep) {
      picked = episodes.filter((item) => String(item.number) === String(options.ep));
      if (!picked.length) throw new Error(`Episode ${options.ep} tidak ada di series ini.`);
    }
    const results = [];
    for (const item of picked) {
      const media = await resolveMedia(item.url);
      const referer = media.embed ? new URL(media.embed).origin + '/' : new URL(media.m3u8).origin + '/';
      results.push(
        await processMedia({
          title: item.title || `${title} Episode ${item.number || ''}`.trim(),
          pageUrl: item.url,
          m3u8: media.m3u8,
          maxBytes,
          keep: Boolean(options.keep),
          referer,
          series: { title, url },
          episode: item.number
        })
      );
    }
    return { title, url, type: 'series', total: results.length, episodes: results };
  }

  const media = await resolveMedia(url, html);
  const referer = media.embed ? new URL(media.embed).origin + '/' : new URL(media.m3u8).origin + '/';
  const episodeNumber = (html.match(/itemprop="episodeNumber" content="(\d+)"/) || [])[1] || null;
  const seriesLink = (html.match(/href="(https:\/\/[^"]*\/series\/[^"]+)"/) || [])[1] || null;
  return processMedia({
    title,
    pageUrl: url,
    m3u8: media.m3u8,
    maxBytes,
    keep: Boolean(options.keep),
    referer,
    episode: episodeNumber,
    series: seriesLink ? { title: title.replace(/\s*Episode\s+\d+.*$/i, '').trim(), url: seriesLink } : undefined
  });
}

/* ------------------------------ cli ------------------------------ */

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const body = arg.slice(2);
    const eq = body.indexOf('=');
    if (eq >= 0) {
      flags[body.slice(0, eq).toLowerCase()] = body.slice(eq + 1);
    } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
      flags[body.toLowerCase()] = argv[i + 1];
      i += 1;
    } else {
      flags[body.toLowerCase()] = true;
    }
  }
  return { positional, flags };
}

async function main() {
  const argv = process.argv.slice(2);
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    process.exit(1);
  }
  const { positional, flags } = parseArgs(argv);
  const command = String(positional.shift() || '').toLowerCase();
  const page = Number(flags.page) > 0 ? Number(flags.page) : 1;

  try {
    let result;
    if (command === 'search') {
      const keyword = positional.join(' ').trim();
      if (!keyword) throw new Error('Keyword wajib diisi. Contoh: node hentai.js search "Anime"');
      result = await search(keyword, page);
    } else if (command === 'genre') {
      const slug = positional.join(' ').trim();
      if (!slug) throw new Error('Genre wajib diisi. Contoh: node hentai.js genre 3d-hentai');
      result = await genre(slug, page);
    } else if (command === 'uncensored') {
      result = await uncensored(page);
    } else if (command === 'download') {
      const target = positional[0];
      if (!target) throw new Error('URL wajib diisi. Contoh: node hentai.js download "https://nontonhentai.org/series/.../"');
      result = await download(target, {
        ep: flags.ep,
        maxMb: flags['max-mb'] || flags.maxMb,
        keep: Boolean(flags.keep)
      });
    } else {
      throw new Error(`Perintah tidak dikenal: ${command}. Lihat: node hentai.js --help`);
    }
    console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
  } catch (err) {
    console.log(JSON.stringify(fail(err && err.message ? err.message : String(err)), null, 2));
    process.exitCode = 1;
  }
}

module.exports = { BASE_URL, USAGE, search, genre, uncensored, download, parseItems, parsePagination };

if (require.main === module) main();
