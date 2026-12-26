#!/usr/bin/env node
/*
 * mcpedl.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://mcpedl.com
 */

'use strict';

const BASE_URL = 'https://mcpedl.com';
const API_URL = 'https://api.mcpedl.com/api/search/advanced';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CREATOR = 'Hady';
const TIMEOUT = 30000;

// type_id dari API MCPEDL ke folder URL situs.
const SECTIONS = {
  1: 'addons',
  2: 'maps',
  3: 'texture-packs',
  4: 'seeds',
  5: 'skins',
  6: 'skins',
  7: 'servers',
  8: 'scripts',
  9: 'scripts',
};

const USAGE =
  'Penggunaan:\n  node mcpedl.js "keyword"\nOpsi:\n  -h, --help   Tampilkan bantuan\nContoh:\n  node mcpedl.js "Shaders"';

function ok(result) {
  return { status: true, creator: CREATOR, result };
}

function fail(message) {
  return { status: false, creator: CREATOR, result: null, message };
}

function headers(extra = {}) {
  return {
    'user-agent': USER_AGENT,
    'accept': 'application/json',
    'accept-language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
    'origin': BASE_URL,
    'referer': `${BASE_URL}/`,
    ...extra,
  };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function decodeEntities(s) {
  const map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== '#') return map[e.toLowerCase()] ?? m;
    const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });
}

function cleanText(html) {
  if (!html) return null;
  const text = String(html).replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '');
  return decodeEntities(text).replace(/\s+/g, ' ').trim() || null;
}

// Retry 3 kali hanya untuk error jaringan dan HTTP 5xx.
async function fetchWithTimeout(url, options = {}) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT) });
      if (res.status < 500 || i >= 3) return res;
      await res.body?.cancel();
    } catch (err) {
      if (i >= 3) throw err;
    }
    await sleep(1500 * (i + 1));
  }
}

function toNumber(value, digits = 0) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return digits ? Number(num.toFixed(digits)) : num;
}

function buildUrl(item) {
  const section = SECTIONS[item.type_id] ?? 'texture-packs';
  return `${BASE_URL}/${section}/${item.slug}/`;
}

function shapeItem(item) {
  return {
    title: cleanText(item.title),
    slug: item.slug,
    url: buildUrl(item),
    summary: cleanText(item.summary) ?? cleanText(item.introduction),
    author: {
      name: item.display_name ?? null,
      username: item.user_nicename ?? null,
      avatar: item.user_avatar ?? null,
      profile: item.user_nicename ? `${BASE_URL}/user/${item.user_nicename}/` : null,
    },
    downloads: toNumber(item.downloadCount),
    rating: toNumber(item.average_rating, 2),
    image: item.image ?? null,
    type_id: item.type_id ?? null,
    categories: Array.isArray(item.cf_tags) ? item.cf_tags.map((t) => t.name).filter(Boolean) : [],
    created_at: item.created_at ?? null,
    updated_at: item.updated_at ?? null,
  };
}

async function search(keyword) {
  const value = String(keyword ?? '').trim();
  if (!value) return fail(`Keyword wajib diisi.\n${USAGE}`);

  const url = `${API_URL}?q=${encodeURIComponent(value)}`;

  try {
    const res = await fetchWithTimeout(url, { headers: headers() });
    if (!res.ok) return fail(`Gagal mencari data (HTTP ${res.status}).`);

    let data;
    try {
      data = await res.json();
    } catch {
      return fail('Server tidak mengirim JSON yang valid.');
    }

    const items = Array.isArray(data?.results) ? data.results : [];
    if (!items.length) return fail(`Tidak ada hasil untuk "${value}".`);

    const meta = data.meta ?? {};
    return ok({
      query: value,
      total: meta.total ?? items.length,
      page: meta.page ?? 1,
      page_size: meta.page_size ?? items.length,
      page_count: meta.page_count ?? 1,
      count: items.length,
      results: items.map(shapeItem),
    });
  } catch (err) {
    if (err?.name === 'TimeoutError') return fail('Waktu habis. Server terlalu lama merespons.');
    return fail(`Gagal terhubung ke server: ${err.message}`);
  }
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const positional = [];

  for (const a of args) {
    if (a === '-h' || a === '--help') return { keyword: '', error: USAGE };
    if (a.startsWith('-')) return { keyword: '', error: `Opsi tidak dikenal: ${a}\n${USAGE}` };
    positional.push(a);
  }

  if (!positional.length) return { keyword: '', error: `Keyword kurang.\n${USAGE}` };
  return { keyword: positional.join(' ').trim(), error: null };
}

async function main(argv) {
  const { keyword, error } = parseArgs(argv);
  if (error) return { out: fail(error), code: 1 };

  const out = await search(keyword);
  return { out, code: out.status ? 0 : 1 };
}

if (require.main === module) {
  main(process.argv).then(({ out, code }) => {
    console.log(JSON.stringify(out, null, 2));
    process.exitCode = code;
  });
}

module.exports = { BASE_URL, API_URL, USAGE, search };