/*
 * arenajav.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://arenajav.com
 */

'use strict';

const BASE_URL = 'https://arenajav.com';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const CREATOR = 'Hady';
const TIMEOUT = 30000;

const USAGE = [
  'Penggunaan:',
  '  node arenajav.js search "query" [--page N]',
  '  node arenajav.js popular [--page N]',
  '  node arenajav.js genre "genre" [--page N]',
  '  node arenajav.js artis "nama artis" [--page N]',
].join('\n');

/* ------------------------------------------------------------------ *
 * Helper
 * ------------------------------------------------------------------ */

function ok(result) {
  return { status: true, creator: CREATOR, result };
}

function fail(message) {
  return { status: false, creator: CREATOR, result: null, message };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function decodeHtml(input) {
  return String(input ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#0?39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function clean(input) {
  return decodeHtml(String(input ?? '').replace(/<[^>]*>/g, ' '));
}

function slugify(input) {
  return String(input ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch (_) {
    return s;
  }
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[n];
}

/* ------------------------------------------------------------------ *
 * HTTP
 * ------------------------------------------------------------------ */

async function fetchPage(url) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        redirect: 'follow',
        headers: {
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'accept-language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
          'user-agent': USER_AGENT,
        },
      });
      const body = await res.text();
      if (res.status >= 500 && attempt < 2) {
        await sleep(1000 * (attempt + 1));
        continue;
      }
      return { status: res.status, body, url: res.url || url };
    } catch (err) {
      lastErr = err;
      if (attempt < 2) await sleep(1000 * (attempt + 1));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('Tidak ada respons dari server.');
}

/* ------------------------------------------------------------------ *
 * Parser
 * ------------------------------------------------------------------ */

function parseItems(html) {
  const items = [];
  const re = /<article class="box"[\s\S]*?<\/article>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const a = m[0];

    const hrefMatch =
      a.match(/<a[^>]*class="tip"[^>]*href="([^"]+)"/) || a.match(/<a[^>]*href="([^"]+)"[^>]*itemprop="url"/);
    const titleMatch = a.match(/<h2[^>]*class="entry-title"[^>]*>([\s\S]*?)<\/h2>/);
    const imgMatch = a.match(/<img[^>]+src="([^"]+)"/);
    const qualityMatch = a.match(/<span class="quality[^"]*">([\s\S]*?)<\/span>/);
    const yearMatch = a.match(/<span class="addyear">\s*(\d{4})\s*<\/span>/);
    const infoMatch = a.match(/<div class="addinfox-text">([\s\S]*?)<\/div>/);
    const durationMatch = infoMatch ? infoMatch[1].match(/(\d{1,2}:\d{2}:\d{2})/) : null;
    const typeMatch = infoMatch ? infoMatch[1].match(/<i class="type">([\s\S]*?)<\/i>/) : null;
    const dateMatch = a.match(/<time[^>]*datetime="([^"]+)"/);

    const genresBox = a.match(/<div class="g">([\s\S]*?)<\/div>/);
    const genres = genresBox
      ? Array.from(genresBox[1].matchAll(/<a[^>]*>([\s\S]*?)<\/a>/g), (x) => clean(x[1])).filter(Boolean)
      : [];

    const countryBox = a.match(/<div class="c">([\s\S]*?)<\/div>/);
    const countries = countryBox
      ? Array.from(countryBox[1].matchAll(/<a[^>]*>([\s\S]*?)<\/a>/g), (x) => clean(x[1])).filter(Boolean)
      : [];

    const title = titleMatch ? clean(titleMatch[1]) : '';
    const codeMatch = title.match(/^([A-Za-z]{2,10}-\d{2,5})\b/);

    items.push({
      title,
      code: codeMatch ? codeMatch[1].toUpperCase() : null,
      url: hrefMatch ? decodeHtml(hrefMatch[1]) : null,
      thumbnail: imgMatch ? decodeHtml(imgMatch[1]) : null,
      year: yearMatch ? Number(yearMatch[1]) : null,
      duration: durationMatch ? durationMatch[1] : null,
      quality: qualityMatch ? clean(qualityMatch[1]) : null,
      type: typeMatch ? clean(typeMatch[1]) : null,
      genres,
      country: countries[0] || null,
      date: dateMatch ? dateMatch[1].slice(0, 10) : null,
    });
  }
  return items;
}

function parseTotalPages(html, currentPage) {
  let max = 1;
  const box = html.match(/<div class="pagination">([\s\S]*?)<\/div>/);
  if (box) {
    const block = box[1];
    for (const mm of block.matchAll(/\/page\/(\d+)\//g)) max = Math.max(max, Number(mm[1]));
    for (const mm of block.matchAll(/>\s*(\d+)\s*</g)) max = Math.max(max, Number(mm[1]));
    if (/class="next page-numbers"/.test(block)) max = Math.max(max, currentPage + 1);
  }
  const title = html.match(/<title>([\s\S]*?)<\/title>/i);
  if (title) {
    const pm = clean(title[1]).match(/Page\s+\d+\s+of\s+(\d+)/i);
    if (pm) max = Math.max(max, Number(pm[1]));
  }
  return max;
}

function extractH1(html) {
  const m = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  return m ? clean(m[1]) : '';
}

function parseTaxIndex(html) {
  const list = [];
  const re = /<li>\s*<a href="([^"]+)"[^>]*>\s*<span>([\s\S]*?)<\/span>\s*<i>\s*(\d+)\s*<\/i>\s*<\/a>\s*<\/li>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const href = decodeHtml(m[1]);
    const sm = href.match(/\/(?:genre|actor)\/([^/"]+)\/?/);
    if (!sm) continue;
    list.push({
      slug: safeDecode(sm[1]).toLowerCase(),
      name: clean(m[2]),
      count: Number(m[3]),
    });
  }
  return list;
}

function bestMatch(list, term) {
  const t = term.trim().toLowerCase();
  const ts = slugify(term);
  let best = null;

  for (const it of list) {
    const n = it.name.toLowerCase();
    const s = it.slug.toLowerCase();
    let score = Infinity;

    if (s === ts || n === t) {
      score = 0;
    } else if ((ts && s.includes(ts)) || n.includes(t) || (n.length >= 3 && t.includes(n))) {
      score = 1;
    } else {
      const d = Math.min(levenshtein(n, t), ts ? levenshtein(s, ts) : Infinity);
      const lim = Math.min(t.length, ts.length) >= 4 ? 2 : 1;
      if (d <= lim) score = 10 + d;
    }

    if (
      score < Infinity &&
      (!best || score < best.score || (score === best.score && it.count > best.count))
    ) {
      best = { ...it, score };
    }
  }
  return best;
}

/* ------------------------------------------------------------------ *
 * Scraper
 * ------------------------------------------------------------------ */

function classifyFailure(page, html, fallbackLabel) {
  if (page.status === 404) return `Halaman tidak ditemukan${fallbackLabel ? ` untuk ${fallbackLabel}` : ''}.`;
  return `Permintaan gagal: HTTP ${page.status}`;
}

/**
 * Cari video lewat kata kunci.
 */
async function search(query, { page = 1 } = {}) {
  const q = String(query ?? '').trim();
  if (!q) return fail('Query wajib diisi. Contoh: node arenajav.js search "misono"');
  try {
    const url =
      page === 1
        ? `${BASE_URL}/?s=${encodeURIComponent(q)}`
        : `${BASE_URL}/page/${page}/?s=${encodeURIComponent(q)}`;
    const res = await fetchPage(url);
    if (res.status >= 400) {
      return fail(page > 1 ? `Halaman ${page} tidak ditemukan untuk pencarian "${q}".` : classifyFailure(res, res.body));
    }
    const items = parseItems(res.body);
    return ok({
      query: q,
      page,
      total_pages: parseTotalPages(res.body, page),
      count: items.length,
      items,
    });
  } catch (err) {
    return fail(err.message);
  }
}

/**
 * Ambil video populer.
 */
async function popular({ page = 1 } = {}) {
  try {
    const url = page === 1 ? `${BASE_URL}/popular/` : `${BASE_URL}/popular/page/${page}/`;
    const res = await fetchPage(url);
    if (res.status >= 400) {
      return fail(page > 1 ? `Halaman ${page} tidak ditemukan untuk popular.` : classifyFailure(res, res.body));
    }
    const items = parseItems(res.body);
    if (page > 1 && items.length === 0) {
      return fail(`Halaman ${page} tidak ditemukan untuk popular.`);
    }
    return ok({
      page,
      total_pages: parseTotalPages(res.body, page),
      count: items.length,
      items,
    });
  } catch (err) {
    return fail(err.message);
  }
}

const TAXONOMIES = {
  genre: {
    base: 'genre',
    indexUrl: `${BASE_URL}/list-genre/`,
    label: 'Genre',
    labelLower: 'genre',
  },
  artis: {
    base: 'actor',
    indexUrl: `${BASE_URL}/list-artis/`,
    label: 'Artis',
    labelLower: 'artis',
  },
};

async function scrapeTaxonomy(kind, term, page) {
  const cfg = TAXONOMIES[kind];
  const raw = String(term ?? '').trim();
  if (!raw) {
    return fail(`${cfg.label} wajib diisi. Contoh: node arenajav.js ${kind} "${kind === 'genre' ? 'big-tits' : 'Ai Uehara'}"`);
  }

  try {
    let base = null;
    let html = null;
    const initialSlug = slugify(raw);

    if (initialSlug) {
      const probe = await fetchPage(`${BASE_URL}/${cfg.base}/${initialSlug}/`);
      if (probe.status >= 400 && probe.status !== 404) {
        return fail(`Permintaan gagal: HTTP ${probe.status}`);
      }
      if (probe.status !== 404) {
        base = { slug: initialSlug, name: extractH1(probe.body) || raw };
        if (page === 1) html = probe.body;
      }
    }

    if (!base) {
      const idx = await fetchPage(cfg.indexUrl);
      if (idx.status >= 400) return fail(`Gagal memuat daftar ${cfg.labelLower}: HTTP ${idx.status}`);
      const hit = bestMatch(parseTaxIndex(idx.body), raw);
      if (!hit) return fail(`${cfg.label} "${raw}" tidak ditemukan.`);
      base = { slug: hit.slug, name: hit.name };
    }

    if (html === null) {
      const url =
        page === 1
          ? `${BASE_URL}/${cfg.base}/${encodeURIComponent(base.slug)}/`
          : `${BASE_URL}/${cfg.base}/${encodeURIComponent(base.slug)}/page/${page}/`;
      const res = await fetchPage(url);
      if (res.status === 404) {
        return fail(
          page === 1
            ? `${cfg.label} "${raw}" tidak ditemukan.`
            : `Halaman ${page} tidak ditemukan untuk ${cfg.labelLower} "${base.name}".`
        );
      }
      if (res.status >= 400) return fail(`Permintaan gagal: HTTP ${res.status}`);
      html = res.body;
    }

    const items = parseItems(html);
    if (page > 1 && items.length === 0) {
      return fail(`Halaman ${page} tidak ditemukan untuk ${cfg.labelLower} "${base.name}".`);
    }
    const key = kind; // "genre" atau "artis"
    return ok({
      [key]: {
        name: base.name || raw,
        slug: base.slug,
        url: `${BASE_URL}/${cfg.base}/${encodeURIComponent(base.slug)}/`,
      },
      page,
      total_pages: parseTotalPages(html, page),
      count: items.length,
      items,
    });
  } catch (err) {
    return fail(err.message);
  }
}

async function genre(term, { page = 1 } = {}) {
  return scrapeTaxonomy('genre', term, page);
}

async function artis(term, { page = 1 } = {}) {
  return scrapeTaxonomy('artis', term, page);
}

/* ------------------------------------------------------------------ *
 * CLI
 * ------------------------------------------------------------------ */

function parseArgs(argv) {
  const args = argv.slice(2);
  const out = { command: '', term: '', page: 1, error: null };
  if (!args.length) {
    out.error = `Perintah wajib diisi.\n${USAGE}`;
    return out;
  }

  out.command = String(args[0]).trim().toLowerCase();
  const rest = args.slice(1);
  const words = [];
  let pageRaw;

  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--page' || a === '-p') {
      if (i + 1 >= rest.length) {
        out.error = 'Nilai --page wajib diisi. Contoh: --page 1';
        return out;
      }
      pageRaw = rest[++i];
    } else if (a.startsWith('--page=')) {
      pageRaw = a.slice('--page='.length);
    } else if (a.startsWith('-')) {
      out.error = `Opsi tidak dikenal: ${a}`;
      return out;
    } else {
      words.push(a);
    }
  }

  out.term = words.join(' ').trim();

  if (pageRaw !== undefined) {
    if (!/^\d+$/.test(pageRaw) || Number(pageRaw) < 1) {
      out.error = `Nomor halaman tidak valid: "${pageRaw}". Gunakan angka 1 atau lebih.`;
      return out;
    }
    out.page = Number(pageRaw);
  }

  return out;
}

async function main(argv) {
  const { command, term, page, error } = parseArgs(argv);
  if (error) return { out: fail(error), code: 1 };

  let out;
  if (command === 'search') out = await search(term, { page });
  else if (command === 'popular') out = await popular({ page });
  else if (command === 'genre') out = await genre(term, { page });
  else if (command === 'artis') out = await artis(term, { page });
  else out = fail(`Perintah tidak dikenal: "${command}".\n${USAGE}`);

  return { out, code: out.status ? 0 : 1 };
}

if (require.main === module) {
  main(process.argv).then(({ out, code }) => {
    console.log(JSON.stringify(out, null, 2));
    process.exitCode = code;
  });
}

module.exports = { BASE_URL, search, popular, genre, artis };
