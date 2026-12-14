/*
 * saveyt.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://saveyt.net
 */

'use strict';

const BASE = 'https://saveyt.net';
const API = 'https://api.saveyt.net';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const POLL_MS = 2000;
const POLL_LIMIT = 180000;

let token = null;

/**
 * Get a fresh session token.
 */
async function getToken() {
  const res = await fetch(`${API}/session`, {
    headers: { accept: 'application/json', origin: BASE, referer: `${BASE}/`, 'user-agent': UA },
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json().catch(() => null);
  if (!data?.token) throw new Error(`Gagal mengambil token (HTTP ${res.status})`);
  return data.token;
}

/**
 * Call the API. Get a session token first, and retry once on 401.
 * @param {string} path
 * @param {{ method?: string, body?: any }} [opts]
 */
async function api(path, opts = {}) {
  const { method = 'GET', body } = opts;

  const send = async (bearer) => {
    const headers = {
      accept: 'application/json',
      origin: BASE,
      referer: `${BASE}/`,
      'user-agent': UA,
    };
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    if (body !== undefined) headers['content-type'] = 'application/json';

    return fetch(API + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
  };

  if (!token) token = await getToken();

  let res = await send(token);
  if (res.status === 401) {
    token = await getToken();
    res = await send(token);
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const reason = data?.error || data?.message || `HTTP ${res.status}`;
    const retry = res.headers.get('retry-after');
    throw new Error(retry ? `${reason} (coba lagi dalam ${retry} detik)` : reason);
  }
  if (!data) throw new Error('Respon API kosong');
  return data;
}

/**
 * Poll a job until it succeeds or fails.
 * @param {string} jobId
 */
async function waitJob(jobId) {
  const start = Date.now();
  while (Date.now() - start < POLL_LIMIT) {
    const job = await api(`/jobs/${jobId}`);
    if (job.status === 'SUCCESS') return job;
    if (job.status === 'FAILED') {
      throw new Error(job.error || job.errorCode || 'Proses gagal');
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new Error('Proses terlalu lama (timeout)');
}

/**
 * Read a YouTube URL and get its formats.
 * @param {string} url
 */
async function analyze(url) {
  const input = String(url || '').trim();
  if (!input) throw new Error('URL kosong');

  const { jobId } = await api('/analyze', { method: 'POST', body: { url: input } });
  if (!jobId) throw new Error('Job ID tidak ditemukan');

  const job = await waitJob(jobId);
  const r = job.result || {};
  if (!r.videoId) throw new Error(job.error || 'Video tidak ditemukan');

  return {
    jobId,
    videoId: r.videoId,
    title: r.title || null,
    duration: r.duration ?? null,
    liveStatus: r.liveStatus || null,
    thumbnail: r.thumbnail || null,
    formats: r.formats || [],
    audioFormats: r.audioFormats || [],
    m4aAudioFormats: r.m4aAudioFormats || [],
    mp3VbrFormat: r.mp3VbrFormat || null,
  };
}

/**
 * Start a download and get the direct file URL.
 * @param {string} jobId
 * @param {string} formatId
 * @param {boolean} audioOnly
 * @param {'mp3'|'m4a'|null} audioFormat
 */
async function startDownload(jobId, formatId, audioOnly = false, audioFormat = null) {
  const started = await api('/download', {
    method: 'POST',
    body: {
      jobId,
      formatId: String(formatId),
      audioOnly: Boolean(audioOnly),
      audioFormat: audioOnly ? audioFormat || 'mp3' : null,
    },
  });

  const job = await waitJob(started.jobId || jobId);
  if (!job.downloadUrl) throw new Error(job.error || 'Link download tidak tersedia');

  return {
    downloadUrl: job.downloadUrl,
    extension: job.outputExtension || null,
    formatId: job.selectedFormatId || String(formatId),
    audioOnly: Boolean(job.audioOnly),
    audioFormat: job.audioFormat || null,
  };
}

/**
 * Pick a video format. Default is the best one up to 1080p.
 * @param {any[]} formats
 * @param {string} [wanted]
 */
function pickFormat(formats, wanted) {
  if (!formats.length) return null;
  if (wanted) {
    const found = formats.find((f) => String(f.id) === String(wanted));
    if (!found) throw new Error(`Format "${wanted}" tidak tersedia`);
    return found;
  }
  const capped = formats.filter((f) => !/p/.test(f.label) || parseInt(f.label, 10) <= 1080);
  return capped[0] || formats[0];
}

/**
 * Full flow: analyze, then download the chosen format.
 * @param {string} url
 * @param {{ format?: string, audio?: boolean, audioFormat?: 'mp3'|'m4a' }} [opts]
 */
async function scrape(url, opts = {}) {
  const info = await analyze(url);
  let file = null;

  if (opts.audio) {
    const audio = info.mp3VbrFormat
      || info.m4aAudioFormats[0]
      || info.audioFormats[0];
    if (!audio) throw new Error('Tidak ada format audio');
    const kind = audio.extension === 'm4a' ? 'm4a' : (opts.audioFormat || 'mp3');
    file = await startDownload(info.jobId, audio.id, true, kind);
    file.label = audio.label || null;
  } else {
    const format = pickFormat(info.formats, opts.format);
    if (!format) throw new Error('Tidak ada format video');
    file = await startDownload(info.jobId, format.id, false, null);
    file.label = format.label || null;
  }

  const { jobId, ...rest } = info;
  return { ...rest, download: file };
}

module.exports = { analyze, startDownload, scrape };

if (require.main === module) {
  const args = process.argv.slice(2);
  const flags = args.filter((a) => a.startsWith('--'));
  const url = args.find((a) => !a.startsWith('--')) || '';

  const opts = {
    audio: flags.some((f) => f === '--audio' || f.startsWith('--audio=')),
    audioFormat: flags.find((f) => f.startsWith('--audio='))?.split('=')[1],
    format: flags.find((f) => f.startsWith('--format='))?.split('=')[1],
  };

  if (!url) {
    console.log(JSON.stringify({
      status: false,
      creator: 'Hady',
      message: 'Cara pakai: node saveyt.js <url youtube> [--format=137] [--audio]',
    }, null, 2));
    process.exit(1);
  }

  scrape(url, opts)
    .then((result) => {
      console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
    })
    .catch((err) => {
      console.log(JSON.stringify({ status: false, creator: 'Hady', message: err.message }, null, 2));
      process.exit(1);
    });
}