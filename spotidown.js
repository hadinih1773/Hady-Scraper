/*
 * spotidown.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://spotidown.app
 */

'use strict';

const SITE = process.env.SPOTIDOWN_BASE || 'https://spotidown.app';
const LANDING = `${SITE}/en7`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// The site uses an invisible reCAPTCHA v3 field, but the server only checks
// that the field is not empty. Tested on the real site: a dummy value passed
// and /action + /action/track both answered 200 and returned an MP3 link.
// A real token can still be passed with --captcha=... or RECAPTCHA_TOKEN.
const FAKE_CAPTCHA = '03AGdBq26placeholder_the_server_only_checks_presence';

/**
 * Read the Spotify link (track, album, playlist, artist) or a bare ID.
 * Free text is sent to the site search.
 * @param {string} input
 */
function parseInput(input) {
  const text = String(input || '').trim();
  if (!text) throw new Error('URL Spotify kosong');

  const url = text.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist|artist)\/([A-Za-z0-9]{22})/i);
  if (url) return { type: url[1].toLowerCase(), id: url[2], query: text };

  const uri = text.match(/^spotify:(track|album|playlist|artist):([A-Za-z0-9]{22})$/i);
  if (uri) {
    const type = uri[1].toLowerCase();
    return { type, id: uri[2], query: `https://open.spotify.com/${type}/${uri[2]}` };
  }

  if (/^[A-Za-z0-9]{22}$/.test(text)) {
    return { type: 'track', id: text, query: `https://open.spotify.com/track/${text}` };
  }

  if (/^https?:\/\//i.test(text)) throw new Error('Bukan link Spotify yang valid');

  return { type: 'search', id: null, query: text };
}

/**
 * Cookie store. The whole gate is one cookie, so keep it between calls.
 * @param {string} [initial] cookie header from env
 */
function makeJar(initial = '') {
  const store = new Map();

  const add = (pair) => {
    const eq = pair.indexOf('=');
    if (eq > 0) store.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  };

  for (const item of String(initial).split(';')) if (item.trim()) add(item.trim());

  const save = (res) => {
    const list = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const line of list) add(line.split(';')[0]);
  };

  return {
    save,
    header() {
      return [...store].map(([k, v]) => `${k}=${v}`).join('; ');
    },
  };
}

/**
 * Browser-like headers. The site checks the user agent and the referer.
 * @param {any} jar
 */
function headers(jar) {
  return {
    'user-agent': UA,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'en-US,en;q=0.9',
    origin: SITE,
    referer: LANDING,
    ...(jar.header() ? { cookie: jar.header() } : {}),
  };
}

/**
 * Read a response and stop early when Cloudflare blocks the request.
 * @param {Response} res
 */
async function readBody(res) {
  const body = await res.text();

  if (res.status === 403 || /Just a moment|Performing security verification|cf-mitigated|challenge-platform/i.test(body.slice(0, 1500))) {
    throw new Error('Ditolak Cloudflare (HTTP 403). Cookie cf_clearance terikat IP, jadi jalankan skrip ini dari koneksi internetmu sendiri, pakai --cookie="cf_clearance=...; __cf_bm=..." dari browser, lalu token reCAPTCHA dari --captcha=...');
  }

  return body;
}

/**
 * Find the hidden anti-bot input. Old versions had one. New versions may not.
 * @param {string} html
 */
function findField(html) {
  const m = String(html).match(/<input[^>]*name="(_[A-Za-z0-9]+)"[^>]*value="([^"]+)"/);
  if (!m) return null;
  return { name: m[1], value: m[2] };
}

/**
 * Read the reCAPTCHA site key and action from the page.
 * @param {string} html
 */
function findCaptcha(html) {
  const text = String(html);
  const sitekey = text.match(/recaptcha\/api\.js\?render=([A-Za-z0-9_-]+)/)?.[1]
    || text.match(/data-sitekey="([A-Za-z0-9_-]+)"/)?.[1]
    || null;
  if (!sitekey) return null;

  const action = text.match(/grecaptcha\.execute\([^)]*\{[^}]*action\s*:\s*["']([^"']+)/)?.[1] || 'submit';
  return { sitekey, action, version: /api\.js\?render=/.test(text) ? 3 : 2 };
}

/**
 * Read the hidden input value. The site mixes single and double quotes:
 *   <input type="hidden" name="data" value='eyJu...'>
 *   <input type="hidden" name="base" value="https://open.spotify.com/...">
 * @param {string} chunk
 * @param {string} name
 */
function fieldValue(chunk, name) {
  const re = new RegExp(`name="${name}"\\s+value=(?:"([^"]*)"|'([^']*)')`);
  const m = chunk.match(re);
  if (!m) return null;
  return m[1] !== undefined ? m[1] : m[2];
}

/**
 * Decode the HTML entities that the site writes in titles.
 * @param {string} text
 */
function decodeEntities(text) {
  return String(text)
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

/**
 * Read the track forms from the result HTML.
 * @param {string} html
 */
function parseForms(html) {
  const text = String(html);
  const chunks = text.split(/<form name="submitspurl"/).slice(1);
  const out = [];

  for (const raw of chunks) {
    const chunk = raw.slice(0, raw.indexOf('</form>') + 1);
    const data = fieldValue(chunk, 'data');
    const base = fieldValue(chunk, 'base');
    const token = fieldValue(chunk, 'token');
    if (!data || !token) continue;

    let meta = null;
    try {
      meta = JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
    } catch {
      meta = null;
    }

    const title = chunk.match(/<a class="hover-underline"[^>]*title="([^"]*)"/)?.[1]
      || chunk.match(/<div class="hover-underline"[^>]*title="([^"]*)"/)?.[1];
    const artist = chunk.match(/<p><span>([^<]+)<\/span><\/p>/)?.[1];
    const cover = chunk.match(/<img src="([^"]+)"/)?.[1];

    out.push({
      data,
      base: base || '',
      token,
      meta,
      title: meta?.name || (title ? decodeEntities(title) : null),
      artist: meta?.artist || (artist ? decodeEntities(artist.trim()) : null),
      cover: meta?.cover || cover || null,
    });
  }

  return out;
}

/**
 * Read the page title, cover and the "load more" offset.
 * @param {string} html
 */
function parsePage(html) {
  const text = String(html);
  return {
    cover: text.match(/<div class="spotidown-downloader-left">\s*<img src="([^"]+)"/)?.[1] || null,
    title: decodeEntities(text.match(/<h3 itemprop="name">\s*<div class="hover-underline"[^>]*title="([^"]*)"/)?.[1] || '') || null,
    offset: Number(text.match(/id="load-more"[^>]*data-offset="(\d+)"/)?.[1]) || null,
  };
}

/**
 * Read the direct media links from the track HTML.
 * @param {string} html
 */
function parseMedia(html) {
  const out = [];
  const re = /<a[^>]*href="(https:\/\/[^"]*rapid\.spotidown\.app[^"]*)"[^>]*>([\s\S]*?)<\/a>/g;
  let m;

  while ((m = re.exec(String(html))) !== null) {
    const label = decodeEntities(m[2].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
    const low = label.toLowerCase();
    const kind = low.includes('cover') ? 'cover' : /mp3|m4a|flac|audio/.test(low) ? 'audio' : 'other';
    out.push({ kind, label, url: m[1], ...linkInfo(m[1]) });
  }

  return out;
}

/**
 * Read the filename and expiry from the download token.
 * @param {string} url
 */
function linkInfo(url) {
  const token = String(url).match(/[?&]token=([A-Za-z0-9._-]+)/)?.[1];
  if (!token) return {};

  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return {
      filename: payload.filename || null,
      ...(payload.exp ? { expires: new Date(payload.exp * 1000).toISOString() } : {}),
    };
  } catch {
    return {};
  }
}

/**
 * Open the landing page. Returns its HTML, the old anti-bot field (if any)
 * and the reCAPTCHA config.
 * @param {any} jar
 */
async function openPage(jar) {
  const res = await fetch(LANDING, {
    headers: headers(jar),
    signal: AbortSignal.timeout(30000),
  });

  jar.save(res);
  const html = await readBody(res);
  if (!res.ok) throw new Error(`Gagal membuka halaman (HTTP ${res.status})`);

  return { html, field: findField(html), captcha: findCaptcha(html) };
}

/**
 * Turn a site error into a clear message.
 * @param {any} json
 */
function siteError(json) {
  const message = json.message || json.errorcode || 'Permintaan ditolak situs';
  if (/captcha|recaptcha|robot|verify/i.test(`${message} ${json.errorcode || ''}`)) {
    return `${message}. Isi --captcha=... dengan string apa pun yang tidak kosong, atau token asli dari browser`;
  }
  return message;
}

/**
 * Send the Spotify link to the site. Returns the result HTML and its tracks.
 * @param {string} query
 * @param {any} jar
 * @param {{ captcha?: string, page?: any }} [opts]
 */
async function search(query, jar, opts = {}) {
  const page = opts.page || (await openPage(jar));
  const captcha = opts.captcha || process.env.RECAPTCHA_TOKEN || FAKE_CAPTCHA;

  const form = new FormData();
  form.append('url', query);
  form.append('g-recaptcha-response', captcha);
  if (page.field) form.append(page.field.name, page.field.value);

  const res = await fetch(`${SITE}/action`, {
    method: 'POST',
    headers: headers(jar),
    body: form,
    signal: AbortSignal.timeout(60000),
  });

  jar.save(res);
  const body = await readBody(res);

  let json = null;
  try {
    json = JSON.parse(body);
  } catch {
    throw new Error(`Respon pencarian tidak valid (HTTP ${res.status})`);
  }

  if (json.error) throw new Error(siteError(json));

  const html = String(json.data || '');
  const forms = parseForms(html);
  if (!forms.length) throw new Error(json.message || 'Lagu tidak ditemukan');

  return { html, forms, page: parsePage(html) };
}

/**
 * Ask for the direct links of one track form.
 * @param {{ data: string, base: string, token: string }} item
 * @param {any} jar
 * @param {string} [captcha]
 */
async function download(item, jar, captcha) {
  const form = new FormData();
  form.append('data', item.data);
  form.append('base', item.base);
  form.append('token', item.token);
  form.append('g-recaptcha-response', captcha || process.env.RECAPTCHA_TOKEN || FAKE_CAPTCHA);

  const res = await fetch(`${SITE}/action/track`, {
    method: 'POST',
    headers: headers(jar),
    body: form,
    signal: AbortSignal.timeout(60000),
  });

  jar.save(res);
  const body = await readBody(res);

  let json = null;
  try {
    json = JSON.parse(body);
  } catch {
    throw new Error(`Respon download tidak valid (HTTP ${res.status})`);
  }

  if (json.error) throw new Error(siteError(json));

  const media = parseMedia(json.data || '');
  const audio = media.find((m) => m.kind === 'audio');
  const cover = media.find((m) => m.kind === 'cover');

  if (!audio) throw new Error('Link MP3 tidak ditemukan');

  return {
    url: audio.url,
    filename: audio.filename || null,
    expires: audio.expires || null,
    ...(cover ? { coverUrl: cover.url } : {}),
  };
}

/**
 * Full flow: read the link, then return direct MP3 links.
 * @param {string} input
 * @param {{ limit?: number, cookie?: string, captcha?: string }} [opts]
 */
async function scrape(input, opts = {}) {
  const target = parseInput(input);
  const jar = makeJar(opts.cookie || process.env.SPOTIDOWN_COOKIE || '');
  const captcha = opts.captcha || process.env.RECAPTCHA_TOKEN || FAKE_CAPTCHA;

  const page = await openPage(jar);
  const { forms, page: info } = await search(target.query, jar, { ...opts, captcha, page });
  let list = forms;

  // Long album or playlist: follow the "load more" offset.
  let offset = info.offset;
  for (let guard = 0; offset && guard < 40; guard += 1) {
    const form = new FormData();
    form.append('url', target.query);
    form.append('g-recaptcha-response', captcha);
    if (page.field) form.append(page.field.name, page.field.value);
    form.append('offset', String(offset));

    const res = await fetch(`${SITE}/action/offset`, {
      method: 'POST',
      headers: headers(jar),
      body: form,
      signal: AbortSignal.timeout(60000),
    });

    jar.save(res);
    const body = await readBody(res);
    let json = null;
    try {
      json = JSON.parse(body);
    } catch {
      break;
    }
    if (json.error) break;

    const more = parseForms(json.data || '');
    if (!more.length) break;

    const seen = new Set();
    list = [...list, ...more].filter((t) => {
      const key = t.meta?.tid || `${t.title}|${t.artist}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const next = parsePage(json.data || '').offset;
    if (!next || next === offset) break;
    offset = next;
  }

  const limit = Number(opts.limit) > 0 ? Number(opts.limit) : list.length;
  const job = list.slice(0, limit);

  const tracks = [];
  const errors = [];

  for (const item of job) {
    try {
      const media = await download(item, jar, captcha);
      tracks.push({
        title: item.title,
        artist: item.artist,
        album: item.meta?.album || null,
        cover: item.cover,
        duration: item.meta?.duration || null,
        ...media,
      });
    } catch (err) {
      errors.push({ title: item.title || null, error: err.message });
    }
  }

  if (!tracks.length) throw new Error(errors[0]?.error || 'Gagal membuat link download');

  if (tracks.length === 1 && list.length === 1) {
    return { type: target.type, id: target.id, ...tracks[0] };
  }

  const result = {
    type: info.title && target.type === 'album' ? 'album' : target.type,
    id: target.id,
    title: info.title || null,
    cover: info.cover || null,
    total: tracks.length,
    tracks,
  };

  if (errors.length) result.errors = errors;
  return result;
}

module.exports = { scrape, parseInput, parseForms, parseMedia, findCaptcha, search, download, linkInfo };

if (require.main === module) {
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith('--'));
  const input = args.find((a) => !a.startsWith('--')) || '';

  const limitFlag = flags.find((f) => f.startsWith('--limit='))?.split('=')[1];
  const captchaFlag = flags.find((f) => f.startsWith('--captcha='))?.split('=').slice(1).join('=');
  const cookieFlag = flags.find((f) => f.startsWith('--cookie='))?.split('=').slice(1).join('=');

  if (!input) {
    console.log(JSON.stringify({
      status: false,
      creator: 'Hady',
      message: 'Cara pakai: node spotidown.js <link spotify | judul lagu> [--limit=5] [--captcha=TOKEN]',
    }, null, 2));
    process.exit(1);
  }

  scrape(input, {
    limit: limitFlag ? Number(limitFlag) : undefined,
    captcha: captchaFlag || undefined,
    cookie: cookieFlag || undefined,
  })
    .then((result) => {
      console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
    })
    .catch((err) => {
      console.log(JSON.stringify({ status: false, creator: 'Hady', message: err.message }, null, 2));
      process.exit(1);
    });
}