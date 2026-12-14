#!/usr/bin/env node
/*
 * arenajav.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://arenajav.com
 */

/**
 * arenajav.js
 * Search judul atau aktris di arenajav.com, output JSON langsung.
 *
 * Pemakaian:
 *   node arenajav.js search <judul>
 *   node arenajav.js actres <nama>
 *
 * Contoh:
 *   node arenajav.js search abcd-123
 *   node arenajav.js actres "Some Name"
 */

const axios = require('axios');
const cheerio = require('cheerio');
const { URL } = require('url');

/* =========================================================
 *  KONFIG
 * ========================================================= */
const BASE_URL = 'https://arenajav.com';
const CREATOR = 'Hady';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0 Safari/537.36';
const TIMEOUT = 20000;
const MAX_RESULTS = 30;
const DETAIL_LIMIT = 5;

/* =========================================================
 *  HTTP
 * ========================================================= */
const client = axios.create({
  headers: {
    'User-Agent': USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'id,en;q=0.8'
  },
  timeout: TIMEOUT,
  maxRedirects: 5,
  validateStatus: () => true
});

/* =========================================================
 *  UTIL
 * ========================================================= */
function absolute(href, base = BASE_URL) {
  if (!href) return null;
  try {
    const u = new URL(href, base);
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}

function sameDomain(url) {
  try {
    return new URL(url).hostname === new URL(BASE_URL).hostname;
  } catch {
    return false;
  }
}

function emit(obj) {
  process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
}

/* =========================================================
 *  SEARCH ENDPOINT
 * ========================================================= */
function buildSearchUrl(query, mode) {
  const q = encodeURIComponent(query);
  if (mode === 'actres') {
    return [
      `${BASE_URL}/?s=${q}`,
      `${BASE_URL}/?s=${q}&post_type=actress`,
      `${BASE_URL}/actress/${q}`,
      `${BASE_URL}/?actress=${q}`
    ];
  }
  return [
    `${BASE_URL}/?s=${q}`,
    `${BASE_URL}/search/${q}`,
    `${BASE_URL}/?q=${q}`
  ];
}

async function fetchFirstWorking(urls) {
  for (const url of urls) {
    try {
      const res = await client.get(url);
      if (
        res.status === 200 &&
        typeof res.data === 'string' &&
        res.data.length > 500 &&
        /<body[\s>]/i.test(res.data)
      ) {
        return { url, html: res.data };
      }
    } catch {}
  }
  return null;
}

/* =========================================================
 *  EKSTRAK ITEM HASIL
 * ========================================================= */
function extractItems($, baseUrl) {
  const items = [];
  const seen = new Set();

  const candidates = new Set();
  $('article, .post, .item, .video, .movie, .thumb, .entry, .result, .card, li').each(
    (_, el) => candidates.add(el)
  );

  candidates.forEach((el) => {
    const $el = $(el);
    const $links = $el.find('a[href]');
    const $imgs = $el.find('img');
    if (!$links.length || !$imgs.length) return;

    let mainLink = null;
    $links.each((_, a) => {
      const href = absolute($(a).attr('href'), baseUrl);
      if (!href || !sameDomain(href)) return;
      if (!mainLink) mainLink = href;
      if ($(a).find('img').length) mainLink = href;
    });
    if (!mainLink || seen.has(mainLink)) return;
    seen.add(mainLink);

    const $img = $imgs.first();
    const title =
      $img.attr('alt')?.trim() ||
      $links.first().attr('title')?.trim() ||
      $el.find('h1, h2, h3, h4').first().text().trim() ||
      $el.text().replace(/\s+/g, ' ').trim().slice(0, 200);

    if (!title) return;

    const image =
      absolute(
        $img.attr('src') || $img.attr('data-src') || $img.attr('data-lazy'),
        baseUrl
      ) || null;

    const hay = `${title} ${mainLink}`;
    const codeMatch = hay.match(/\b([A-Z]{2,6})[-_ ]?(\d{2,5})\b/i);
    const code = codeMatch
      ? `${codeMatch[1].toUpperCase()}-${codeMatch[2]}`
      : null;

    const $clone = $el.clone();
    $clone.find('script, style').remove();
    const textAll = $clone.text().replace(/\s+/g, ' ').trim();

    const duration =
      (textAll.match(/\b\d{1,2}:\d{2}(:\d{2})?\b/) || [])[0] || null;

    items.push({
      title,
      url: mainLink,
      image,
      code,
      duration,
      actresses: []
    });
  });

  return items.slice(0, MAX_RESULTS);
}

/* =========================================================
 *  DETAIL: AMBIL AKTRIS, DURASI, DLL
 * ========================================================= */
async function fetchDetail(url) {
  try {
    const res = await client.get(url);
    if (res.status !== 200 || typeof res.data !== 'string') return null;
    const $ = cheerio.load(res.data);

    const actresses = [];
    $('a[href*="/actress/"], a[href*="/pornstar/"], a[href*="/model/"], a[href*="/star/"]').each(
      (_, el) => {
        const t = $(el).text().trim();
        if (t && t.length < 60) actresses.push(t);
      }
    );

    const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
    const duration =
      (bodyText.match(/\b\d{1,2}:\d{2}(:\d{2})?\b/) || [])[0] || null;

    return {
      actresses: [...new Set(actresses)],
      duration
    };
  } catch {
    return null;
  }
}

/* =========================================================
 *  RUN
 * ========================================================= */
async function run(mode, query) {
  const urls = buildSearchUrl(query, mode);
  const found = await fetchFirstWorking(urls);

  if (!found) {
    return {
      status: false,
      creator: CREATOR,
      error: 'Tidak ditemukan hasil',
      data: []
    };
  }

  const $ = cheerio.load(found.html);
  const rawItems = extractItems($, found.url);

  const finalItems = [];
  for (let i = 0; i < rawItems.length; i++) {
    const item = rawItems[i];
    if (i < DETAIL_LIMIT) {
      const detail = await fetchDetail(item.url);
      if (detail) {
        if (detail.actresses.length) item.actresses = detail.actresses;
        if (detail.duration) item.duration = detail.duration;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    finalItems.push({
      title: item.title,
      url: item.url,
      image: item.image,
      code: item.code,
      duration: item.duration,
      actresses: item.actresses
    });
  }

  return {
    status: true,
    creator: CREATOR,
    result: finalItems
  };
}

/* =========================================================
 *  MAIN
 * ========================================================= */
(async () => {
  const [, , cmd, ...rest] = process.argv;

  if ((cmd !== 'search' && cmd !== 'actres') || rest.length === 0) {
    emit({
      status: false,
      creator: CREATOR,
      error: 'Pemakaian: node arenajav.js search <judul> | node arenajav.js actres <nama>',
      data: []
    });
    process.exit(1);
  }

  const query = rest.join(' ').trim();

  try {
    const result = await run(cmd, query);
    emit(result);
  } catch (e) {
    emit({
      status: false,
      creator: CREATOR,
      mode: cmd,
      query,
      error: e.message,
      data: []
    });
    process.exit(2);
  }
})();
