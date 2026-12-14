/*
 * lk21.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://tv13.lk21official.cc
 * Type : HTML scrape + search API (CommonJS)
 * Description : Cari film (search) dan daftar film per genre dari LK21 mirror.
 *   - search : memakai endpoint pencarian milik situs (data-search_url)
 *   - genre  : parsing kartu film dari /genre/<slug>/page/<n>
 * Usage :
 *   node lk21.js search <keyword>
 *   node lk21.js genre <Action>
 *   node lk21.js genre <Action> --page 2
 */

'use strict';

const axios = require('axios');
const cheerio = require('cheerio');

const BASE_URL = 'https://tv13.lk21official.cc';
const FALLBACK_SEARCH = 'https://gudangvape.com/';
const TIMEOUT_MS = 30000;
const CREATOR = 'Hady';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

const GENRES = [
  'action', 'adventure', 'animation', 'biography', 'comedy', 'crime',
  'documentary', 'drama', 'family', 'fantasy', 'film-noir', 'game-show',
  'history', 'horror', 'music', 'mystery', 'psychological', 'reality-tv',
  'romance', 'sci-fi', 'short', 'sport', 'supernatural', 'tv-movie',
  'talk-show', 'thriller', 'war', 'western', 'wrestling',
];

const ok = (result) => ({ status: true, creator: CREATOR, result });
const fail = (message) => ({ status: false, creator: CREATOR, message });

const client = axios.create({
  timeout: TIMEOUT_MS,
  headers: {
    'User-Agent': UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.8',
    'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
    Referer: `${BASE_URL}/`,
  },
});

// "Action", "Sci-Fi", "TV Movie" -> "action", "sci-fi", "tv-movie"
function slugifyGenre(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// "Iron Man 3 (2013)" -> 2013
function yearFromTitle(title) {
  const m = String(title || '').match(/\((\d{4})\)/);
  return m ? Number(m[1]) : null;
}

// "PT2H7M" -> 7620 (detik). Catatan: atribut content di situs ini selalu
// "PT2H7M" (bug mereka), jadi dipakai hanya sebagai cadangan.
function durationToSeconds(iso) {
  const m = String(iso || '').match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return null;
  return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
}

// "01:39" -> 5940 (detik) — durasi asli yang tampil di halaman
function durationTextToSeconds(text) {
  const parts = String(text || '').trim().split(':').map((n) => Number(n));
  if (parts.length !== 2 || parts.some((n) => Number.isNaN(n))) return null;
  return (parts[0] * 3600) + (parts[1] * 60);
}

async function getHtml(url, options = {}) {
  const response = await client.get(url, { ...options, validateStatus: () => true });
  if (response.status === 404) return { status: 404, html: '', finalUrl: response.request?.res?.responseUrl || url };
  if (response.status >= 400) return { status: response.status, html: '', finalUrl: url };
  return {
    status: response.status,
    html: typeof response.data === 'string' ? response.data : String(response.data || ''),
    finalUrl: response.request?.res?.responseUrl || url,
  };
}

// Ambil endpoint pencarian dari atribut data-search_url di halaman utama.
async function resolveSearchEndpoint() {
  try {
    const { html } = await getHtml(`${BASE_URL}/`);
    const m = html.match(/data-search_url=['"]([^'"]+)['"]/);
    if (m && /^https?:\/\//.test(m[1])) return m[1];
  } catch (_) { /* pakai fallback */ }
  return FALLBACK_SEARCH;
}

async function search(keyword) {
  const q = String(keyword || '').trim();
  if (!q) return fail('Keyword kosong. Contoh: node lk21.js search iron man');

  const endpoint = await resolveSearchEndpoint();
  const url = endpoint + (endpoint.includes('?') ? '&' : '?') + 's=' + encodeURIComponent(q);

  let data;
  try {
    const response = await client.get(url, {
      headers: { Accept: 'application/json', Referer: `${BASE_URL}/` },
      responseType: 'text',
      validateStatus: () => true,
    });

    if (response.status >= 400) return fail(`HTTP ${response.status} untuk ${url}`);
    const raw = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);

    if (/^\s*</.test(raw)) return fail('Endpoint pencarian mengembalikan HTML (kemungkinan Cloudflare challenge). Coba lagi.');
    try {
      data = JSON.parse(raw);
    } catch (error) {
      return fail(`Gagal urai JSON pencarian: ${error.message}`);
    }
  } catch (error) {
    return fail(error.message || 'Request pencarian gagal.');
  }

  const list = Array.isArray(data?.results) ? data.results : [];
  const results = list.map((item) => {
    const slug = String(item.slug || '').replace(/^\/+|\/+$/g, '');
    return {
      title: item.title ?? null,
      slug: slug || null,
      type: item.type ?? null,
      year: yearFromTitle(item.title),
      url: slug ? `${BASE_URL}/${slug}` : null,
    };
  });

  return ok({
    query: q,
    source: url,
    total: typeof data?.total === 'number' ? data.total : results.length,
    count: results.length,
    results,
  });
}

function parseArticles(html) {
  const $ = cheerio.load(html);
  const items = [];

  $('article[itemtype*="schema.org/Movie"]').each((_, el) => {
    const root = $(el);
    const link = root.find('a[itemprop="url"]').first();
    const href = link.attr('href') || '';
    const path = href.replace(/^https?:\/\/[^/]+/, '').replace(/^\/+|\/+$/g, '');
    const posterImg = root.find('img[itemprop="image"]').first();
    const posterJpeg = root.find('picture source[type="image/jpeg"]').first().attr('srcset') || '';

    const ratingText = root.find('[itemprop="ratingValue"]').first().text().trim();
    const ratingCount = root.find('meta[itemprop="ratingCount"]').attr('content');
    const durationIso = root.find('[itemprop="duration"]').attr('content') || '';
    const durationText = root.find('[itemprop="duration"]').first().text().trim();
    const qualityLabel = root.find('.label').first().text().trim();

    items.push({
      title: root.find('h3.poster-title').first().text().trim() || root.find('[itemprop="name"]').first().text().trim() || null,
      url: path ? `${BASE_URL}/${path}` : null,
      slug: path || null,
      poster: posterImg.attr('src') || posterJpeg.split(' ')[0] || null,
      year: root.find('[itemprop="datePublished"]').first().text().trim() || null,
      rating: ratingText ? Number(ratingText) : null,
      ratingCount: ratingCount ? Number(ratingCount) : null,
      quality: qualityLabel || null,
      duration: durationText || null,
      durationSeconds: durationTextToSeconds(durationText) ?? durationToSeconds(durationIso),
      genres: (root.find('meta[itemprop="genre"]').attr('content') || '').split(',').map((g) => g.trim()).filter(Boolean),
    });
  });

  const pages = [];
  $('nav.pagination a[href*="/page/"], ul.pagination a[href*="/page/"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    const m = href.match(/\/page\/(\d+)/);
    if (m) pages.push(Number(m[1]));
  });

  return { items, totalPages: pages.length ? Math.max(...pages) : 1 };
}

async function genre(name, pageArg) {
  const rawName = String(name || '').trim();
  if (!rawName) return fail('Genre kosong. Contoh: node lk21.js genre Action');

  const slug = slugifyGenre(rawName);
  const requestedPage = Number(pageArg) > 0 ? Math.floor(Number(pageArg)) : 1;
  const url = requestedPage > 1
    ? `${BASE_URL}/genre/${encodeURIComponent(slug)}/page/${requestedPage}`
    : `${BASE_URL}/genre/${encodeURIComponent(slug)}`;

  let html;
  try {
    const res = await getHtml(url);
    html = res.html;
    if (res.status === 404) return fail(`Genre "${rawName}" tidak ditemukan. (404)`);
    if (res.status >= 400) return fail(`HTTP ${res.status} untuk ${url}`);
    // Halaman di luar jangkauan akan dialihkan ke halaman utama.
    if (requestedPage > 1 && !new RegExp(`/genre/${slug}/page/${requestedPage}`).test(res.finalUrl)) {
      return fail(`Halaman ${requestedPage} untuk genre "${rawName}" tidak ada (dialihkan ke halaman utama).`);
    }
  } catch (error) {
    return fail(error.message || 'Request genre gagal.');
  }

  const { items, totalPages } = parseArticles(html);

  if (!items.length) {
    return fail(`Genre "${rawName}" tidak ditemukan atau tidak ada filmnya. Genre tersedia: ${GENRES.join(', ')}`);
  }

  return ok({
    genre: rawName,
    slug,
    page: requestedPage,
    totalPages,
    hasPrev: requestedPage > 1,
    hasNext: requestedPage < totalPages,
    count: items.length,
    url,
    results: items,
  });
}

module.exports = { search, genre, slugifyGenre, GENRES, BASE_URL };

if (require.main === module) {
  (async () => {
    const argv = process.argv.slice(2);
    const command = (argv[0] || '').toLowerCase();

    // --page N (boleh di depan atau belakang)
    let page = null;
    const rest = [];
    for (let i = 0; i < argv.length; i += 1) {
      if (argv[i] === '--page') { page = argv[i + 1]; i += 1; continue; }
      if (/^--page=\d+$/.test(argv[i])) { page = argv[i].split('=')[1]; continue; }
      rest.push(argv[i]);
    }

    const usage = () => {
      console.error('Usage:');
      console.error('  node lk21.js search <keyword>');
      console.error('  node lk21.js genre <Action> [--page N]');
      console.error('Contoh:');
      console.error('  node lk21.js search iron man');
      console.error('  node lk21.js genre Action');
      console.error('  node lk21.js genre Sci-Fi --page 2');
    };

    let output;
    if (command === 'search') {
      output = await search(rest.slice(1).join(' '));
    } else if (command === 'genre') {
      output = await genre(rest.slice(1).join(' '), page);
    } else {
      usage();
      process.exitCode = 1;
      return;
    }

    console.log(JSON.stringify(output, null, 2));
    if (!output.status) process.exitCode = 1;
  })().catch((error) => {
    console.log(JSON.stringify(fail(error.message || 'Kesalahan tak terduga.'), null, 2));
    process.exitCode = 1;
  });
}
