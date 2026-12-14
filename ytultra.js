/*
 * ytultra.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://www.ytultra.com
 */

/**
 * ytultra.com - YouTube Video Downloader
 * Creator: Hady
 * Base: https://www.ytultra.com/id/youtube-video-downloader/
 * API:  https://api.ytultra.com/ikool (signed request v2 / HMAC-SHA256)
 *
 * Usage:
 *   node ytultra.js <url>
 *   node ytultra.js <url> <kualitas>        contoh: 720p, 480p, 4K, 1080p
 */

const crypto = require("crypto");

const META = { creator: "Hady" };
const API = "https://api.ytultra.com/ikool";
const DL_ENDPOINT = `${API}/youtube/download`;
const MERGE_ENDPOINT = `${API}/media/download/merge`;
const PAGE = "https://www.ytultra.com/id/youtube-video-downloader/";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const LANG = "en";

/* ------------------------------------------------------------------ */
/* Request signing (dari bundle JS ytultra: modul 46919 -> signedFetch) */
/* ------------------------------------------------------------------ */

const SEED_R = [81, 126, 91, 189, 251, 6, 125, 91, 232, 23, 172, 71, 137, 207, 234, 102, 104, 193, 132, 209, 111, 228, 140];
const SEED_A = [55, 66, 156];

function buildKey() {
  const key = Buffer.alloc(SEED_R.length);
  let sum = 0;
  for (let i = 0; i < SEED_R.length; i++) {
    const ob = (31 * i + 85) & 255;
    key[i] = (SEED_R[i] ^ SEED_A[i % SEED_A.length] ^ ob) & 255;
    sum = (sum + key[i]) % 251;
  }
  if (sum !== 54) throw new Error("Request transport unavailable.");
  return key;
}

const HMAC_KEY = buildKey();

function hashBody(body) {
  if (body === null || body === undefined || body === "") return "";
  return crypto.createHash("sha256").update(body).digest("hex");
}

function canonicalQuery(url) {
  const raw = url.search.replace(/^\?/, "");
  if (!raw) return "";
  return raw
    .split("&")
    .map((kv) => {
      const i = kv.indexOf("=");
      return i < 0 ? [kv, ""] : [kv.slice(0, i), kv.slice(i + 1)];
    })
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
}

async function signedFetch(target, opts = {}) {
  const url = new URL(target);
  const method = (opts.method || "GET").toUpperCase();
  const body = typeof opts.body === "string" ? opts.body : opts.body ? String(opts.body) : null;

  const timestamp = Date.now();
  const nonce = crypto.randomBytes(16).toString("hex");
  const query = canonicalQuery(url);
  const payloadHash = hashBody(body);

  const canonical = [method, url.pathname, query, payloadHash, timestamp, nonce, LANG].join("\n");
  const epochKey = crypto.createHmac("sha256", HMAC_KEY).update(`v2|${Math.floor(timestamp / 10000)}`).digest();
  const sign = crypto.createHmac("sha256", epochKey).update(canonical).digest("hex");

  const headers = Object.assign({}, opts.headers, {
    Lang: LANG,
    Timestamp: String(timestamp),
    Nonce: nonce,
    Sign: sign,
    "X-App-Id": "2",
    "User-Agent": UA,
    Origin: "https://www.ytultra.com",
    Referer: PAGE,
  });

  return fetch(target, { ...opts, headers });
}

async function readJson(res) {
  return await res.json().catch(() => null);
}

/* ------------------------------------------------------------------ */
/* Util                                                                */
/* ------------------------------------------------------------------ */

function extractVideoId(input) {
  const s = String(input || "").trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(
    /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/))([A-Za-z0-9_-]{11})/
  );
  return m ? m[1] : null;
}

function parseDuration(raw) {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  if (!t) return null;
  if (/^\d+(?:\.\d+)?$/.test(t)) {
    const n = Number(t);
    return n > 0 ? Math.floor(n) : null;
  }
  const parts = t.split(":").map(Number);
  if ((parts.length === 2 || parts.length === 3) && parts.every(Number.isFinite) && parts.every((n) => n >= 0)) {
    const sec = parts.reduce((acc, n) => acc * 60 + n, 0);
    return sec > 0 ? sec : null;
  }
  return null;
}

function formatDuration(seconds) {
  if (!seconds && seconds !== 0) return null;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function formatSize(bytes) {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(2)} GB`;
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function isAudioFormat(format) {
  const t = String(format || "").toLowerCase();
  return /kbps|audio only|audio-only|\.m4a\]|\.mp3\]|\.aac\]|\.weba\]|weba|opus/i.test(t);
}

function urlParam(url, key) {
  try {
    const n = Number(new URL(url).searchParams.get(key));
    return Number.isFinite(n) && n > 0 ? n : undefined;
  } catch {
    return undefined;
  }
}

const IAGIT_BITRATE = { 139: 48, 140: 128, 141: 256, 249: 50, 250: 70, 251: 160 };

function calcBitrate(media, duration) {
  const itag = urlParam(media.url, "itag");
  const mapped = IAGIT_BITRATE[itag];
  if (mapped) return `${mapped}kbps`;
  const clen = urlParam(media.url, "clen");
  const dur = urlParam(media.url, "dur") ?? duration;
  if (!clen || !dur) return null;
  const kbps = (8 * clen) / dur / 1000;
  return Number.isFinite(kbps) && kbps > 0 ? `${kbps.toFixed(1)}kbps` : null;
}

function normalizeQuality(media, format) {
  const q = String(media.quality || "").trim();
  if (q) return q;
  const m = String(format).match(/(?:^|\s)(4k|2k|\d{2,4}p)(?=\s|$|\()/i);
  if (!m) return null;
  const r = m[1];
  return /^\d/.test(r) ? r.toLowerCase() : r.toUpperCase();
}

function mapMedia(media, duration) {
  const format = String(media.format || "");
  const fileSize =
    typeof media.fileSize === "number" && Number.isFinite(media.fileSize) && media.fileSize >= 0
      ? media.fileSize
      : null;
  const sizeStr = typeof media.sizeStr === "string" ? media.sizeStr.trim() : "";
  const sizeFromFormat = format.match(/(?:^|[(])(\d+(?:[.,]\d+)?\s*(?:B|KB|MB|GB|TB))(?=[)]|$)/i)?.[1];
  const extMatch = format.match(/\[\.(\w+)\]/i);
  const extension = (extMatch?.[1] || "mp4").toLowerCase();
  const sizeText =
    sizeStr && /^\d+(?:[.,\d])*\s*(?:B|KB|MB|GB|TB)$/i.test(sizeStr)
      ? sizeStr
      : fileSize !== null
        ? formatSize(fileSize)
        : sizeFromFormat || "";

  return {
    quality: normalizeQuality(media, format),
    format: format.trim() || null,
    extension,
    type: isAudioFormat(format) ? "audio" : "video",
    size: fileSize,
    sizeText: sizeText || null,
    bitrate: isAudioFormat(format) ? calcBitrate(media, duration) : null,
    locked: media.locked === true,
    requiresMerge: media.requiresMerge === true || undefined,
    url: typeof media.url === "string" && media.url ? media.url : null,
  };
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

function normalizeQualityArg(raw) {
  const q = String(raw || "").trim().toLowerCase();
  if (!q) return null;
  const alias = { "4k": "2160p", "2k": "1440p", fhd: "1080p", hd: "720p", sd: "480p" };
  if (alias[q]) return alias[q];
  if (/^\d{3,4}$/.test(q)) return `${q}p`;
  if (/^\d{3,4}p$/.test(q)) return q;
  return q;
}

function errMsg(data, fallback) {
  if (!data) return fallback;
  return data.msg || data.message || data.error || (data.data && data.data.error) || fallback;
}

async function resolveTask(url, signal) {
  const headers = { "Content-Type": "application/json" };
  const body = JSON.stringify({ url });

  const startRes = await signedFetch(`${DL_ENDPOINT}/resolve`, {
    method: "POST",
    headers,
    body,
    signal,
    cache: "no-store",
  });
  const start = await readJson(startRes);
  if (!startRes.ok || String(start?.code) !== "0000" || !start?.data?.taskId) {
    throw new Error(errMsg(start, "Tidak dapat memulai pemrosesan video."));
  }

  const taskId = start.data.taskId;
  let data = start.data;

  const wait = (ms) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) {
        const e = new Error("Aborted.");
        e.name = "AbortError";
        return reject(e);
      }
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        const e = new Error("Aborted.");
        e.name = "AbortError";
        reject(e);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });

  for (let i = 0; data?.status === "processing"; i++) {
    if (i > 150) throw new Error("Pemrosesan video timeout. Coba lagi.");
    await wait(2000);
    const pollRes = await signedFetch(`${DL_ENDPOINT}/resolve/${encodeURIComponent(taskId)}`, {
      method: "GET",
      headers,
      signal,
      cache: "no-store",
    });
    const poll = await readJson(pollRes);
    if (!pollRes.ok || String(poll?.code) !== "0000" || !poll?.data) {
      throw new Error(errMsg(poll, "Tidak dapat memeriksa pemrosesan video."));
    }
    data = poll.data;
  }

  const result = data?.result;
  if (!result || String(result.code) !== "0000") {
    throw new Error(errMsg(result, "Video tidak dapat diproses."));
  }
  return result;
}

async function fetchVideoPayload(videoUrl) {
  let res = await signedFetch(DL_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: videoUrl }),
    cache: "no-store",
  });
  let json = await readJson(res);

  // code 5023 -> video sedang diproses, tunggu lewat endpoint resolve
  if (res.ok && String(json?.code) === "5023") {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("Pemrosesan video timeout.")), 35000);
    try {
      json = await resolveTask(videoUrl, controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  if (!res.ok || !json || String(json.code) !== "0000") {
    throw new Error(errMsg(json, "Gagal mengambil info video."));
  }
  return json.data || {};
}

/* Gabungkan stream video + audio (untuk format yang butuh merge) */
async function mergeUrl(videoUrl, quality, signal) {
  const headers = { "Content-Type": "application/json" };
  const res = await signedFetch(MERGE_ENDPOINT, {
    method: "POST",
    headers,
    body: JSON.stringify({ url: videoUrl, quality }),
    signal,
  });
  const json = await readJson(res);

  if (res.status === 401) throw new Error("AUTH_EXPIRED");
  if (res.status === 403 || String(json?.code) === "5019") {
    const e = new Error("Format ini butuh akun premium (HD locked).");
    e.code = "HD_LOCKED";
    throw e;
  }
  if (!res.ok || !json || (json.code !== null && json.code !== undefined && String(json.code) !== "0000" && json.code !== 0) || json.success === false) {
    throw new Error(errMsg(json, "Gagal menyiapkan file unduhan."));
  }

  const pick = (obj) => {
    const o = obj && typeof obj === "object" ? obj : {};
    const first = Array.isArray(o.medias) && o.medias[0] && typeof o.medias[0] === "object" ? o.medias[0] : {};
    const clean = (v) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
    return [o.url, o.downloadUrl, o.mergedUrl, first.url].map(clean).find(Boolean);
  };

  const direct = pick(json) || pick(json.data || {});
  if (direct) return direct;

  const data = json && typeof json.data === "object" ? json.data : {};
  const taskId = typeof data.taskId === "string" ? data.taskId.trim() : typeof json?.taskId === "string" ? json.taskId.trim() : "";
  if (!taskId) throw new Error(errMsg(json, "Server tidak mengembalikan tautan unduhan."));

  const status = (o) => String((o && o.data && o.data.status) || (o && o.status) || "").toLowerCase();

  for (let i = 0; i < 150; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const pollRes = await signedFetch(`${MERGE_ENDPOINT}/${encodeURIComponent(taskId)}`, {
      method: "GET",
      headers: { "Content-Type": "application/json" },
      signal,
      cache: "no-store",
    });
    const poll = await readJson(pollRes);
    if (pollRes.status === 401) throw new Error("AUTH_EXPIRED");
    if (pollRes.status === 403 || String(poll?.code) === "5019") {
      const e = new Error("Format ini butuh akun premium (HD locked).");
      e.code = "HD_LOCKED";
      throw e;
    }
    if (pollRes.status >= 500 && pollRes.status <= 599) continue;
    if (!pollRes.ok || !poll || (poll.code !== null && poll.code !== undefined && String(poll.code) !== "0000" && poll.code !== 0) || poll.success === false) {
      throw new Error(errMsg(poll, "Gagal menyiapkan file unduhan."));
    }
    const found = pick(poll) || pick(poll.data || {});
    const st = status(poll);
    if (found) return found;
    if (st === "completed" || st === "success") {
      throw new Error("Server menyelesaikan proses tanpa tautan unduhan.");
    }
    if (st === "failed" || st === "error") throw new Error(errMsg(poll, "Gagal menyiapkan file unduhan."));
  }
  throw new Error("Penyiapan unduhan timeout. Coba lagi.");
}

/* Metadata cadangan dari YouTube oEmbed (kalau API kosong) */
async function fetchOembed(watchUrl) {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
      { headers: { "User-Agent": UA } }
    );
    if (!res.ok) return null;
    const j = await res.json().catch(() => null);
    return j ? { title: j.title || null, thumbnail: j.thumbnail_url || null, author: j.author_name || null } : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

async function downloadInfo(input, qualityFilter) {
  const videoId = extractVideoId(input);
  if (!videoId) throw new Error("URL YouTube tidak valid.");
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;

  // API kadang mengembalikan title/duration null -> coba ulang
  let data = await fetchVideoPayload(watchUrl);
  for (let i = 0; i < 2 && !data.title; i++) {
    const retry = await fetchVideoPayload(watchUrl).catch(() => null);
    if (retry && retry.title) data = retry;
  }
  if (!data.title) {
    const meta = await fetchOembed(watchUrl);
    if (meta) {
      data.title = meta.title || data.title;
      data.imageUrl = data.imageUrl || meta.thumbnail;
      data.channel = meta.author || undefined;
    }
  }

  const duration = parseDuration(data.duration);
  const medias = Array.isArray(data.medias) ? data.medias : [];

  const items = medias.map((m) => mapMedia(m, duration));
  const videos = items.filter((i) => i.type === "video");
  const audios = items.filter((i) => i.type === "audio");

  if (!videos.length && !audios.length) throw new Error("Tidak ada opsi unduhan untuk video ini.");

  // Tautan untuk format yang butuh merge / tidak punya url langsung
  const needsMerge = (item) => !item.url && !item.locked && (qualityFilter ? true : item.requiresMerge === true);

  for (const item of [...videos, ...audios]) {
    if (!needsMerge(item)) continue;
    try {
      item.url = await mergeUrl(watchUrl, item.quality || qualityFilter || "720p");
    } catch (e) {
      if (e && e.code === "HD_LOCKED") {
        item.locked = true;
        item.url = null;
      } else {
        item.error = e.message;
      }
    }
  }

  let outVideos = videos;
  let outAudios = audios;

  if (qualityFilter) {
    const q = qualityFilter.toLowerCase();
    const match = (i) => String(i.quality || "").toLowerCase() === q;
    outVideos = videos.filter(match);
    outAudios = audios.filter(match);
    if (!outVideos.length && !outAudios.length) {
      const available = [...new Set(items.map((i) => i.quality).filter(Boolean))].join(", ");
      throw new Error(`Kualitas "${qualityFilter}" tidak tersedia. Tersedia: ${available}`);
    }
  }

  const strip = (i) => ({
    quality: i.quality,
    format: i.format,
    extension: i.extension,
    size: i.size,
    sizeText: i.sizeText,
    bitrate: i.bitrate || undefined,
    locked: i.locked,
    requiresMerge: i.requiresMerge || undefined,
    url: i.url,
    error: i.error,
  });

  return {
    videoId,
    url: watchUrl,
    title: data.title || "Unknown",
    channel: data.channel || undefined,
    thumbnail:
      data.imageUrl || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    duration,
    durationText: formatDuration(duration),
    hd: data.hdLifetime === true,
    qualityFilter: qualityFilter || null,
    total: outVideos.length + outAudios.length,
    videos: outVideos.map(strip),
    audios: outAudios.map(strip),
  };
}

function showHelp() {
  console.log(`ytultra.com YouTube Downloader - Creator: Hady

Usage:
  node ytultra.js <url>
  node ytultra.js <url> <kualitas>

Contoh:
  node ytultra.js https://youtu.be/UIuBtl4rz0E?si=ODRVNYswQv7rYZsd
  node ytultra.js https://youtu.be/UIuBtl4rz0E?si=ODRVNYswQv7rYZsd 720p

Kualitas umum: 2160p, 1440p, 1080p, 720p, 480p, 360p, 240p, 144p, 4K, 2K`);
}

async function run() {
  const args = process.argv.slice(2).filter((a) => !/^(-{1,2})/i.test(a));

  if (!args.length || args[0] === "help" || process.argv.includes("--help") || process.argv.includes("-h")) {
    showHelp();
    process.exit(args.length ? 0 : 1);
  }

  const url = args[0];
  const quality = args[1] ? normalizeQualityArg(args[1]) : null;

  try {
    const result = await downloadInfo(url, quality);
    console.log(JSON.stringify({ status: true, creator: META.creator, result }, null, 2));
  } catch (err) {
    console.log(
      JSON.stringify({ status: false, creator: META.creator, error: err.message || String(err) }, null, 2)
    );
    process.exit(1);
  }
}

if (require.main === module) run();

module.exports = { downloadInfo, signedFetch, extractVideoId };
