/*
 * capcutdl.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://capcutdownloader.com
 */

'use strict';

const BASE_URL = 'https://capcutdownloader.com';
const RESOLVE_URL = `${BASE_URL}/api/resolve.php`;
const DOWNLOAD_URL = `${BASE_URL}/api/download.php`;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CREATOR = 'Hady';
const TIMEOUT = 60000;

const USAGE =
  'Penggunaan:\n  node capcutdl.js "url capcut"\nOpsi:\n  -h, --help   Tampilkan bantuan\nContoh:\n  node capcutdl.js https://www.capcut.com/tv2/ZSt8oYNpM/\n  node capcutdl.js https://www.capcut.com/template-detail/7682701913359469841';

function ok(result) {
  return { status: true, creator: CREATOR, result };
}

function fail(message) {
  return { status: false, creator: CREATOR, result: null, message };
}

function headers(extra = {}) {
  return {
    'user-agent': USER_AGENT,
    'accept-language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
    origin: BASE_URL,
    referer: `${BASE_URL}/`,
    ...extra,
  };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// Retry 3 kali hanya untuk error jaringan dan HTTP 5xx.
async function fetchWithTimeout(url, options = {}) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT) });
      if (res.status < 500 || i >= 3) return res;
      await res.body?.cancel();
    } catch (err) {
      if (i >= 3) throw err;
    }
    await sleep(1500 * (i + 1));
  }
}

function isCapcutUrl(input) {
  try {
    const u = new URL(input);
    if (!/^https?:$/.test(u.protocol)) return false;
    const host = u.hostname.toLowerCase();
    return /(^|\.)capcut\.com$/.test(host) || /(^|\.)capcutshare\.com$/.test(host);
  } catch (_) {
    return false;
  }
}

function toNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function formatDuration(ms) {
  const total = Math.round(Number(ms) / 1000);
  if (!Number.isFinite(total) || total <= 0) return null;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function safeName(title, id) {
  const base =
    String(title || 'capcut-downloader')
      .replace(/^CapCut template:\s*/i, '')
      .replace(/[^\w\s-]+/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 60) || 'capcut-downloader';
  const suffix = id ? `-${String(id).replace(/\D+/g, '')}` : '';
  return base + suffix;
}

function buildDownloadUrl(result, format) {
  const params = new URLSearchParams({
    url: result.videoUrl,
    title: result.title ?? '',
    id: result.templateId ?? '',
    format,
  });
  return `${DOWNLOAD_URL}?${params.toString()}`;
}

// Ambil data video dari endpoint resolve.
async function resolve(input) {
  const value = String(input ?? '').trim();
  if (!value) return fail(`URL CapCut wajib diisi.\n${USAGE}`);
  if (!isCapcutUrl(value)) {
    return fail(`URL tidak valid: "${value}". Gunakan link capcut.com atau capcutshare.com.`);
  }

  try {
    const res = await fetchWithTimeout(RESOLVE_URL, {
      method: 'POST',
      headers: headers({ 'content-type': 'application/json', accept: 'application/json' }),
      body: JSON.stringify({ url: value }),
    });

    let data;
    try {
      data = await res.json();
    } catch {
      return fail(
        res.ok
          ? 'Server tidak mengirim JSON yang valid.'
          : `Gagal mengambil data (HTTP ${res.status}).`,
      );
    }

    if (!res.ok || !data?.ok) {
      const msg = data?.error || `Gagal mengambil data (HTTP ${res.status}).`;
      return fail(msg);
    }

    const item = data.result;
    if (!item || !item.videoUrl) return fail('Link video tidak ditemukan untuk URL ini.');

    const filename = safeName(item.title, item.templateId);

    return ok({
      input_url: value,
      title: item.title ?? null,
      author: item.author ?? null,
      template_id: item.templateId ?? null,
      source_url: item.sourceUrl ?? null,
      cover: item.coverUrl ?? null,
      video: item.videoUrl,
      width: toNumber(item.width),
      height: toNumber(item.height),
      resolution: item.width && item.height ? `${item.width}x${item.height}` : null,
      duration_ms: toNumber(item.durationMs),
      duration: formatDuration(item.durationMs),
      size_bytes: toNumber(item.sizeBytes),
      format: item.format ?? null,
      quality: item.qualityLabel ?? null,
      watermark_free: item.watermarkFree ?? null,
      has_capcut_logo: item.hasCapCutLogo ?? null,
      filename,
      downloads: {
        mp4: buildDownloadUrl(item, 'mp4'),
        mp3: buildDownloadUrl(item, 'mp3'),
      },
    });
  } catch (err) {
    if (err?.name === 'TimeoutError') return fail('Waktu habis. Server terlalu lama merespons.');
    return fail(`Gagal terhubung ke server: ${err.message}`);
  }
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const positional = [];

  for (const a of args) {
    if (a === '-h' || a === '--help') return { url: '', error: USAGE };
    if (a.startsWith('-')) return { url: '', error: `Opsi tidak dikenal: ${a}\n${USAGE}` };
    positional.push(a);
  }

  if (!positional.length) return { url: '', error: `URL kurang.\n${USAGE}` };
  return { url: positional.join(' ').trim(), error: null };
}

async function main(argv) {
  const { url, error } = parseArgs(argv);
  if (error) return { out: fail(error), code: 1 };

  const out = await resolve(url);
  return { out, code: out.status ? 0 : 1 };
}

if (require.main === module) {
  main(process.argv).then(({ out, code }) => {
    console.log(JSON.stringify(out, null, 2));
    process.exitCode = code;
  });
}

module.exports = { BASE_URL, RESOLVE_URL, DOWNLOAD_URL, USAGE, resolve };