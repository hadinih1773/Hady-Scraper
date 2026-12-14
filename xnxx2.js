/*
 * xnxx.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://www.xnxx.com
 *
 * Mode pakai:
 *   node xnxx.js "query"                       -> cari video, tampilkan daftar
 *   node xnxx.js "query" --page 2              -> halaman berikutnya
 *   node xnxx.js "<url video>"                 -> metadata + download video
 *   node xnxx.js "<url video>" --info          -> metadata saja, tanpa download
 *   node xnxx.js "<url video>" --quality low   -> pilih versi low
 *   node xnxx.js "<url video>" --out D:/vid    -> folder simpan lain
 *
 * Catatan:
 *   - URL lengkap (dengan slug) memberi metadata penuh.
 *   - Link video punya token yang cepat kedaluwarsa; skrip selalu ambil ulang dari halaman.
 */

const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const BASE = 'https://www.xnxx.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const MAX_RETRY = 3;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fail(message, code = 400) {
  return { status: false, creator: 'Hady', code, message, result: null };
}

function htmlDecode(s) {
  if (!s) return s;
  return String(s)
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lpar;/g, '(')
    .replace(/&rpar;/g, ')')
    .replace(/&colon;/g, ':')
    .replace(/&comma;/g, ',')
    .replace(/&excl;/g, '!')
    .replace(/&quest;/g, '?')
    .replace(/&period;/g, '.')
    .replace(/&ndash;/g, '\u2013')
    .replace(/&mdash;/g, '\u2014')
    .replace(/&hellip;/g, '\u2026')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .trim();
}

function num(s) {
  if (s === undefined || s === null) return null;
  const n = Number(String(s).replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function hms(seconds) {
  if (!Number.isFinite(seconds)) return null;
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h, m, sec].map((v) => String(v).padStart(2, '0')).join(':');
}

function parseViews(text) {
  if (!text) return null;
  const m = String(text).trim().match(/^([\d.,]+)\s*([kmb])?/i);
  if (!m) return null;
  const base = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(base)) return null;
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1;
  return Math.round(base * mult);
}

function parseDuration(text) {
  if (!text) return null;
  let total = 0;
  let found = false;
  const h = String(text).match(/(\d+)\s*h/i);
  const m = String(text).match(/(\d+)\s*min/i);
  const s = String(text).match(/(\d+)\s*sec/i);
  if (h) { total += Number(h[1]) * 3600; found = true; }
  if (m) { total += Number(m[1]) * 60; found = true; }
  if (s) { total += Number(s[1]); found = true; }
  return found ? total : null;
}

function parseId(input) {
  const raw = String(input || '').trim();
  let m = raw.match(/video[-.]([a-z0-9]+)/i) || raw.match(/embedframe\/([a-z0-9]+)/i) || raw.match(/embed\/([a-z0-9]+)/i);
  if (m) return m[1].toLowerCase();
  if (/^[a-z0-9]{5,16}$/i.test(raw)) return raw.toLowerCase();
  return null;
}

async function getPage(url) {
  let lastError = null;
  for (let attempt = 1; attempt <= MAX_RETRY; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: {
          'user-agent': UA,
          'accept-language': 'en-US,en;q=0.9',
          accept: 'text/html,application/xhtml+xml',
          referer: BASE + '/',
        },
      });
      if (res.status === 429 || res.status >= 500) {
        const ra = Number(res.headers.get('retry-after'));
        const wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : attempt * 2000;
        lastError = `HTTP ${res.status}`;
        if (attempt < MAX_RETRY) {
          await sleep(Math.min(wait, 15000));
          continue;
        }
        return { error: fail(`Situs membatasi permintaan (${lastError}). Coba lagi nanti.`, 429) };
      }
      if (!res.ok) return { error: fail(`Halaman gagal dimuat (HTTP ${res.status}).`, res.status) };
      const html = await res.text();
      return { html };
    } catch (e) {
      lastError = e.message;
      if (attempt < MAX_RETRY) await sleep(attempt * 1500);
    }
  }
  return { error: fail(`Gagal terhubung ke situs: ${lastError}`, 502) };
}

function metaContent(html, key) {
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${esc}["'][^>]+content=["']([^"']*)["']`, 'i');
  const m = html.match(re);
  return m ? htmlDecode(m[1]) : null;
}

function playerString(html, fn) {
  const m = html.match(new RegExp(`html5player\\.set${fn}\\(\\s*'([^']*)'\\s*\\)`));
  return m ? htmlDecode(m[1]) : null;
}

function ldJson(html) {
  const re = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    try {
      const obj = JSON.parse(m[1]);
      if (obj && (obj['@type'] === 'VideoObject' || obj.contentUrl)) return obj;
    } catch (_) {
      /* lewati blok JSON yang rusak */
    }
  }
  return null;
}

function tagsAndStars(html) {
  const tags = [];
  const pornstars = [];
  const re = /<a class="is-(keyword|pornstar)"[^>]*>([^<]*)<\/a>/g;
  let m;
  while ((m = re.exec(html))) {
    const name = htmlDecode(m[2]);
    if (!name || tags.includes(name) || pornstars.includes(name)) continue;
    (m[1] === 'pornstar' ? pornstars : tags).push(name);
  }
  return { tags, pornstars };
}

function ldDuration(ld) {
  const m = String((ld && ld.duration) || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return null;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

function baseResult(html, id) {
  const ld = ldJson(html) || {};
  return {
    id,
    url: metaContent(html, 'og:url') || null,
    embed_url: `${BASE}/embedframe/${id}`,
    thumbnail: htmlDecode(ld.thumbnailUrl || metaContent(html, 'og:image') || playerString(html, 'ThumbUrl') || '') || null,
    uploader: playerString(html, 'UploaderName'),
    video: {
      low: playerString(html, 'VideoUrlLow') || htmlDecode(ld.contentUrl || '') || null,
      high: playerString(html, 'VideoUrlHigh') || htmlDecode(ld.contentUrl || '') || null,
      hls: playerString(html, 'VideoHLS'),
    },
  };
}

function parseFull(html, id) {
  const ld = ldJson(html) || {};
  const base = baseResult(html, id);
  const durSec = num(metaContent(html, 'og:duration')) ?? ldDuration(ld);

  const votes = html.match(/vote-action-good[\s\S]{0,200}?<span class="value">([\d,.]+)<\/span>[\s\S]{0,400}?vote-action-bad[\s\S]{0,200}?<span class="value">([\d,.]+)<\/span>/);
  const rating = html.match(/rating-box value">([\d.]+)%/);
  const comments = html.match(/title="Comments"[\s\S]{0,200}?<span class="value">([\d,.]+)<\/span>/);
  const { tags, pornstars } = tagsAndStars(html);
  const stat = Array.isArray(ld.interactionStatistic) ? ld.interactionStatistic[0] : ld.interactionStatistic;

  return {
    ...base,
    title: htmlDecode(ld.name || metaContent(html, 'og:title') || playerString(html, 'VideoTitle') || '') || null,
    title_full: playerString(html, 'VideoTitle'),
    description: htmlDecode(ld.description || metaContent(html, 'description') || '') || null,
    duration: durSec,
    duration_hms: hms(durSec),
    upload_date: ld.uploadDate || null,
    preview: {
      mosaic: playerString(html, 'ThumbSlide'),
      mosaic_big: playerString(html, 'ThumbSlideBig'),
      mosaic_minute: playerString(html, 'ThumbSlideMinute'),
    },
    stats: {
      views: num(stat && stat.userInteractionCount),
      rating_percent: rating ? Number(rating[1]) : null,
      likes: votes ? num(votes[1]) : null,
      dislikes: votes ? num(votes[2]) : null,
      comments: comments ? num(comments[1]) : null,
    },
    pornstars,
    tags,
    keywords: (metaContent(html, 'keywords') || '').split(',').map((s) => s.trim()).filter(Boolean),
    partial: false,
  };
}

function parseEmbed(html, id) {
  const base = baseResult(html, id);
  const title = playerString(html, 'VideoTitle');
  return {
    ...base,
    title: title ? title.split(' ~ ')[0].trim() : null,
    title_full: title,
    duration: null,
    duration_hms: null,
    stats: { views: null, rating_percent: null, likes: null, dislikes: null, comments: null },
    tags: [],
    pornstars: [],
    partial: true,
    note: 'Metadata terbatas. Kirim URL video lengkap (dengan slug) untuk views, rating, durasi, dan tags.',
  };
}

function parseSearch(html, query) {
  const results = [];
  const chunks = html.split('<div id="video_').slice(1);
  for (const chunk of chunks) {
    const head = chunk.slice(0, 3500);
    const eid = (head.match(/^([a-z0-9]+)"/i) || [])[1];
    const href = (head.match(/<a href="(\/video-[^"]+)"/) || [])[1];
    if (!eid || !href) continue;
    const title = htmlDecode((head.match(/<a href="\/video-[^"]+"[^>]*title="([^"]*)"/) || [])[1] || '');
    const thumb = (head.match(/data-src="([^"]+)"/) || [])[1] || null;
    const mosaic = (head.match(/data-mzl="([^"]+)"/) || [])[1] || null;
    const preview = (head.match(/data-pvv="([^"]+)"/) || [])[1] || null;
    const meta = (head.match(/<p class="metadata">([\s\S]*?)<\/p>/) || [])[1] || '';
    const duration = parseDuration(meta);
    const quality = (meta.match(/(\d{3,4})p/) || [])[1];
    const rating = (meta.match(/superfluous">([\d.]+)%/) || [])[1];

    results.push({
      id: eid,
      title,
      url: BASE + href,
      duration,
      duration_hms: hms(duration),
      quality: quality ? `${quality}p` : null,
      rating_percent: rating ? Number(rating) : null,
      views: parseViews((meta.match(/<span class="right">\s*([\d.,]+[kmb]?)/i) || [])[1]),
      thumbnail: thumb,
      mosaic,
      preview,
    });
  }
  const total = html.match(/([\d,]+)\s+results?/i);
  return {
    query,
    total: total ? num(total[1]) : null,
    count: results.length,
    videos: results,
  };
}

async function search(query, page = 1) {
  const q = String(query || '').trim();
  if (!q) return fail('Query kosong. Contoh: node xnxx.js "milf"');
  const clean = q.replace(/^search\s+/i, '');
  const p = Math.max(1, Number(page) || 1);
  const url = `${BASE}/search/${encodeURIComponent(clean).replace(/%20/g, '+')}${p > 1 ? `/${p}` : ''}`;
  const { html, error } = await getPage(url);
  if (error) return error;
  const data = parseSearch(html, clean);
  if (!data.videos.length) {
    return { status: false, creator: 'Hady', code: 404, message: `Tidak ada hasil untuk "${clean}".`, result: null };
  }
  return { status: true, creator: 'Hady', result: { ...data, page: p, url } };
}

function safeName(s, fallback = 'video') {
  const clean = String(s || '')
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 90);
  return clean || fallback;
}

function uniquePath(dir, base) {
  let target = path.join(dir, base);
  const ext = path.extname(base);
  const stem = target.slice(0, target.length - ext.length);
  let i = 1;
  while (fs.existsSync(target)) {
    target = `${stem}_${i}${ext}`;
    i += 1;
  }
  return target;
}

async function downloadTo(url, dest, referer) {
  const res = await fetch(url, {
    headers: { 'user-agent': UA, referer, accept: '*/*' },
    redirect: 'follow',
  });
  if (!res.ok || !res.body) throw new Error(`Download gagal (HTTP ${res.status})`);

  const total = Number(res.headers.get('content-length')) || 0;
  let done = 0;
  let lastTick = 0;
  const body = Readable.fromWeb(res.body);
  body.on('data', (chunk) => {
    done += chunk.length;
    const now = Date.now();
    if (now - lastTick > 700) {
      lastTick = now;
      const mb = (done / 1048576).toFixed(1);
      const pct = total ? ` (${Math.round((done / total) * 100)}%)` : '';
      process.stderr.write(`\rDownload ${mb} MB${pct}   `);
    }
  });

  await pipeline(body, fs.createWriteStream(dest));
  process.stderr.write('\r');
  return { bytes: done, contentType: res.headers.get('content-type') };
}

async function hlsPlaylist(m3u8Url, referer, depth = 0) {
  const res = await fetch(m3u8Url, { headers: { 'user-agent': UA, referer } });
  if (!res.ok) throw new Error(`Playlist HLS gagal (HTTP ${res.status})`);
  const text = await res.text();
  const base = m3u8Url.slice(0, m3u8Url.lastIndexOf('/') + 1);
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const resolve = (l) => (/^https?:\/\//i.test(l) ? l : base + l);

  // Playlist induk: pilih varian terakhir (bitrate tertinggi), lalu ulang.
  if (/#EXT-X-STREAM-INF/i.test(text)) {
    const variants = lines.filter((l) => !l.startsWith('#'));
    if (!variants.length || depth >= 3) throw new Error('Playlist HLS tidak berisi varian.');
    return hlsPlaylist(resolve(variants[variants.length - 1]), referer, depth + 1);
  }
  return lines.filter((l) => !l.startsWith('#')).map(resolve);
}

async function downloadHls(m3u8Url, dest, referer) {
  const segments = await hlsPlaylist(m3u8Url, referer);
  if (!segments.length) throw new Error('Playlist HLS tidak berisi segmen.');

  const out = fs.createWriteStream(dest);
  let bytes = 0;
  try {
    for (let i = 0; i < segments.length; i += 1) {
      const seg = await fetch(segments[i], { headers: { 'user-agent': UA, referer } });
      if (!seg.ok) throw new Error(`Segmen ${i + 1} gagal (HTTP ${seg.status})`);
      const buf = Buffer.from(await seg.arrayBuffer());
      bytes += buf.length;
      if (!out.write(buf)) await new Promise((r) => out.once('drain', r));
      process.stderr.write(`\rDownload segmen ${i + 1}/${segments.length}   `);
    }
    process.stderr.write('\r');
  } finally {
    await new Promise((r) => out.end(r));
  }
  return { bytes, segments: segments.length };
}

async function download(params) {
  const { input, outDir = 'downloads', quality = 'high', infoOnly = false, forceHls = false } = params;
  const raw = String(input || '').trim();
  const id = parseId(raw);
  if (!id) return fail('URL atau ID video tidak valid. Contoh: node xnxx.js "https://www.xnxx.com/video-1j3kx7c2/slug"');

  const isFullUrl = /^https?:\/\/[^/]*xnxx\.[a-z.]+\/video-/i.test(raw);
  const url = isFullUrl ? raw : `${BASE}/embedframe/${id}`;
  const { html, error } = await getPage(url);
  if (error) return error;

  const result = isFullUrl ? parseFull(html, id) : parseEmbed(html, id);
  if (!result.title) return fail('Metadata video tidak ditemukan. Video mungkin sudah dihapus.', 404);
  if (!result.url) result.url = isFullUrl ? raw : null;

  if (infoOnly) return { status: true, creator: 'Hady', result: { ...result, download: null } };

  const source = quality === 'low' ? result.video.low : (result.video.high || result.video.low);
  const useHls = forceHls && Boolean(result.video.hls);
  const dir = path.resolve(process.cwd(), outDir);
  fs.mkdirSync(dir, { recursive: true });

  const start = Date.now();
  let file;
  try {
    if (useHls) {
      file = uniquePath(dir, `${safeName(result.title)}_${id}.ts`);
      await downloadHls(result.video.hls, file, result.url || url);
    } else if (source) {
      file = uniquePath(dir, `${safeName(result.title)}_${id}.mp4`);
      await downloadTo(source, file, result.url || url);
    } else if (result.video.hls) {
      file = uniquePath(dir, `${safeName(result.title)}_${id}.ts`);
      await downloadHls(result.video.hls, file, result.url || url);
    } else {
      return fail('Link video tidak ditemukan di halaman.', 404);
    }
  } catch (e) {
    try { if (file && fs.existsSync(file)) fs.unlinkSync(file); } catch (_) { /* abaikan */ }
    return fail(`Download gagal: ${e.message}`, 502);
  }

  const stat = fs.statSync(file);
  return {
    status: true,
    creator: 'Hady',
    result: {
      ...result,
      download: {
        file,
        size_bytes: stat.size,
        size_mb: Number((stat.size / 1048576).toFixed(2)),
        quality: useHls ? 'hls' : quality,
        source: useHls ? result.video.hls : source,
        seconds: Number(((Date.now() - start) / 1000).toFixed(1)),
      },
    },
  };
}

function parseArgs(argv) {
  const args = [...argv];
  const opts = { outDir: 'downloads', quality: 'high', infoOnly: false, forceHls: false, page: 1, mode: null };
  const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--info' || a === '--no-download') opts.infoOnly = true;
    else if (a === '--hls') opts.forceHls = true;
    else if (a === '--quality') opts.quality = (args[++i] || 'high').toLowerCase();
    else if (a.startsWith('--quality=')) opts.quality = a.split('=')[1].toLowerCase();
    else if (a === '--out' || a === '-o') opts.outDir = args[++i] || 'downloads';
    else if (a.startsWith('--out=')) opts.outDir = a.split('=')[1];
    else if (a === '--page' || a === '-p') opts.page = Number(args[++i]) || 1;
    else if (a.startsWith('--page=')) opts.page = Number(a.split('=')[1]) || 1;
    else if (a === '--search' || a === '-s') opts.mode = 'search';
    else rest.push(a);
  }
  opts.input = rest.join(' ').trim();
  return opts;
}

module.exports = { xnxx: download, search, download };

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.input) {
    console.log(JSON.stringify(fail('Masukkan query atau URL. Contoh: node xnxx.js "milf"  |  node xnxx.js "https://www.xnxx.com/video-1j3kx7c2/slug"'), null, 2));
    process.exit(1);
  }

  const looksUrl = /^https?:\/\//i.test(opts.input);
  const isSearch = opts.mode === 'search' || (!looksUrl && !parseId(opts.input));

  const task = isSearch ? search(opts.input, opts.page) : download(opts);
  task
    .then((out) => {
      console.log(JSON.stringify(out, null, 2));
      if (!out.status) process.exit(1);
    })
    .catch((e) => {
      console.log(JSON.stringify(fail(`Kesalahan tak terduga: ${e.message}`, 500), null, 2));
      process.exit(1);
    });
}