/*
 * spotimate.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://spotimate.app
 */

'use strict';

const SITE = 'https://spotimate.app';
const PAGE = `${SITE}/id1`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * Read the Spotify link (track, album or playlist) or a bare ID.
 * @param {string} input
 */
function parseInput(input) {
  const text = String(input || '').trim();
  if (!text) throw new Error('URL Spotify kosong');

  const url = text.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist|artist)\/([A-Za-z0-9]{22})/i);
  if (url) return { type: url[1].toLowerCase(), id: url[2] };

  const uri = text.match(/^spotify:(track|album|playlist|artist):([A-Za-z0-9]{22})$/i);
  if (uri) return { type: uri[1].toLowerCase(), id: uri[2] };

  if (/^[A-Za-z0-9]{22}$/.test(text)) return { type: 'track', id: text };

  throw new Error('Bukan link Spotify yang valid (track, album atau playlist)');
}

/**
 * Small cookie store. The site sets a session cookie on the first call.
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
 * Common headers for every request to the site.
 * @param {any} jar
 * @param {string} [referer]
 */
function headers(jar, referer = PAGE) {
  return {
    'user-agent': UA,
    'accept-language': 'id,en;q=0.9',
    origin: SITE,
    referer,
    'x-requested-with': 'XMLHttpRequest',
    ...(jar.header() ? { cookie: jar.header() } : {}),
  };
}

/**
 * Get the verification token. The site also accepts this token in place of
 * the Cloudflare Turnstile token that a browser would send.
 * @param {string} url
 * @param {any} jar
 */
async function verify(url, jar) {
  const res = await fetch(`${SITE}/api/userverify`, {
    method: 'POST',
    headers: {
      ...headers(jar),
      'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
    },
    body: new URLSearchParams({ url }).toString(),
    signal: AbortSignal.timeout(30000),
  });

  jar.save(res);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.success !== true || !data.token) {
    throw new Error(data?.message || `Gagal verifikasi (HTTP ${res.status})`);
  }

  return data.token;
}

/**
 * Read the track forms from an HTML block.
 * Every form carries base64 metadata and a signed token.
 * @param {string} html
 */
function parseForms(html) {
  const forms = String(html).match(/<form name="submitapurl"[\s\S]*?<\/form>/g) || [];
  const out = [];

  for (const form of forms) {
    const data = form.match(/name="data" value='([^']+)'/)?.[1];
    const base = form.match(/name="base" value="([^"]+)"/)?.[1];
    const token = form.match(/name="token" value="([^"]+)"/)?.[1];
    if (!data || !token) continue;

    let meta = null;
    try {
      meta = JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
    } catch {
      meta = null;
    }

    out.push({ data, base: base || '', token, meta });
  }

  return out;
}

/**
 * Search the link on the site. Returns the HTML with one form per track.
 * @param {string} url
 * @param {any} jar
 */
async function search(url, jar) {
  const token = await verify(url, jar);
  const form = new FormData();
  form.append('url', url);
  form.append('cftoken', token);

  const res = await fetch(`${SITE}/action`, {
    method: 'POST',
    headers: headers(jar),
    body: form,
    signal: AbortSignal.timeout(60000),
  });

  jar.save(res);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(`Respon pencarian tidak valid (HTTP ${res.status})`);
  if (data.error) throw new Error(data.message || 'Link ditolak situs');

  const html = data.html || '';
  const forms = parseForms(html);
  if (!forms.length) throw new Error(data.message || 'Lagu tidak ditemukan');

  return { html, forms };
}

/**
 * Take the direct MP3 and cover links from the download HTML.
 * @param {string} html
 */
function parseLinks(html) {
  const links = String(html).match(/https:\/\/dl\.spotimate\.app\/v1\?token=[A-Za-z0-9._-]+/g) || [];
  return [...new Set(links)];
}

/**
 * Convert one track form. Returns its direct MP3 link.
 * @param {{ data: string, base: string, token: string, meta: any }} item
 * @param {any} jar
 */
async function download(item, jar) {
  const form = new FormData();
  form.append('data', item.data);
  form.append('base', item.base);
  form.append('token', item.token);

  const res = await fetch(`${SITE}/action/track`, {
    method: 'POST',
    headers: headers(jar),
    body: form,
    signal: AbortSignal.timeout(120000),
  });

  jar.save(res);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(`Respon download tidak valid (HTTP ${res.status})`);
  if (data.error) throw new Error(data.message || 'Gagal membuat link download');

  const links = parseLinks(data.data || '');
  if (!links.length) throw new Error('Link MP3 tidak ditemukan');

  const meta = item.meta || {};

  return {
    title: meta.name || null,
    artist: meta.artist || null,
    album: meta.album || null,
    cover: meta.cover || null,
    duration: meta.duration || null,
    url: links[0],
    ...(links[1] ? { coverUrl: links[1] } : {}),
  };
}

/**
 * Full flow: read the link, then return direct MP3 links.
 * @param {string} input
 * @param {{ limit?: number }} [opts]
 */
async function scrape(input, opts = {}) {
  const target = parseInput(input);
  const jar = makeJar();

  const { forms } = await search(`https://open.spotify.com/${target.type}/${target.id}`, jar);
  const limit = Number(opts.limit) > 0 ? Number(opts.limit) : forms.length;
  const job = forms.slice(0, limit);

  const tracks = [];
  const errors = [];

  for (const item of job) {
    try {
      tracks.push(await download(item, jar));
    } catch (err) {
      errors.push({ title: item.meta?.name || null, error: err.message });
    }
  }

  if (!tracks.length) {
    throw new Error(errors[0]?.error || 'Gagal membuat link download');
  }

  if (tracks.length === 1 && forms.length === 1) {
    return { type: target.type, id: target.id, ...tracks[0] };
  }

  const result = {
    type: target.type,
    id: target.id,
    total: tracks.length,
    tracks,
  };

  if (errors.length) result.errors = errors;
  return result;
}

module.exports = { scrape, parseInput, verify, search, download, parseForms, parseLinks };

if (require.main === module) {
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith('--'));
  const input = args.find((a) => !a.startsWith('--')) || '';

  const limitFlag = flags.find((f) => f.startsWith('--limit='))?.split('=')[1];

  if (!input) {
    console.log(JSON.stringify({
      status: false,
      creator: 'Hady',
      message: 'Cara pakai: node spotimate.js <link spotify> [--limit=5]',
    }, null, 2));
    process.exit(1);
  }

  scrape(input, { limit: limitFlag ? Number(limitFlag) : undefined })
    .then((result) => {
      console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
    })
    .catch((err) => {
      console.log(JSON.stringify({ status: false, creator: 'Hady', message: err.message }, null, 2));
      process.exit(1);
    });
}