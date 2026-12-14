/*
 * vidsave.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://mm.vidssave.com
 */

'use strict';

const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const BASE = 'https://mm.vidssave.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// The site sends this in the SDK config. Keep it the same.
const COMM = { domain: 'vidssave.com', siteDomain: 'my.vidssave.com' };

let sdkPromise = null;

/**
 * Small DOM stand-in. The SDK only needs these to start.
 * @param {string} tag
 */
function makeElement(tag) {
  const el = {
    tagName: String(tag || 'div').toUpperCase(),
    style: {},
    dataset: {},
    children: [],
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {},
    getAttribute() { return null; },
    removeAttribute() {},
    appendChild(child) { this.children.push(child); return child; },
    removeChild() {},
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    attachShadow() { return makeElement('div'); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0 }; },
    animate() { return { cancel() {}, finished: Promise.resolve() }; },
  };
  return el;
}

/**
 * Read the SDK auth token and the SDK script link from the page.
 */
async function getSdkConfig() {
  const res = await fetch(`${BASE}/`, {
    headers: {
      'user-agent': UA,
      accept: 'text/html,application/xhtml+xml',
      'accept-language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(30000),
  });

  if (!res.ok) throw new Error(`Gagal membuka halaman (HTTP ${res.status})`);
  const html = await res.text();

  const auth = html.match(/name="downloader-sdk-auth"\s+content="([^"]+)"/)?.[1];
  if (!auth) throw new Error('Token SDK tidak ditemukan');

  const source = html.match(/https:\/\/res\.[^"]*\/sdk\/js\/sdk\/[^"]+\.js/)?.[0];
  if (!source) throw new Error('Link SDK tidak ditemukan');

  return { auth, source };
}

/**
 * Download the SDK and run it in a small sandbox.
 * The SDK encrypts the request and decrypts the answer for us.
 */
function loadSdk() {
  if (!sdkPromise) {
    sdkPromise = (async () => {
      const { auth, source } = await getSdkConfig();

      const res = await fetch(source, {
        headers: { 'user-agent': UA, accept: '*/*', referer: `${BASE}/` },
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`Gagal mengambil SDK (HTTP ${res.status})`);
      const code = await res.text();

      const store = {};
      const el = (tag) => makeElement(tag);
      const sandbox = {
        console,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        queueMicrotask,
        fetch,
        crypto: webcrypto,
        URL,
        URLSearchParams,
        TextEncoder,
        TextDecoder,
        AbortController,
        AbortSignal,
        DOMException,
        performance,
        atob: (s) => Buffer.from(String(s), 'base64').toString('latin1'),
        btoa: (s) => Buffer.from(String(s), 'latin1').toString('base64'),
        navigator: {
          userAgent: UA,
          language: 'en-US',
          languages: ['en-US', 'en'],
          platform: 'Win32',
          vendor: 'Google Inc.',
          hardwareConcurrency: 8,
          deviceMemory: 8,
          maxTouchPoints: 0,
          webdriver: false,
        },
        screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, colorDepth: 24, pixelDepth: 24 },
        location: {
          href: `${BASE}/en`,
          origin: BASE,
          host: 'mm.vidssave.com',
          hostname: 'mm.vidssave.com',
          protocol: 'https:',
          pathname: '/en',
          search: '',
          hash: '',
        },
        localStorage: {
          getItem(k) { return Object.hasOwn(store, k) ? store[k] : null; },
          setItem(k, v) { store[k] = String(v); },
          removeItem(k) { delete store[k]; },
          clear() { for (const k of Object.keys(store)) delete store[k]; },
        },
        document: {
          cookie: '',
          referrer: '',
          visibilityState: 'visible',
          hidden: false,
          createElement: el,
          getElementById() { return null; },
          querySelector() { return null; },
          querySelectorAll() { return []; },
          addEventListener() {},
          removeEventListener() {},
          documentElement: el('html'),
          head: el('head'),
          body: el('body'),
        },
        addEventListener() {},
        removeEventListener() {},
        requestAnimationFrame: (fn) => setTimeout(() => fn(Date.now()), 0),
        cancelAnimationFrame: (id) => clearTimeout(id),
      };
      sandbox.sessionStorage = sandbox.localStorage;
      sandbox.window = sandbox;
      sandbox.self = sandbox;
      sandbox.globalThis = sandbox;
      sandbox.top = sandbox;
      sandbox.parent = sandbox;

      vm.createContext(sandbox);
      vm.runInContext(code, sandbox, { timeout: 30000 });

      const sdk = sandbox.DownloaderSDKs?.[auth];
      if (!sdk || typeof sdk.create !== 'function') throw new Error('SDK gagal dimuat');

      const api = await sdk.create({ commParams: { ...COMM } });
      if (typeof api.parseLink !== 'function') throw new Error('SDK tidak lengkap');

      return api;
    })().catch((err) => {
      sdkPromise = null;
      throw err;
    });
  }

  return sdkPromise;
}

/**
 * Turn an SDK error into a short message.
 * @param {unknown} message
 */
function cleanError(message) {
  const text = String(message || '').replace(/^parse error:\s*/i, '').trim();

  const start = text.indexOf('{');
  if (start === -1) return text || 'Video tidak ditemukan';

  try {
    const data = JSON.parse(text.slice(start));
    const map = {
      unsupported_site: 'Situs ini tidak didukung',
      not_found: 'Video tidak ditemukan',
      captcha_required: 'Situs minta verifikasi captcha, coba lagi nanti',
    };
    return map[data.status_code] || data.msg || 'Video tidak ditemukan';
  } catch {
    return text;
  }
}

/**
 * Read a video link and return the direct file links.
 * @param {string} input
 */
async function scrape(input) {
  const link = String(input || '').trim();
  if (!link) throw new Error('URL kosong');
  if (!/^https?:\/\/\S+$/i.test(link)) throw new Error('URL tidak valid');

  const api = await loadSdk();

  let res;
  try {
    res = await api.parseLink({ origin: 'source', link });
  } catch (err) {
    throw new Error(cleanError(err?.message));
  }

  if (Number(res?.status) !== 1 || !res.data) {
    throw new Error(cleanError(res?.msg || res?.message));
  }

  const data = res.data;
  const list = Array.isArray(data.media) && data.media.length
    ? [].concat(...data.media.map((m) => m.resources || []))
    : (data.resources || []);

  const resources = list
    .filter((r) => r && r.download_url)
    .map((r) => ({
      type: r.type || (/MP3|KBPS/i.test(r.quality) ? 'audio' : 'video'),
      quality: r.quality || '',
      format: r.format || '',
      size: r.size ?? null,
      mode: r.download_mode || 'direct',
      url: r.download_url,
    }));

  if (!resources.length) throw new Error('Tidak ada link download');

  const number = (q) => parseInt(String(q), 10) || 0;

  const video = resources
    .filter((r) => r.type === 'video')
    .sort((a, b) => number(b.quality) - number(a.quality));
  const audio = resources
    .filter((r) => r.type === 'audio')
    .sort((a, b) => number(b.quality) - number(a.quality));

  const best = video[0] || audio[0];

  return {
    id: data.id || null,
    title: data.title || null,
    thumbnail: data.thumbnail || null,
    duration: data.duration ?? null,
    durationLabel: data.duration ? `${Math.floor(data.duration / 60)}:${String(data.duration % 60).padStart(2, '0')}` : null,
    url: best.url,
    quality: best.quality,
    format: best.format,
    video,
    audio,
    source: link,
  };
}

module.exports = { scrape, loadSdk };

if (require.main === module) {
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith('--'));
  const input = args.find((a) => !a.startsWith('--')) || '';

  const format = flags.find((f) => f.startsWith('--format='))?.split('=')[1];
  const wanted = flags.find((f) => f.startsWith('--quality='))?.split('=')[1];

  if (!input) {
    console.log(JSON.stringify({
      status: false,
      creator: 'Hady',
      message: 'Cara pakai: node vidsave.js <url video> [--format=mp4|mp3] [--quality=720]',
    }, null, 2));
    process.exit(1);
  }

  scrape(input)
    .then((result) => {
      const useAudio = format === 'mp3';
      const pool = useAudio ? result.audio : result.video;

      if ((format || wanted) && pool.length) {
        const limit = Number(wanted) || 0;
        const pick = limit
          ? pool.find((r) => parseInt(r.quality, 10) <= limit) || pool[pool.length - 1]
          : pool[0];

        result.url = pick.url;
        result.quality = pick.quality;
        result.format = pick.format;
      }

      console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
    })
    .catch((err) => {
      console.log(JSON.stringify({ status: false, creator: 'Hady', message: err.message }, null, 2));
      process.exit(1);
    });
}