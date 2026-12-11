/*
 * copyweb.js Scrape By Hady.
 * About Hady : https://hadinih.vercel.app.
 * Base URL : https://copywebsitetarget.netlify.app
 */

/**
 * CopyWebsiteTarget Scraper
 * Creator: IzzXd
 * Base: https://copywebsitetarget.netlify.app
 * Saluran: https://whatsapp.com/channel/0029VbCv97v9Bb5tC5cZFl0K
 */

const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

const BASE_URL = 'https://copywebsitetarget.netlify.app';
const API_URL = `${BASE_URL}/api/extract`;
const FALLBACK_API_URL = `${BASE_URL}/.netlify/functions/extract`;

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function uploadTmpfiles(buffer, filename) {
    const form = new FormData();
    form.set('file', new Blob([buffer]), filename);

    const res = await fetch('https://tmpfiles.org/api/v1/upload', {
        method: 'POST',
        headers: { 'User-Agent': USER_AGENT },
        body: form
    });

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.data?.url) {
        throw new Error(data?.message || `Tmpfiles upload gagal status ${res.status}`);
    }

    const pageRes = await fetch(data.data.url, {
        headers: { 'User-Agent': USER_AGENT }
    });
    const pageHtml = await pageRes.text();
    const match = pageHtml.match(/href="([^"]*\/dl\/[^"]+)"/);
    if (match && match[1]) {
        return match[1];
    }

    return data.data.url.replace('tmpfiles.org/', 'tmpfiles.org/dl/');
}

async function uploadLitterbox(buffer, filename) {
    const form = new FormData();
    form.set('reqtype', 'fileupload');
    form.set('time', '72h');
    form.set('fileToUpload', new Blob([buffer]), filename);

    const res = await fetch('https://litterbox.catbox.moe/resources/internals/api.php', {
        method: 'POST',
        headers: { 'User-Agent': USER_AGENT },
        body: form
    });

    const text = await res.text();
    if (res.ok && /^https?:\/\//i.test(text.trim())) {
        return text.trim();
    }
    throw new Error(`Litterbox upload gagal status ${res.status}`);
}

async function uploadZip(buffer, filename) {
    try {
        return await uploadTmpfiles(buffer, filename);
    } catch (_) {
        return await uploadLitterbox(buffer, filename);
    }
}

async function extract(targetUrl, options = {}) {
    if (!targetUrl || typeof targetUrl !== 'string') {
        throw new Error('URL target tidak boleh kosong');
    }

    let normalizedUrl = targetUrl.trim();
    if (!/^https?:\/\//i.test(normalizedUrl)) {
        normalizedUrl = `https://${normalizedUrl}`;
    }

    const payload = JSON.stringify({ url: normalizedUrl });
    const headers = {
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
        'Origin': BASE_URL,
        'Referer': `${BASE_URL}/`
    };

    let response = await fetch(API_URL, {
        method: 'POST',
        headers,
        body: payload
    });

    if (response.status === 404) {
        response = await fetch(FALLBACK_API_URL, {
            method: 'POST',
            headers,
            body: payload
        });
    }

    const rawText = await response.text();
    let data;
    try {
        data = JSON.parse(rawText);
    } catch (_) {
        throw new Error(`Gagal memproses respons server (${response.status}): ${rawText.slice(0, 100)}`);
    }

    if (!response.ok || !data.success) {
        throw new Error(data.error || data.message || `Ekstraksi gagal status ${response.status}`);
    }

    const files = Array.isArray(data.files) ? data.files : [];
    const zip = new JSZip();

    for (const file of files) {
        const relPath = file.path || file.name || 'file.bin';
        let fileBuffer;
        if (file.isBinary && file.dataUrl) {
            const parts = file.dataUrl.split(',');
            fileBuffer = Buffer.from(parts[1] || '', 'base64');
        } else if (file.content !== undefined) {
            fileBuffer = Buffer.from(file.content, 'utf-8');
        } else {
            fileBuffer = Buffer.alloc(0);
        }
        zip.file(relPath, fileBuffer);
    }

    const zipBuffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 }
    });

    const safeDomain = (data.domain || 'website').replace(/[^a-zA-Z0-9.-]/g, '_');
    const zipFileName = `${safeDomain}_dump.zip`;
    const downloadUrl = await uploadZip(zipBuffer, zipFileName);

    let savedDir = null;
    let localZipPath = null;

    if (options.save) {
        const outDir = path.resolve(typeof options.save === 'string' ? options.save : `./${safeDomain}`);
        fs.mkdirSync(outDir, { recursive: true });

        for (const file of files) {
            const relPath = file.path || file.name || 'file.bin';
            const targetFilePath = path.join(outDir, relPath);
            fs.mkdirSync(path.dirname(targetFilePath), { recursive: true });

            let fileBuffer;
            if (file.isBinary && file.dataUrl) {
                const parts = file.dataUrl.split(',');
                fileBuffer = Buffer.from(parts[1] || '', 'base64');
            } else if (file.content !== undefined) {
                fileBuffer = Buffer.from(file.content, 'utf-8');
            } else {
                fileBuffer = Buffer.alloc(0);
            }
            fs.writeFileSync(targetFilePath, fileBuffer);
        }
        savedDir = outDir;
    }

    if (options.zip) {
        const zipFile = typeof options.zip === 'string' ? options.zip : zipFileName;
        const resolvedZipPath = path.resolve(zipFile);
        fs.mkdirSync(path.dirname(resolvedZipPath), { recursive: true });
        fs.writeFileSync(resolvedZipPath, zipBuffer);
        localZipPath = resolvedZipPath;
    }

    const fileSummaries = files.map(f => ({
        path: f.path,
        name: f.name,
        ext: f.ext,
        size: f.size,
        type: f.type,
        isBinary: Boolean(f.isBinary),
        originalUrl: f.originalUrl
    }));

    const result = {
        Creator: 'IzzXd',
        Saluran: 'https://whatsapp.com/channel/0029VbCv97v9Bb5tC5cZFl0K',
        status: true,
        targetUrl: data.targetUrl,
        domain: data.domain,
        download: downloadUrl,
        totalFiles: data.totalFiles,
        totalSize: data.totalSize
    };

    if (savedDir) {
        result.savedDir = savedDir;
    }
    if (localZipPath) {
        result.localZipPath = localZipPath;
    }

    return result;
}

function parseArgs(args) {
    const options = {};
    let url = null;

    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '--save' || arg === '-s') {
            const next = args[i + 1];
            if (next && !next.startsWith('-')) {
                options.save = next;
                i++;
            } else {
                options.save = true;
            }
        } else if (arg === '--zip' || arg === '-z') {
            const next = args[i + 1];
            if (next && !next.startsWith('-')) {
                options.zip = next;
                i++;
            } else {
                options.zip = true;
            }
        } else if (!url && !arg.startsWith('-')) {
            url = arg;
        }
    }

    return { url, options };
}

async function main() {
    const args = process.argv.slice(2);
    const { url, options } = parseArgs(args);

    if (!url) {
        console.log('Usage:\n node copywebsitetarget.js <url>');
        process.exit(0);
    }

    try {
        const result = await extract(url, options);
        console.log(JSON.stringify(result, null, 2));
    } catch (err) {
        console.log(JSON.stringify({
            Creator: 'IzzXd',
            Saluran: 'https://whatsapp.com/channel/0029VbCv97v9Bb5tC5cZFl0K',
            status: false,
            error: err.message
        }, null, 2));
        process.exit(1);
    }
}

if (require.main === module) {
    main();
}

module.exports = { extract };
