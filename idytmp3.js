/*
 * idytmp3.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://id.ytmp3.mobi
 */

'use strict';

const crypto = require('node:crypto');

const SITE = 'https://id.ytmp3.mobi';
const PAGE = `${SITE}/vkO/`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Default quality from the site config: mp3 192 kbps, mp4 720p.
const QUALITY = { mp3: 192, mp4: 720 };

// Error codes from https://ytmp3.mobi/errors plus the ones seen on the API.
const ERRORS = {
  1: 'Server sedang maintenance, coba lagi beberapa menit',
  2: 'Video diblokir karena permintaan DMCA',
  3: 'Video tidak tersedia lagi di YouTube atau berupa siaran langsung',
  11: 'Video tidak tersedia di lokasi server',
  12: 'Video dibatasi umur',
  13: 'Video lebih panjang dari batas',
  14: 'Terjadi kesalahan konversi, coba lagi beberapa menit',
  30: 'Situs menolak permintaan dari lokasi/IP ini (proxy tidak tersedia)',
  33: 'Akses langsung ditolak, harus lewat halaman web',
};

/**
 * Read a YouTube video ID from a link or a bare ID.
 * @param {string} input
 */
function parseInput(input) {
  const text = String(input || '').trim();
  if (!text) throw new Error('URL atau ID kosong');

  const patterns = [
    /(?:youtu\.be\/)([A-Za-z0-9_-]{11})/,
    /(?:[\w-]+\.)?youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#\s]*&)?v=|embed\/|shorts\/|live\/|v\/|e\/)([A-Za-z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return m[1];
  }

  if (/^[A-Za-z0-9_-]{11}$/.test(text)) return text;

  throw new Error('Bukan link YouTube atau ID video yang valid');
}

/**
 * Decode the site config. It is base64 with a small XOR, then JSON.
 * @param {string} text
 */
function decodeConfig(text) {
  const raw = String(text).match(/"[A-Za-z0-9+/=]{200,}"/g) || [];

  for (const item of raw) {
    const buf = Buffer.from(item.slice(1, -1), 'base64');
    const plain = Buffer.from(buf.map((byte, i) => (byte ^ ((31 * i + 7) & 0xff)) & 0xff));
    const out = plain.toString('utf8');

    if (!out.trim().startsWith('{')) continue;
    try {
      return JSON.parse(out);
    } catch {
      // Not this one, try the next.
    }
  }

  throw new Error('Config situs tidak ditemukan');
}

/**
 * Read the site config from the page and its script.
 */
async function getConfig() {
  const page = await fetch(PAGE, {
    headers: {
      'user-agent': UA,
      accept: 'text/html,application/xhtml+xml',
      'accept-language': 'id,en;q=0.9',
    },
    signal: AbortSignal.timeout(30000),
  });

  if (!page.ok) throw new Error(`Gagal membuka halaman (HTTP ${page.status})`);
  const html = await page.text();

  const path = html.match(/\/js\/[a-z0-9]+\/ytmp3\.js/)?.[0];
  if (!path) throw new Error('Script situs tidak ditemukan');

  const res = await fetch(`${SITE}${path}`, {
    headers: { 'user-agent': UA, accept: '*/*', referer: PAGE },
    signal: AbortSignal.timeout(60000),
  });

  if (!res.ok) throw new Error(`Gagal membuka script (HTTP ${res.status})`);
  const cfg = decodeConfig(await res.text());

  return {
    api: cfg.api || 'https://api.ymcdn.org',
    quality: { ...QUALITY, ...(cfg.quality || {}) },
    lang: cfg.lang || 'id',
    guard: {
      challenge: cfg.ep?.pass || '/api/attest/challenge',
      session: cfg.ep?.session || '/api/attest',
    },
  };
}

/**
 * Solve the guard proof of work: find a nonce where sha256(id:nonce)
 * starts with the given number of zero bits.
 * @param {string} id
 * @param {number} bits
 */
function solvePow(id, bits) {
  const started = Date.now();
  const limit = 2 ** (32 - Number(bits || 0));

  for (let nonce = 0; nonce < 50000000; nonce += 1) {
    const hash = crypto.createHash('sha256').update(`${id}:${nonce}`).digest();
    if (hash.readUInt32BE(0) < limit) {
      return { nonce: String(nonce), ms: Date.now() - started, it: nonce + 1 };
    }
  }

  throw new Error('Gagal menyelesaikan verifikasi (PoW)');
}

/**
 * Browser signals the guard expects. Values look like a normal Chrome desktop.
 * @param {string} lang
 */
function buildSignals(lang) {
  const langs = [lang === 'id' ? 'id-ID' : lang, lang === 'id' ? 'id' : 'en-US', 'en-US', 'en'];

  return {
    v: 1,
    nav: {
      ua: UA,
      plat: 'Win32',
      lang: langs[0],
      langs: [...new Set(langs)].slice(0, 4),
      hc: 8,
      dm: 8,
      mtp: 0,
      wd: false,
      ce: true,
      vnd: 'Google Inc.',
    },
    scr: { w: 1920, h: 1080, aw: 1920, ah: 1040, cd: 24, dpr: 1, iw: 1920, ih: 951, ow: 1920, oh: 1080, or: '' },
    tz: { n: 'Asia/Jakarta', o: -420 },
    gl: { v: 'Google Inc. (Intel)', r: 'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)' },
    cv: '1a2b3c4d5e6f7081',
    fe: { ws: true, wk: true, sw: true, idb: true, ls: true, sub: true, touch: false, pe: true },
    hl: { chr: true, plg: 5, nfp: 'ok', auto: '' },
    env: { std: false, ifr: false, hl: 2, ref: '' },
    perf: { load: 1200, dom: 800 },
    beh: { mv: 25, cl: 3, tc: 0, kd: 5, sc: 2, fo: 2, pa: 0, vis: 0, t1: 2500, ut: 0, dwell: 9000 },
    net: { et: '4g', rtt: 50, dl: 10, sd: false },
  };
}

let tokenCache = null;

/**
 * Ask the site guard for a token. The site accepts it in place of the
 * Cloudflare Turnstile token that a browser would send.
 * @param {{ challenge: string, session: string }} guard
 * @param {string} lang
 * @param {boolean} fresh skip the cached token
 */
async function getToken(guard, lang, fresh = false) {
  if (!fresh && tokenCache && tokenCache.expiresAt > Date.now() + 10000) return tokenCache.token;

  const res = await fetch(`${SITE}${guard.challenge}`, {
    headers: { 'user-agent': UA, accept: 'application/json', referer: PAGE, 'accept-language': 'id,en;q=0.9' },
    signal: AbortSignal.timeout(30000),
  });

  if (!res.ok) throw new Error(`Gagal meminta verifikasi (HTTP ${res.status})`);
  const challenge = await res.json().catch(() => null);
  if (!challenge || !challenge.challenge) throw new Error('Verifikasi tidak tersedia');

  const pow = solvePow(String(challenge.id || challenge.challenge), Number(challenge.bits) || 0);
  const signals = buildSignals(lang);
  signals.pow = { ms: pow.ms, it: pow.it };

  const sent = await fetch(`${SITE}${guard.session}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/plain, */*',
      origin: SITE,
      referer: PAGE,
      'user-agent': UA,
    },
    body: JSON.stringify({
      provider: 'own',
      reason: 'own',
      challenge: challenge.challenge,
      nonce: pow.nonce,
      signals,
    }),
    signal: AbortSignal.timeout(30000),
  });

  const data = await sent.json().catch(() => null);
  if (!data || !data.token) {
    throw new Error(`Verifikasi ditolak (HTTP ${sent.status}${data && data.reason ? `: ${data.reason}` : ''})`);
  }

  tokenCache = { token: data.token, expiresAt: Number(data.expiresAt) || Date.now() + 600000 };
  return tokenCache.token;
}

/**
 * Small cookie store. The job status needs the session from the convert call.
 */
function makeJar() {
  const store = new Map();

  const save = (res) => {
    const list = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const line of list) {
      const pair = line.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq > 0) store.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  };

  return {
    save,
    header() {
      return [...store].map(([k, v]) => `${k}=${v}`).join('; ');
    },
  };
}

/**
 * Turn an API error object into a readable message.
 * @param {any} error
 */
function apiError(error) {
  if (!error) return null;
  if (typeof error === 'string') return error;

  const code = Number(error.id ?? error.code);
  const known = ERRORS[code];
  const text = error.message || error.error || '';

  return known ? `${known} (kode ${code})` : text || `Kode error ${code || 'tidak dikenal'}`;
}

/**
 * Ask the site to convert a video. Returns a job.
 * @param {{ url: string, format: 'mp3'|'mp4', quality: number, lang: string, token?: string, jar: any }} opts
 */
async function createJob(opts) {
  const body = {
    url: opts.url,
    format: opts.format,
    quality: Number(opts.quality),
    lang: opts.lang,
    captchaToken: opts.token || '',
  };

  const res = await fetch(`${SITE}/_/api/convert`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/plain, */*',
      'accept-language': 'id,en;q=0.9',
      origin: SITE,
      referer: PAGE,
      'user-agent': UA,
      ...(opts.jar.header() ? { cookie: opts.jar.header() } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });

  opts.jar.save(res);
  const data = await res.json().catch(() => null);
  if (!data) throw new Error(`Respon tidak valid (HTTP ${res.status})`);

  if (data.status === false || data.status === 'failed' || data.error) {
    throw new Error(apiError(data.error) || 'Konversi ditolak');
  }

  const jobId = data.jobId || data.id || data.job?.id;
  if (!jobId) throw new Error('ID pekerjaan tidak ditemukan');

  return {
    jobId,
    title: data.title || null,
    thumbnail: data.thumbnail || null,
    duration: data.duration ?? null,
  };
}

/**
 * Wait for the job to finish and return its final data.
 * @param {string} jobId
 * @param {string} api
 * @param {any} jar
 * @param {number} timeout second
 */
async function waitJob(jobId, api, jar, timeout = 180) {
  const end = Date.now() + timeout * 1000;
  let last = null;

  while (Date.now() < end) {
    const res = await fetch(`${api}/api/convert/status?jobId=${encodeURIComponent(jobId)}`, {
      headers: {
        accept: 'application/json, text/plain, */*',
        referer: PAGE,
        'user-agent': UA,
        'cache-control': 'no-cache',
        ...(jar.header() ? { cookie: jar.header() } : {}),
      },
      signal: AbortSignal.timeout(30000),
    });

    jar.save(res);
    const data = await res.json().catch(() => null);
    if (!data) throw new Error(`Respon status tidak valid (HTTP ${res.status})`);

    if (data.status === 'done') {
      const url = data.downloadUrl || data.download_url || data.url;
      if (!url) throw new Error('Link download tidak tersedia');
      return { ...data, downloadUrl: url };
    }

    if (data.status === 'failed') {
      throw new Error(apiError(data.error) || apiError(data) || 'Konversi gagal');
    }

    last = data;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  const phase = last && last.phase ? ` (${last.phase}${last.percent ? ` ${last.percent}%` : ''})` : '';
  throw new Error(`Waktu habis menunggu konversi${phase}`);
}

/**
 * Convert one format and return its direct link.
 * @param {string} videoId
 * @param {any} cfg
 * @param {'mp3'|'mp4'} format
 * @param {number} quality
 * @param {string} lang
 * @param {string} [token] user token, if any
 * @param {any} jar
 */
async function convertOne(videoId, cfg, format, quality, lang, token, jar) {
  const captcha = token || (await getToken(cfg.guard, lang, true));

  const job = await createJob({
    url: `https://www.youtube.com/watch?v=${videoId}`,
    format,
    quality,
    lang,
    token: captcha,
    jar,
  });

  const done = await waitJob(job.jobId, cfg.api, jar);

  return {
    label: format === 'mp3' ? `${quality}kbps` : `${quality}p`,
    url: done.downloadUrl,
    jobId: job.jobId,
    title: done.title || job.title || null,
    thumbnail: done.thumbnail || job.thumbnail || null,
    duration: done.duration ?? job.duration ?? null,
  };
}

/**
 * Full flow: convert the video and return direct links.
 * Default gives mp3 and mp4 together.
 * @param {string} input
 * @param {{ format?: 'mp3'|'mp4', quality?: number, token?: string, lang?: string }} [opts]
 */
async function scrape(input, opts = {}) {
  const videoId = parseInput(input);
  const cfg = await getConfig();
  const lang = opts.lang || cfg.lang || 'id';
  const only = opts.format === 'mp3' || opts.format === 'mp4' ? opts.format : null;
  const formats = only ? [only] : ['mp3', 'mp4'];

  const jar = makeJar();
  const result = { id: videoId, title: null, thumbnail: null, duration: null };
  const errors = {};
  let firstError = null;

  for (const format of formats) {
    const quality = (format === 'mp4' && Number(opts.quality)) || cfg.quality[format] || QUALITY[format];

    try {
      const item = await convertOne(videoId, cfg, format, quality, lang, opts.token || process.env.YTMP3_TOKEN, jar);

      result[format] = { quality: item.label, url: item.url, jobId: item.jobId };
      result.title = result.title || item.title;
      result.thumbnail = result.thumbnail || item.thumbnail;
      if (result.duration === null) result.duration = item.duration;
    } catch (err) {
      errors[format] = err.message;
      firstError = firstError || err;
    }
  }

  if (!result.mp3 && !result.mp4) throw firstError || new Error('Konversi gagal');
  if (Object.keys(errors).length) result.errors = errors;

  return result;
}

module.exports = { scrape, parseInput, decodeConfig, getConfig, getToken, createJob, waitJob };

if (require.main === module) {
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith('--'));
  const input = args.find((a) => !a.startsWith('--')) || '';

  const formatFlag = flags.find((f) => f.startsWith('--format='))?.split('=')[1];
  const qualityFlag = flags.find((f) => f.startsWith('--quality='))?.split('=')[1];
  const tokenFlag = flags.find((f) => f.startsWith('--token='))?.split('=')[1];

  const opts = {
    format: formatFlag === 'mp3' || formatFlag === 'mp4' ? formatFlag : undefined,
    quality: qualityFlag ? Number(qualityFlag) : undefined,
    token: tokenFlag || undefined,
  };

  if (!input) {
    console.log(JSON.stringify({
      status: false,
      creator: 'Hady',
      message: 'Cara pakai: node idytmp3.js <link youtube | id> [--quality=720]',
    }, null, 2));
    process.exit(1);
  }

  scrape(input, opts)
    .then((result) => {
      console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
    })
    .catch((err) => {
      console.log(JSON.stringify({ status: false, creator: 'Hady', message: err.message }, null, 2));
      process.exit(1);
    });
}