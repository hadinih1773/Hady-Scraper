/*
 * spotsaver.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://spotsaver.net
 */

'use strict';

const SITE = process.env.SPOTSAVER_BASE || 'https://spotsaver.net';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * Read the Spotify link (track, album, playlist) or a bare ID.
 * Free text is sent to the site search.
 * @param {string} input
 */
function parseInput(input) {
  const text = String(input || '').trim();
  if (!text) throw new Error('URL Spotify kosong');

  const url = text.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist)\/([A-Za-z0-9]{22})/i);
  if (url) return { type: url[1].toLowerCase(), id: url[2], query: `https://open.spotify.com/${url[1].toLowerCase()}/${url[2]}` };

  const uri = text.match(/^spotify:(track|album|playlist):([A-Za-z0-9]{22})$/i);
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
 * Headers for the site API. The site checks the referer on every call.
 */
function headers(extra = {}) {
  return {
    'user-agent': UA,
    accept: '*/*',
    'accept-language': 'en-US,en;q=0.9',
    origin: SITE,
    referer: `${SITE}/results/`,
    ...extra,
  };
}

/**
 * Call a JSON endpoint and turn a bad answer into a clear error.
 * @param {string} path
 * @param {RequestInit} [init]
 */
async function callJson(path, init = {}) {
  const res = await fetch(`${SITE}${path}`, {
    ...init,
    headers: headers(init.body ? { 'content-type': 'application/json', ...(init.headers || {}) } : init.headers),
    signal: AbortSignal.timeout(60000),
  });

  const text = await res.text();

  if (res.status === 403 || /Just a moment|cf-mitigated|challenge-platform/i.test(text.slice(0, 1500))) {
    throw new Error('Ditolak Cloudflare (HTTP 403). Jalankan skrip dari koneksimu sendiri, atau pakai --cookie="cf_clearance=...; __cf_bm=..." dari browser');
  }

  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Respon tidak valid (HTTP ${res.status})`);
  }

  if (!res.ok || json.error) throw new Error(json.error || `Permintaan gagal (HTTP ${res.status})`);
  return json;
}

/**
 * Read a track, album or playlist from the site. Free text uses the search.
 * @param {{ type: string, query: string }} target
 */
async function lookup(target) {
  const param = target.type === 'search'
    ? `q=${encodeURIComponent(target.query)}`
    : `url=${encodeURIComponent(target.query)}`;

  const json = await callJson(`/api/spotify/?${param}`);
  const items = Array.isArray(json.items) ? json.items : [];
  if (!items.length) throw new Error('Lagu tidak ditemukan');

  return { type: json.type || target.type, meta: json.meta || null, items };
}

/**
 * Find the matching YouTube video for one track. The site does this itself,
 * but the ID can be passed in to skip the search.
 * @param {{ title: string, artist?: string, duration?: number }} item
 */
async function findId(item) {
  const json = await callJson('/api/get-id/', {
    method: 'POST',
    body: JSON.stringify({
      title: item.title,
      artist: item.artist || '',
      duration: Number(item.duration) || 0,
    }),
  });

  if (!json.success || !json.videoId) throw new Error('Video YouTube yang cocok tidak ditemukan');
  return { videoId: json.videoId, candidateIds: json.candidateIds || [] };
}

/**
 * Ask the site for the MP3 of one track. The answer is a temporary tunnel
 * link that redirects to audio/mpeg.
 * @param {{ videoId: string, candidateIds?: string[] }} source
 * @param {string} label
 */
async function convert(source, label) {
  const json = await callJson('/api/download/', {
    method: 'POST',
    body: JSON.stringify({
      videoId: source.videoId,
      candidateIds: source.candidateIds || [],
      format: 'mp3',
      title: label,
      licenseKey: null,
    }),
  });

  if (json.status === 'rate_limited' || json.success === 0) {
    throw new Error(json.error || 'Situs membatasi permintaan, coba lagi nanti');
  }

  const url = json.downloadUrl || json.url || json.fileUrl || json.mediaUrl;
  if (!url) throw new Error('Link MP3 tidak ditemukan');

  return { url, download: proxyLink(url, label) };
}

/**
 * Link that downloads the file through the site with a proper filename.
 * @param {string} url tunnel link
 * @param {string} label
 */
function proxyLink(url, label) {
  return `${SITE}/api/download/?url=${encodeURIComponent(url)}&name=${encodeURIComponent(label)}&ext=mp3`;
}

/**
 * Change the artist list and the title into a safe file name.
 * @param {string} title
 * @param {string} artist
 */
function fileLabel(title, artist) {
  const raw = artist ? `${title} - ${artist}` : title;
  return String(raw).replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/**
 * Read one track and return its MP3 links.
 * @param {any} item
 * @param {{ videoId?: string }} [opts]
 */
async function track(item, opts = {}) {
  const source = opts.videoId
    ? { videoId: opts.videoId, candidateIds: [] }
    : await findId(item);

  const label = fileLabel(item.title, item.artist);
  const media = await convert(source, label);

  return {
    id: item.id || null,
    title: item.title,
    artist: item.artist || null,
    album: item.album || null,
    duration: item.duration || null,
    cover: item.thumbnail || null,
    videoId: source.videoId,
    ...media,
  };
}

/**
 * Full flow: read the link, then return direct MP3 links.
 * @param {string} input
 * @param {{ limit?: number, pick?: number, videoId?: string }} [opts]
 *   limit : how many tracks to convert (default all for album, 1 for search)
 *   pick  : 1-based pick for a free text search
 */
async function scrape(input, opts = {}) {
  const target = parseInput(input);
  const data = await lookup(target);

  let list = data.items;

  if (target.type === 'search') {
    const pick = Number(opts.pick) > 0 ? Number(opts.pick) - 1 : 0;
    if (pick >= list.length) throw new Error(`Hasil pencarian hanya ${list.length} lagu`);
    list = [list[pick]];
  } else if (Number(opts.limit) > 0) {
    list = list.slice(0, Number(opts.limit));
  }

  if (target.type === 'track') {
    const one = await track(list[0], opts);
    return { type: 'track', id: target.id, ...one };
  }

  const tracks = [];
  const errors = [];

  for (const item of list) {
    try {
      tracks.push(await track(item, opts));
    } catch (err) {
      errors.push({ title: item.title || null, error: err.message });
    }
  }

  if (!tracks.length) throw new Error(errors[0]?.error || 'Gagal membuat link MP3');

  if (target.type === 'search') {
    return { type: 'search', query: target.query, match: tracks.length, ...tracks[0] };
  }

  return {
    type: data.type || target.type,
    id: target.id,
    title: data.meta?.title || null,
    owner: data.meta?.owner || data.meta?.artist || null,
    cover: data.meta?.thumbnail || null,
    total: Number(data.meta?.total) || tracks.length,
    downloaded: tracks.length,
    tracks,
    ...(errors.length ? { errors } : {}),
  };
}

module.exports = { scrape, parseInput, lookup, findId, convert, proxyLink, fileLabel, track };

if (require.main === module) {
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith('--'));
  const input = args.find((a) => !a.startsWith('--')) || '';

  const flag = (name) => flags.find((f) => f.startsWith(`--${name}=`))?.split('=').slice(1).join('=');

  if (!input) {
    console.log(JSON.stringify({
      status: false,
      creator: 'Hady',
      message: 'Cara pakai: node spotsaver.js <link spotify | judul lagu> [--limit=10] [--pick=1] [--video-id=ID]',
    }, null, 2));
    process.exit(1);
  }

  scrape(input, {
    limit: flag('limit') ? Number(flag('limit')) : undefined,
    pick: flag('pick') ? Number(flag('pick')) : undefined,
    videoId: flag('video-id') || undefined,
  })
    .then((result) => {
      console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
    })
    .catch((err) => {
      console.log(JSON.stringify({ status: false, creator: 'Hady', message: err.message }, null, 2));
      process.exit(1);
    });
}