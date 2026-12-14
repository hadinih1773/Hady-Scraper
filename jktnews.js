/**
 * jktnews.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://jkt48.com
 * Type : HTML scrape + parser sendiri (CommonJS, tanpa library)
 * Description : Ambil daftar berita JKT48 dari https://jkt48.com/news.
 *   Sumber utama jkt48.com. Kalau IP server diblokir Cloudflare (HTTP 403),
 *   script otomatis pindah ke cermin https://48live.my.id/news yang memuat
 *   berita resmi yang sama (id, judul, kategori, tanggal, link ke jkt48.com).
 *   Data dibaca dari <script id="__NUXT_DATA__"> dan diubah dari format ringkas
 *   Nuxt (array referensi) jadi objek biasa tanpa bantuan library.
 * Note : Tidak perlu `npm install`. Cukup Node.js 18+ (fetch bawaan).
 */

'use strict';

const BASE_URL = process.env.JKT48_BASE || 'https://jkt48.com';
const MIRROR_URL = process.env.JKT48_MIRROR || 'https://48live.my.id';
const TIMEOUT_MS = 30000;
const CREATOR = 'Hady';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

// Pembungkus khusus Nuxt. Isinya cuma perlu dibuka.
const WRAPPERS = new Set([
  'Reactive',
  'ShallowReactive',
  'Ref',
  'ShallowRef',
  'ShallowReactiveRef',
  'skipHydrate',
]);

const ok = (result) => ({ status: true, creator: CREATOR, result });
const fail = (message) => ({ status: false, creator: CREATOR, message });

/**
 * Nuxt menyimpan data sebagai array datar. Angka di dalam objek/array adalah
 * nomor index ke array itu. Angka yang berdiri sendiri di satu index adalah
 * nilai asli. Fungsi ini membuka semua referensi.
 */
function unflatten(data) {
  const memo = new Map();

  function resolve(index) {
    if (memo.has(index)) return memo.get(index);

    const value = data[index];

    // Nilai sederhana: string, angka asli, boolean, null.
    if (value === null || typeof value !== 'object') return value;

    if (Array.isArray(value)) {
      const tag = value[0];

      if (WRAPPERS.has(tag)) {
        const inner = resolve(value[1]);
        memo.set(index, inner);
        return inner;
      }
      if (tag === 'EmptyRef') {
        memo.set(index, null);
        return null;
      }
      if (tag === 'Date' || tag === 'BigInt' || tag === 'RegExp') {
        const plain = String(value[1]);
        memo.set(index, plain);
        return plain;
      }

      const list = [];
      memo.set(index, list);
      for (const item of value) {
        list.push(typeof item === 'number' ? resolve(item) : item);
      }
      return list;
    }

    const object = {};
    memo.set(index, object);
    for (const key of Object.keys(value)) {
      const ref = value[key];
      object[key] = typeof ref === 'number' ? resolve(ref) : ref;
    }
    return object;
  }

  return resolve(1);
}

function extractPayload(html) {
  const match = html.match(/<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

// "2026-12-07T20:00:00.000Z" -> "2026-12-08" (tanggal WIB, sama seperti di situs)
function toWibDate(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
}

function decode(text) {
  return String(text || '')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Ambil objek berita dan info halaman dari data Nuxt.
function collectFromPayload(root) {
  const items = [];
  const seen = new Set();
  let meta = null;

  (function walk(node, depth) {
    if (!node || typeof node !== 'object' || depth > 10) return;
    if (seen.has(node)) return;
    seen.add(node);

    if (!Array.isArray(node)) {
      if (node.title !== undefined && node.link !== undefined) {
        items.push(node);
      } else if (node.total_page !== undefined || node.total_count !== undefined) {
        meta = node;
      }
    }
    for (const key of Object.keys(node)) walk(node[key], depth + 1);
  })(root, 0);

  return { items, meta };
}

// Cadangan kalau payload tidak ada: baca langsung dari HTML daftar berita.
function collectFromHtml(html) {
  const items = [];
  const pattern = /<a[^>]+href="\/news\/([^"?#]+)"[\s\S]{0,4000}?<\/a>/g;
  let match;

  while ((match = pattern.exec(html))) {
    const block = match[0];
    const title = block.match(/font-bold[^>]*>([\s\S]*?)<\/div>/);
    const category = block.match(/<!--\[-->([^<]+)<!--\]-->/);
    const date = block.match(/class="text-xs lg:text-base">([^<]+)<\/div>/);
    items.push({
      link: match[1],
      title: decode(title ? title[1] : ''),
      category: decode(category ? category[1] : ''),
      valid_date_from: date ? decode(date[1]) : null,
    });
  }

  return { items, meta: null };
}

function normalize(item) {
  const rawId = item.news_id ?? item.id ?? null;
  const id = rawId !== null && /^\d+$/.test(String(rawId)) ? Number(rawId) : rawId;
  const raw = item.valid_date_from || item.date || null;
  const date = raw && /T\d{2}:/.test(raw) ? toWibDate(raw) : raw;
  const slug = item.link || null;
  const fullUrl = item.url || (slug ? `${BASE_URL}/news/${slug}` : null);

  return {
    id,
    title: decode(item.title),
    category: item.category ?? null,
    date: date ?? null,
    dateISO: raw && /T\d{2}:/.test(raw) ? raw : null,
    link: slug ? `/news/${slug}` : null,
    url: fullUrl,
  };
}

async function fetchHtml(url, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
      },
    });
    const html = response.ok ? await response.text() : '';
    return { status: response.status, ok: response.ok, html };
  } finally {
    clearTimeout(timer);
  }
}

async function scrapeOne(base, page, lang, timeout) {
  const url = `${base}/news?lang=${lang}&page=${page}`;
  const res = await fetchHtml(url, timeout);
  if (!res.ok) {
    return { ok: false, status: res.status, url, message: `HTTP ${res.status} untuk ${url}` };
  }

  const payload = extractPayload(res.html);
  let parsed = payload ? collectFromPayload(unflatten(payload)) : { items: [], meta: null };
  if (!parsed.items.length) {
    const fromHtml = collectFromHtml(res.html);
    parsed = { items: fromHtml.items, meta: parsed.meta || fromHtml.meta };
  }

  const items = [];
  const seenLink = new Set();
  for (const item of parsed.items) {
    if (!item.link || seenLink.has(item.link)) continue;
    seenLink.add(item.link);
    items.push(normalize(item));
  }

  return { ok: items.length > 0, url, items, meta: parsed.meta || null };
}

async function getNews(page = 1, options = {}) {
  const safePage = Number.isInteger(page) && page > 0 ? page : 1;
  const timeout = options.timeout || TIMEOUT_MS;
  const lang = options.lang || 'id';
  const source = options.source || 'auto';
  const official = (options.base || BASE_URL).replace(/\/+$/, '');
  const mirror = (options.mirror || MIRROR_URL).replace(/\/+$/, '');

  const plans = [];
  if (source !== 'mirror') plans.push({ name: 'jkt48.com', base: official });
  if (source !== 'official') plans.push({ name: '48live.my.id', base: mirror });

  const errors = [];

  for (const plan of plans) {
    try {
      const result = await scrapeOne(plan.base, safePage, lang, timeout);
      if (!result.ok) {
        errors.push(`${plan.name}: ${result.message || 'daftar berita tidak ditemukan'}`);
        continue;
      }

      const meta = result.meta || {};
      const perPage = meta.limit_per_page ?? meta.perpage ?? result.items.length;
      const total = meta.count_total ?? meta.total_count ?? result.items.length;
      let totalPage = meta.total_page ?? null;
      if (totalPage === null && perPage > 0) totalPage = Math.ceil(total / perPage);

      return ok({
        source: plan.name,
        url: result.url,
        page: meta.page ?? safePage,
        limitPerPage: perPage,
        totalPage,
        total,
        count: result.items.length,
        items: result.items,
      });
    } catch (error) {
      if (error.name === 'AbortError') {
        errors.push(`${plan.name}: timeout ${timeout} ms`);
      } else {
        errors.push(`${plan.name}: ${error.message || 'request gagal'}`);
      }
    }
  }

  return fail(errors.join(' | ') || 'Semua sumber gagal.');
}

module.exports = { getNews, unflatten, extractPayload, toWibDate, normalize, collectFromPayload, collectFromHtml };

if (require.main === module) {
  (async () => {
    const argv = process.argv.slice(2);
    let page = 1;
    let pages = 1;
    let source = 'auto';

    for (let i = 0; i < argv.length; i += 1) {
      if (argv[i] === '--page') {
        page = Number(argv[i + 1]) || 1;
        i += 1;
      } else if (argv[i] === '--pages') {
        pages = Number(argv[i + 1]) || 1;
        i += 1;
      } else if (argv[i] === '--source') {
        source = String(argv[i + 1] || 'auto');
        i += 1;
      } else if (argv[i] === '--mirror') source = 'mirror';
      else if (argv[i] === '--official') source = 'official';
      else if (/^\d+$/.test(argv[i])) page = Number(argv[i]);
    }

    if (argv.includes('--help') || argv.includes('-h')) {
      console.log('Usage: node jktnews.js [--page N] [--pages N] [--source auto|official|mirror]');
      console.log('Contoh: node jktnews.js');
      console.log('Contoh: node jktnews.js --page 2');
      console.log('Contoh: node jktnews.js --page 1 --pages 3');
      console.log('Contoh: node jktnews.js --mirror');
      return;
    }

    const results = [];
    for (let i = 0; i < Math.max(1, pages); i += 1) {
      results.push(await getNews(page + i, { source }));
    }

    const output = results.length === 1
      ? results[0]
      : { status: results.every((r) => r.status), creator: CREATOR, result: results };

    console.log(JSON.stringify(output, null, 2));
    if (results.some((r) => !r.status)) process.exitCode = 1;
  })();
}
