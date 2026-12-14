/*
 * text2imgdeepai.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://deepai.org
 */

'use strict';

const crypto = require('crypto');

const BASE = 'https://deepai.org';
const PAGE = `${BASE}/machine-learning-model/text2img`;
const API = 'https://api.deepai.org/api/text2img';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SALT = 'hackers_become_a_little_stinkier_every_time_they_hack';

/** MD5 with the hex reversed, same as the site's hash function. */
const hash = (text) => crypto.createHash('md5').update(text).digest('hex').split('').reverse().join('');

/**
 * Build the "tryit" key that deepai.org makes in the browser.
 * The key is tied to the User-Agent, so the header must send the same one.
 */
function islandKey() {
  const random = String(Math.round(Math.random() * 1e11));
  const inner = hash(UA + random + SALT);
  return `tryit-${random}-${hash(UA + hash(UA + inner))}`;
}

/**
 * Read the API key from env, or make a tryit key.
 */
function apiKey() {
  return process.env.DEEPAI_API_KEY?.trim() || islandKey();
}

/**
 * Generate an image from a prompt.
 * @param {string} prompt
 * @param {{ width?: number, height?: number, version?: string }} [opts]
 */
async function generate(prompt, opts = {}) {
  const text = String(prompt || '').trim();
  if (!text) throw new Error('Prompt kosong');

  const width = Number(opts.width) || 512;
  const height = Number(opts.height) || 512;
  const version = opts.version || 'hd';

  const form = new FormData();
  form.append('text', text);
  form.append('generation_source', 'img');
  form.append('image_generator_version', version);
  form.append('width', String(width));
  form.append('height', String(height));

  const res = await fetch(API, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'api-key': apiKey(),
      origin: BASE,
      referer: PAGE,
      'user-agent': UA,
    },
    body: form,
    signal: AbortSignal.timeout(180000),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.output_url) {
    const reason = data?.status || data?.message || data?.err || `HTTP ${res.status}`;
    if (res.status === 401) {
      throw new Error(`${reason}. Isi DEEPAI_API_KEY untuk memakai api key resmi.`);
    }
    throw new Error(reason);
  }

  return {
    imageUrl: data.output_url,
    shareUrl: data.share_url || null,
    id: data.id || null,
    width,
    height,
    version,
    prompt: text,
  };
}

module.exports = { generate };

if (require.main === module) {
  const args = process.argv.slice(2);
  const flag = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
  const prompt = args.filter((a) => !a.startsWith('--')).join(' ').trim();

  if (!prompt) {
    console.log(JSON.stringify({
      status: false,
      creator: 'Hady',
      message: 'Cara pakai: node tex2ingdeepai.js "kucing astronot" [--size=768] [--version=hd]',
    }, null, 2));
    process.exit(1);
  }

  const size = Number(flag('size')) || undefined;

  generate(prompt, { width: size, height: size, version: flag('version') })
    .then((result) => {
      console.log(JSON.stringify({ status: true, creator: 'Hady', result }, null, 2));
    })
    .catch((err) => {
      console.log(JSON.stringify({ status: false, creator: 'Hady', message: err.message }, null, 2));
      process.exit(1);
    });
}
