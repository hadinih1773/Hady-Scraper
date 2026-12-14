/**
 * 48live.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://48live.my.id
 * Type : HTML scrape + parser sendiri (CommonJS, tanpa library)
 * Description : Ambil data member JKT48 dari halaman profil 48live.my.id.
 *   Data ada di dalam <script id="__NUXT_DATA__">. Script ini mengubah format
 *   ringkas Nuxt (array referensi) jadi objek biasa tanpa bantuan library.
 * Note : Tidak perlu `npm install`. Cukup Node.js 18+ (fetch bawaan).
 */

'use strict';

const BASE_URL = process.env.LIVE48_BASE || 'https://48live.my.id';
const TIMEOUT_MS = 30000;
const CREATOR = 'Hady';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

// Pembungkus khusus Nuxt. Isinya cuma perlu dibuka.
const WRAPPERS = new Set([
  'Reactive',
  'ShallowReactive',
  'Ref',
  'ShallowRef',
  'ShallowReactiveRef',
  'skipHydrate',
]);

const ok = (result) => ({ status: true, creator: CREATOR, result });
const fail = (message) => ({ status: false, creator: CREATOR, message });

// "Freya Jayawardana" -> "freya"
function slugify(name) {
  const clean = String(name || '').trim().toLowerCase();
  if (!clean) return '';
  return clean.split(/\s+/)[0].replace(/[^a-z0-9_-]/g, '');
}

/**
 * Nuxt menyimpan data sebagai array datar. Angka di dalam objek/array adalah
 * nomor index ke array itu. Angka yang berdiri sendiri di satu index adalah
 * nilai asli. Fungsi ini membuka semua referensi.
 */
function unflatten(data) {
  const memo = new Map();

  function resolve(index) {
    if (memo.has(index)) return memo.get(index);

    const value = data[index];

    // Nilai sederhana: string, angka asli, boolean, null.
    if (value === null || typeof value !== 'object') return value;

    if (Array.isArray(value)) {
      const tag = value[0];

      if (WRAPPERS.has(tag)) {
        const inner = resolve(value[1]);
        memo.set(index, inner);
        return inner;
      }
      if (tag === 'EmptyRef') {
        memo.set(index, null);
        return null;
      }
      if (tag === 'Date' || tag === 'BigInt' || tag === 'RegExp') {
        const plain = String(value[1]);
        memo.set(index, plain);
        return plain;
      }

      const list = [];
      memo.set(index, list);
      for (const item of value) {
        list.push(typeof item === 'number' ? resolve(item) : item);
      }
      return list;
    }

    const object = {};
    memo.set(index, object);
    for (const key of Object.keys(value)) {
      const ref = value[key];
      object[key] = typeof ref === 'number' ? resolve(ref) : ref;
    }
    return object;
  }

  return resolve(1);
}

function extractPayload(html) {
  const match = html.match(/<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

// Cari objek member di dalam data: punya nickname, slug, dan foto/showroom.
function findMember(root) {
  const seen = new Set();
  let found = null;

  (function walk(node, depth) {
    if (found || !node || typeof node !== 'object' || depth > 8) return;
    if (seen.has(node)) return;
    seen.add(node);

    if (
      !Array.isArray(node) &&
      node.nickname !== undefined &&
      node.url !== undefined &&
      (node.img !== undefined || node.img_alt !== undefined || node.showroom_id !== undefined)
    ) {
      found = node;
      return;
    }
    for (const key of Object.keys(node)) walk(node[key], depth + 1);
  })(root, 0);

  if (!found) return null;

  return {
    name: found.name ?? null,
    nickname: found.nickname ?? null,
    fullname: found.fullname ?? null,
    slug: found.url ?? null,
    group: found.group ?? null,
    team: found.team ?? null,
    generation: found.generation ?? null,
    jikosokai: found.jikosokai ?? null,
    birthdate: found.birthdate ?? null,
    bloodType: found.bloodType ?? null,
    height: found.height ?? null,
    isGraduate: found.is_graduate ?? null,
    isGroup: found.is_group ?? null,
    img: found.img ?? null,
    imgAlt: found.img_alt ?? null,
    banner: found.banner ?? null,
    showroomId: found.showroom_id ?? null,
    showroomExists: found.showroom_exists ?? null,
    description: found.description ?? null,
    socials: found.socials ?? [],
    stats: found.stats ?? null,
  };
}

async function getMember(name, options = {}) {
  const slug = slugify(name);
  if (!slug) return fail('Nama member kosong.');

  const base = (options.base || BASE_URL).replace(/\/+$/, '');
  const url = `${base}/member/${encodeURIComponent(slug)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeout || TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
      },
    });

    if (response.status === 404) return fail(`Member "${slug}" tidak ada. (404)`);
    if (!response.ok) return fail(`HTTP ${response.status} untuk ${url}`);

    const html = await response.text();
    const data = extractPayload(html);
    if (!data) return fail('Payload __NUXT_DATA__ tidak ditemukan atau rusak.');

    const member = findMember(unflatten(data));
    if (!member) return fail(`Data member "${slug}" tidak ditemukan di halaman.`);

    return ok({ url, data: member });
  } catch (error) {
    if (error.name === 'AbortError') return fail(`Timeout ${options.timeout || TIMEOUT_MS} ms.`);
    return fail(error.message || 'Request gagal.');
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { getMember, slugify, unflatten, extractPayload };

if (require.main === module) {
  (async () => {
    const args = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
    const mode = args[0] === 'detail' ? args[1] : args[0];
    const names = args[0] === 'detail' ? args.slice(1) : args;

    if (!names.length) {
      console.error('Usage: node 48live.js <nama> [nama2 ...]');
      console.error('Contoh: node 48live.js freya');
      console.error('Contoh: node 48live.js freya zee olla');
      process.exitCode = 1;
      return;
    }

    const results = [];
    for (const name of names) {
      const one = await getMember(name);
      results.push({ query: name, ...one });
    }

    const output = results.length === 1
      ? results[0]
      : { status: results.every((r) => r.status), creator: CREATOR, result: results };

    console.log(JSON.stringify(output, null, 2));
    if (results.some((r) => !r.status)) process.exitCode = 1;
  })();
}
