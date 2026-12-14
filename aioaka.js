/*
 * aioaka.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://aio-dl.akaa.dev
 */

/**
 * aka.js  @~T Scraper AIO Downloader (aio-dl.akaa.dev / akaDL)
 *
 * Mendukung 15 platform: YouTube, TikTok, Instagram, X (Twitter),
 * Facebook, Pinterest, Threads, Douyin, Vimeo, SoundCloud, Likee,
 * SnackVideo, Twitch, Dailymotion, Bilibili.
 *
 * Cara kerja: kirim URL ke API -> dapat processId -> poll job sampai
 * "ready" -> ambil hasil lengkap dari /v1/media/result/{id}.
 * Media di server dihapus setelah 2 jam, jadi URL unduhan hanya berlaku sebentar (token diputar terus).
 *
 * Pemakaian sebagai module (untuk bot):
 *   const aka = require('./aka');
 *   const info = await aka('https://www.tiktok.com/@user/video/123');
 *   info.video   -> URL unduh video mp4 (tanpa watermark)
 *   info.audio   -> URL unduh audio mp3
 *   info.images  -> array URL gambar (Instagram/Pinterest/carousel)
 *
 *   // Shortcut
 *   await aka.video('https://youtu.be/...');  // info video saja
 *   await aka.audio('https://open.spotify...'); // audio mp3 saja
 *
 * Pemakaian CLI:
 *   node aka.js <url>              -> semua info (JSON)
 *   node aka.js <url> video        -> video saja
 *   node aka.js <url> audio        -> audio saja
 *   node aka.js <url> --save       -> tambahan: simpan semua link ke oke.txt
 *
 * Butuh: axios (sudah ada di bot), Node.js 14+
 */
const axios = require('axios');

const ORIGIN = 'https://aio-dl.akaa.dev';
const API = 'https://aio-api.akaa.dev';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const H = { 'User-Agent': UA, 'Origin': ORIGIN, 'Referer': ORIGIN + '/' };

// Kirim URL ke server, dapatkan processId
async function resolve(url, timeout = 60000) {
    const { status, data } = await axios.post(API + '/v1/resolve',
        { url },
        { headers: { ...H, 'Content-Type': 'application/json' }, timeout, validateStatus: null }
    ).catch(e => ({ status: 0, data: null, err: e }));

    if (status === 0) throw new Error('Gagal terhubung ke aio-api.akaa.dev');
    if ((status === 200 || status === 409) && data && data.processId) return data.processId;
    throw new Error(
        data && (data.message || data.error) ? (data.message || data.error) :
        (status === 400 ? 'URL tidak valid / tidak didukung' :
         status === 429 ? 'Rate limit, coba beberapa saat lagi' :
         'Gagal resolve URL (status ' + status + ')')
    );
}

// Poll satu job sampai ready/failed
async function poll(processId, { interval = 2000, maxPolls = 150, timeout = 60000 } = {}) {
    for (let i = 0; i < maxPolls; i++) {
        const { data } = await axios.get(API + '/v1/jobs/' + encodeURIComponent(processId),
            { headers: H, timeout }).catch(() => ({ data: null }));
        if (data) {
            if (data.stage === 'ready') return data;
            if (data.stage === 'failed') {
                throw new Error(data.failureReason || 'Proses gagal di server');
            }
        }
        await new Promise(r => setTimeout(r, interval));
    }
    throw new Error('Timeout menunggu proses server');
}

// Ambil hasil lengkap (outputs + metadata) dari media result
async function result(processId, timeout = 60000) {
    const { data } = await axios.get(API + '/v1/media/result/' + encodeURIComponent(processId),
        { headers: H, timeout }).catch(() => ({ data: null }));
    if (!data || !data.outputs) throw new Error('Gagal mengambil hasil media');
    return data;
}

/**
 * Ambil semua info media dari satu URL (15 platform).
 * @param {string} url  Link publik platform apa pun yang didukung
 * @param {object} opts { interval, maxPolls, timeout }
 */
async function aka(url, opts) {
    if (!url || !/^https?:\/\//i.test(url)) {
        throw new Error('URL tidak valid');
    }
    const processId = await resolve(url);
    await poll(processId, opts);
    const data = await result(processId);

    const pick = (role, kind) => {
        const o = data.outputs.find(o =>
            (role ? o.role === role : true) && (kind ? o.kind === kind : true)) || null;
        return o ? {
            dl: o.downloadUrl,          // unduh langsung
            stream: o.streamUrl,        // buat streaming/link range
            size: o.byteSize,
            quality: o.qualityLabel,
            width: o.width,
            height: o.height,
            codec: o.codec,
            fps: o.fps,
            bitrate: o.bitrateKbps
        } : null;
    };

    const meta = data.metadata || {};
    const images = data.outputs
        .filter(o => o.kind === 'image')
        .map(o => ({ dl: o.downloadUrl, stream: o.streamUrl, size: o.byteSize, width: o.width, height: o.height, quality: o.qualityLabel }));

    return {
        processId: data.processId,
        platform: data.platform,
        type: data.kind,
        title: meta.title || null,
        author: {
            name: (meta.author && meta.author.displayName) || null,
            username: (meta.author && meta.author.username) || null,
            publishedAt: (meta.author && meta.author.publishedAt) || null
        },
        stats: {
            views: meta.stats ? meta.stats.views : null,
            likes: meta.stats ? meta.stats.likes : null,
            comments: meta.stats ? meta.stats.comments : null,
            shares: meta.stats ? meta.stats.shares : null
        },
        video: pick('primary', 'video'),
        audio: pick('audio', 'audio') || pick('audio'),      // mp3 kalau ada
        thumbnail: pick('thumbnail', 'image'),
        images: images                                      // untuk IG/Pinterest/carousel
    };
}

/** Video saja  @~T praktis buat fitur tiktok/youtube di bot */
aka.video = async function (url, opts) {
    const info = await aka(url, opts);
    if (!info.video) throw new Error('Tidak ada output video untuk URL ini');
    return {
        title: info.title,
        url: info.video.dl,
        stream: info.video.stream,
        size: info.video.size,
        quality: info.video.quality,
        duration: info.video.duration,
        audio: info.audio ? info.audio.dl : null,
        thumbnail: info.thumbnail ? info.thumbnail.dl : null,
        author: info.author.name,
        platform: info.platform
    };
};

/** Audio/mp3 saja */
aka.audio = async function (url, opts) {
    const info = await aka(url, opts);
    if (!info.audio) throw new Error('Tidak ada output audio untuk URL ini');
    return {
        title: info.title,
        url: info.audio.dl,
        stream: info.audio.stream,
        size: info.audio.size,
        bitrate: info.audio.bitrate,
        thumbnail: info.thumbnail ? info.thumbnail.dl : null,
        author: info.author.name,
        platform: info.platform
    };
};

/** Gambar saja  @~T IG/Pinterest/carousel */
aka.image = async function (url, opts) {
    const info = await aka(url, opts);
    if (!info.images.length) throw new Error('Tidak ada output gambar untuk URL ini');
    return {
        title: info.title,
        images: info.images.map(i => i.dl),
        platform: info.platform,
        author: info.author.name
    };
};

module.exports = aka;

/* ================= CLI ================= */
if (require.main === module) {
    (async () => {
        const arg = process.argv.slice(2).filter(a => a !== '--save');
        const mode = ['video', 'audio', 'image'].includes(arg[1]) ? arg[1] : null;
        const url = arg[0];
        const saveFlag = process.argv.includes('--save');

        if (!url) {
            console.log('Pemakaian: node aka.js <url> [video|audio]');
            process.exit(1);
        }
        try {
            let out;
            if (mode === 'video') out = await aka.video(url);
            else if (mode === 'audio') out = await aka.audio(url);
            else if (mode === 'image') out = await aka.image(url);
            else out = await aka(url);
            console.log(JSON.stringify(out, null, 2));

            if (saveFlag) {
                const fs = require('fs');
                const lines = out.images ? out.images.map(i => (typeof i === 'string' ? i : i.dl)) :
                    [out.url].filter(Boolean);
                fs.writeFileSync('result.txt', lines.join('\n') + '\n');
                console.info('\n-> Link disimpan ke result.txt');
            }
        } catch (err) {
            console.error('Error:', err.message);
            process.exit(1);
        }
    })();
}
