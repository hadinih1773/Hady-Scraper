/*
 * netflix.js Scrape By Hady.
 * About Hady : https://hadinih.vercel.app.
 * Base URL : https://riiproject-gacha-netflix-premium.vercel.app
 */

/**
Netflix Token Scrape
Credit : Sakaxabell
*/
const https = require('https')
const { URL } = require('url')

const SITE = 'https://riiproject-gacha-netflix-premium.vercel.app/'
const API = 'https://api.yonzofficial.cloud/nftools/create?apikey=FL4K&plan=premium'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'

function get(url, headers) {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const r = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: 'GET',
      headers: Object.assign({ 'User-Agent': UA, Accept: '*/*' }, headers || {})
    }, res => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          text: Buffer.concat(chunks).toString('utf8'),
          headers: res.headers
        })
      })
    })
    r.on('error', reject)
    r.setTimeout(20000, () => { r.destroy(); reject(new Error('timeout')) })
    r.end()
  })
}

function decodePage(html) {
  const m = html.match(/atob\('([^']+)'\)/)
  if (!m) return null
  return Buffer.from(m[1], 'base64').toString('utf8')
}

async function info() {
  const page = await get(SITE)
  const decoded = decodePage(page.text)
  const apiMatch = decoded && decoded.match(/API_URL\s*=\s*"([^"]+)"/)
  return {
    command: 'info',
    site: SITE,
    page_status: page.status,
    encoded: true,
    title: decoded && (decoded.match(/<title>([^<]+)<\/title>/) || [])[1] || null,
    api_url: apiMatch ? apiMatch[1] : API,
    note: 'frontend only, logic is single GET to external API'
  }
}

async function generate() {
  const r = await get(API, { Accept: 'application/json' })
  let data
  try {
    data = JSON.parse(r.text)
  } catch {
    throw new Error('api non-json status=' + r.status)
  }

  const link =
    data.link ||
    data.url ||
    (data.result && (data.result.link || data.result.url)) ||
    (data.data && (data.data.link || data.data.url)) ||
    (typeof data.result === 'string' ? data.result : null)

  return {
    command: 'generate',
    http_status: r.status,
    creator: data.creator || null,
    status: data.status,
    plan: data.data && data.data.plan,
    quality: data.data && data.data.quality,
    country: data.data && data.data.country,
    token: data.data && data.data.token ? String(data.data.token).slice(0, 40) + '...' : null,
    url: link || null,
    raw_keys: Object.keys(data),
    rate_limit: {
      remaining: r.headers['ratelimit-remaining'] || r.headers['x-ratelimit-remaining'] || null,
      limit: r.headers['ratelimit-limit'] || r.headers['x-ratelimit-limit'] || null
    }
  }
}

const cmd = (process.argv[2] || 'help').toLowerCase()

;(async () => {
  try {
    let out
    if (cmd === 'info' || cmd === 'i') out = await info()
    else if (cmd === 'generate' || cmd === 'g' || cmd === 'gen') out = await generate()
    else if (cmd === 'full' || cmd === 'f') {
      const a = await info()
      const b = await generate()
      out = { command: 'full', site: a, api: b }
    } else {
      out = {
        usage: [
          'node rii.js info',
          'node rii.js generate',
          'node rii.js full'
        ],
        examples: [
          'node rii.js info',
          'node rii.js generate'
        ]
      }
    }
    console.log(JSON.stringify(out, null, 2))
  } catch (e) {
    console.error(JSON.stringify({ error: e.message }))
    process.exit(1)
  }
})()
