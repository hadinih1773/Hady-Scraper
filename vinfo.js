#!/usr/bin/env node
/*
 * vinfo.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://vercel.com
 */

/**
 * vinfo.js — Ambil info publik dari deployment Vercel.
 *
 * Pemakaian:
 *   node vinfo.js <url>
 *
 * Contoh:
 *   node vinfo.js https://obfuscator-zenn.vercel.app
 */

const axios = require('axios');

const CREATOR = 'Hady';

function emit(obj) {
  process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
}

async function getInfo(url) {
  const info = {
    url,
    timestamp: new Date().toISOString(),
    headers: {},
    redirects: [],
    endpoints: {},
    findings: []
  };

  // 1. HEAD request — ambil headers
  try {
    const res = await axios.head(url, {
      maxRedirects: 0,
      validateStatus: () => true,
      timeout: 15000,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
          '(KHTML, like Gecko) Chrome/120.0 Safari/537.36'
      }
    });
    info.headers = res.headers;
  } catch (e) {
    if (e.response) info.headers = e.response.headers;
  }

  // 2. GET utama — cek body + framework
  try {
    const res = await axios.get(url, {
      timeout: 15000,
      validateStatus: () => true,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
          '(KHTML, like Gecko) Chrome/120.0 Safari/537.36'
      }
    });

    const html = typeof res.data === 'string' ? res.data : '';

    // Deteksi framework dari header & HTML
    const frameworks = [];
    if (res.headers['x-powered-by']) frameworks.push(res.headers['x-powered-by']);
    if (res.headers['x-nextjs-cache']) frameworks.push('Next.js');
    if (html.includes('__NEXT_DATA__')) frameworks.push('Next.js (Pages Router)');
    if (html.includes('self.__next_f')) frameworks.push('Next.js (App Router)');
    if (html.includes('__NUXT__')) frameworks.push('Nuxt');
    if (html.includes('data-reactroot')) frameworks.push('React');
    if (html.includes('data-svelte')) frameworks.push('Svelte');
    if (html.includes('__remixContext')) frameworks.push('Remix');
    info.frameworks = [...new Set(frameworks)];

    // Build ID / deployment hints dari HTML
    const buildIdMatch = html.match(/"buildId":"([^"]+)"/);
    if (buildIdMatch) info.buildId = buildIdMatch[1];

    const assetPrefixMatch = html.match(/"assetPrefix":"([^"]+)"/);
    if (assetPrefixMatch) info.assetPrefix = assetPrefixMatch[1];

    // Cari referensi deployment URL
    const deployMatch = html.match(/([a-z0-9-]+)-[a-z0-9]{8,}\.vercel\.app/g);
    if (deployMatch) info.deploymentRefs = [...new Set(deployMatch)];

    // Meta info
    info.meta = {
      title: (html.match(/<title[^>]*>([^<]+)<\/title>/i) || [])[1] || '',
      description: (html.match(/<meta[^>]+name="description"[^>]+content="([^"]+)"/i) || [])[1] || '',
      ogImage: (html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i) || [])[1] || ''
    };

    // Script yang di-load — bocorkan struktur build
    const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
    info.scripts = scripts.slice(0, 30);

    // CSS
    const css = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)].map((m) => m[1]);
    info.stylesheets = css.slice(0, 30);
  } catch (e) {
    info.error = e.message;
  }

  // 3. Cek endpoint build info Next.js
  const probeEndpoints = [
    '/_next/static/',
    '/_next/data/',
    '/api/',
    '/.well-known/',
    '/robots.txt',
    '/sitemap.xml',
    '/manifest.json',
    '/_src',
    '/_logs'
  ];

  for (const ep of probeEndpoints) {
    try {
      const res = await axios.get(url.replace(/\/$/, '') + ep, {
        timeout: 8000,
        validateStatus: () => true,
        maxRedirects: 0
      });
      info.endpoints[ep] = {
        status: res.status,
        size: typeof res.data === 'string' ? res.data.length : 0,
        contentType: res.headers['content-type'] || '',
        location: res.headers['location'] || null
      };
    } catch (e) {
      info.endpoints[ep] = { error: e.message };
    }
  }

  // 4. Analisis temuan
  if (info.headers['x-vercel-id']) {
    info.findings.push(`Region/ID: ${info.headers['x-vercel-id']}`);
  }
  if (info.endpoints['/_src']?.status === 200) {
    info.findings.push('⚠️ /_src TERBUKA — source code bisa diakses!');
  } else if (info.endpoints['/_src']?.status === 302 || info.endpoints['/_src']?.status === 401) {
    info.findings.push('/_src dilindungi (redirect/login).');
  }
  if (info.endpoints['/_logs']?.status === 200) {
    info.findings.push('⚠️ /_logs TERBUKA!');
  }
  if (info.buildId) {
    info.findings.push(`Next.js buildId: ${info.buildId}`);
  }

  return info;
}

(async () => {
  const url = process.argv[2];
  if (!url) {
    emit({
      status: false,
      creator: CREATOR,
      error: 'Pemakaian: node vinfo.js <url>',
      data: []
    });
    process.exit(1);
  }

  const info = await getInfo(url);

  emit({
    status: true,
    creator: CREATOR,
    result: info
  });
})();
