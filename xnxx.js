/*
 * xnxx.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://www.xnxx.com
 */

/**
 * XNXX Search Scraper
 * Creator: Hady
 * Base: https://www.xnxx.com
 */

const axios = require("axios");

const BASE = "https://www.xnxx.com";
const CREATOR = "Hady";

function emit(obj) {
  process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
}

const http = axios.create({
  timeout: 30000,
  headers: {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    Referer: BASE + "/",
    Cookie: "age_verified=1; volumeParentFrameEnabled=false",
  },
});

function decodeEntities(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#x2F;/g, "/")
    .replace(/&nbsp;/g, " ")
    .trim();
}

function parseThumbBlock(block) {
  const href = (block.match(/<a\s+[^>]*href="([^"]+)"/) || [])[1];
  if (!href || !href.startsWith("/")) return null;
  if (!/\/video-[a-z0-9]+\//i.test(href)) return null;

  const title =
    (block.match(/title="([^"]+)"/) || [])[1] ||
    (block.match(/<a\s+href="[^"]+">([^<]+)<\/a>/) || [])[1] ||
    null;

  const durationMatch = block.match(/(\d+h)?\s*(\d+)min/);
  const duration = durationMatch
    ? (durationMatch[1] ? durationMatch[1].trim() + " " : "") + durationMatch[2] + "min"
    : null;

  const views =
    (block.match(/class="right">\s*([\d.]+[KM]?)\s*<span class="icon-f icf-eye"/) || [])[1] ||
    (block.match(/Views:\s*([\d,]+)/i) || [])[1] ||
    null;

  const rating =
    (block.match(/class="superfluous">(\d+%)<\/span>/) || [])[1] ||
    null;

  const quality =
    (block.match(/class="video-hd"[\s\S]*?([\w.]+)\s*<\//) || [])[1] ||
    (block.match(/class="video-4k"/) ? "4K" : null) ||
    null;

  const thumb =
    (block.match(/data-sfwthumb="([^"]+)"/) || [])[1] ||
    (block.match(/data-src="([^"]+)"/) || [])[1] ||
    (block.match(/src="(https?:\/\/[^"]+\.(?:jpg|png|webp)[^"]*)"/) || [])[1] ||
    null;

  const uploader =
    (block.match(/class="uploader"[\s\S]*?<span class="name">([^<]+)<\/span>/) || [])[1] ||
    (block.match(/data-from="([^"]*)"/) || [])[1] ||
    null;

  const uploaderUrl =
    (block.match(/class="uploader"[\s\S]*?<a href="([^"]+)"/) || [])[1] ||
    null;

  const isChannel = /data-is-channel="1"/.test(block);
  const url = BASE + href;

  return {
    title: title ? decodeEntities(title) : null,
    url,
    duration: duration || null,
    views: views || null,
    rating,
    quality,
    uploader: uploader ? decodeEntities(uploader) : null,
    uploaderUrl: uploaderUrl ? BASE + uploaderUrl : null,
    isChannel,
    thumbnail: thumb || null,
  };
}

async function search(query, page = 1) {
  const q = String(query).trim().replace(/\s+/g, "+");
  const u =
    BASE +
    "/search/" +
    encodeURIComponent(q).replace(/%2B/g, "+").replace(/%20/g, "+") +
    (page > 1 ? "/" + page : "");

  const res = await http.get(u);
  const html = String(res.data);

  // Pisah setiap thumb-block: <div id="video_xxx" ... class="thumb-block ...">
  const blocks = html.split(/<div [^>]*class="thumb-block[ "]?/i);
  blocks.shift();

  const results = [];
  const seen = new Set();

  for (const block of blocks) {
    const item = parseThumbBlock(block);
    if (!item || !item.title || seen.has(item.url)) continue;
    seen.add(item.url);
    results.push(item);
  }

  return results;
}

async function searchAll(query) {
  const results = [];
  const seen = new Set();
  const MAX_PAGES = 50; // pengaman

  for (let page = 1; page <= MAX_PAGES; page++) {
    let pageResults;
    try {
      pageResults = await search(query, page);
    } catch (err) {
      // Halaman habis / tidak ada hasil -> berhenti diam-diam
      break;
    }

    let added = 0;
    for (const item of pageResults) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      results.push(item);
      added++;
    }

    // Tidak ada data baru -> sudah habis
    if (added === 0) break;
    console.error(`  halaman ${page}: +${added} video (${results.length} total)`);
  }

  if (!results.length) throw new Error("Hasil tidak ditemukan");

  return {
    query: String(query),
    total: results.length,
    result: results,
  };
}

function parseArgs(arg) {
  const parts = arg.split(/\s+/);
  let page = null; // null = auto (semua halaman)
  const last = parts[parts.length - 1];
  if (parts.length > 1 && /^\d+$/.test(last)) {
    page = Math.max(1, parseInt(last, 10));
    parts.pop();
  }
  return [parts.join(" ").trim(), page];
}

async function run() {
  const arg = process.argv.slice(2).join(" ").trim();

  if (!arg) {
    console.log("Usage:");
    console.log("  node xnxx.js <query>          -> ambil semua halaman");
    console.log("  node xnxx.js <query> <page>   -> halaman tertentu saja");
    console.log("  example: node xnxx.js big tits");
    console.log("  example: node xnxx.js big tits 2");
    process.exit(1);
  }

  try {
    const [query, page] = parseArgs(arg);
    let data;
    if (page === null) {
      data = await searchAll(query);
    } else {
      const results = await search(query, page);
      if (!results.length) throw new Error("Hasil tidak ditemukan");
      data = { query, page, total: results.length, result: results };
    }
    emit({
      status: true,
      creator: CREATOR,
      result: data
    });
  } catch (err) {
    emit({
      status: false,
      creator: CREATOR,
      error: err.message,
      data: []
    });
    process.exit(1);
  }
}

run();

module.exports = { search, parseThumbBlock };
