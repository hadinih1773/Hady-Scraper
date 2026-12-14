/*
 * deepai.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://api.deepai.org
 */

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const readline = require('node:readline');

const SITE = 'https://deepai.org';
const API = 'https://api.deepai.org';
const ENDPOINT = `${API}/hacking_is_a_serious_crime`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const SALT = 'hackers_become_a_little_stinkier_every_time_they_hack';

const MODELS = ['standard', 'online', 'math', 'genius', 'super_genius', 'gemini-2.5-flash-lite', 'deepseek-v3.2'];
const STYLES = ['chat', 'ai-code', 'mathematics', 'gpt-4', 'goku'];

function md5rev(text) {
  return crypto.createHash('md5').update(text).digest('hex').split('').reverse().join('');
}

function makeTryItKey(ua = UA) {
  const digits = String(Math.floor(Math.random() * 1e11));
  return `tryit-${digits}-${md5rev(ua + md5rev(ua + md5rev(ua + digits + SALT)))}`;
}

function flag(args, name) {
  const hit = args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return '';
  return hit.includes('=') ? hit.split('=').slice(1).join('=') : 'true';
}

function toMessages(input) {
  if (Array.isArray(input)) return input.map((m) => ({ role: m.role || 'user', content: String(m.content ?? m) }));
  if (input && typeof input === 'object') return [{ role: input.role || 'user', content: String(input.content ?? '') }];
  return [{ role: 'user', content: String(input ?? '') }];
}

async function chat(input, opts = {}) {
  const apiKey = opts.apiKey || process.env.DEEPAI_API_KEY || makeTryItKey();
  const model = opts.model || 'standard';
  const style = opts.style || 'chat';
  const messages = opts.history ? [...opts.history, ...toMessages(input)] : toMessages(input);

  const form = new FormData();
  form.set('chat_style', style);
  form.set('chatHistory', JSON.stringify(messages));
  form.set('model', model);
  form.set('session_uuid', opts.sessionUuid || crypto.randomUUID());
  form.set('hacker_is_stinky', 'very_stinky');
  form.set('enabled_tools', '["image_generator","image_editor"]');
  form.set('tool_activity_support', '1');
  form.set('thinking_image_tool_support', '1');
  if (opts.web) form.set('web_access_enabled', 'true');
  if (opts.language) form.set('language', opts.language);

  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      'user-agent': UA,
      origin: SITE,
      referer: `${SITE}/chat`,
      accept: '*/*',
    },
    body: form,
    signal: AbortSignal.timeout(180000),
  });

  const raw = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${raw.slice(0, 300)}`);

  return parseStream(raw, { status: res.status });
}

function parseStream(raw, meta = {}) {
  const result = {
    reply: '',
    thinking: '',
    images: [],
    shareUrl: null,
    taskId: null,
    status: null,
    packets: [],
    raw,
  };

  let text = String(raw || '');

  const trimmed = text.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const json = JSON.parse(trimmed);
      if (json.task_id) result.taskId = json.task_id;
      if (json.status) result.status = json.status;
      if (json.message || json.content) result.reply = json.message || json.content || '';
      if (json.images) result.images = collectImages(json);
      return result;
    } catch {
      // Fall through to stream parsing.
    }
  }

  text = text.replace(/\x1dTHINKING_START([\s\S]*?)\x1dTHINKING_END/g, (_m, block) => {
    let cleaned = String(block).replace(/^\s*\d+s\x1e/, '').trim();
    if (cleaned) result.thinking = result.thinking ? `${result.thinking}\n${cleaned}` : cleaned;
    return '';
  });

  const parts = text.split('\x1c');
  const visible = [];

  for (let i = 0; i < parts.length; i += 1) {
    const chunk = parts[i];
    if (i % 2 === 0) {
      visible.push(chunk);
      continue;
    }

    const packetText = chunk.trim();
    if (!packetText) continue;

    let json = null;
    try {
      json = JSON.parse(packetText);
    } catch {
      // Not JSON, keep as raw packet.
    }

    if (json) {
      result.packets.push(json);
      if (json.tool_activity) continue;
      if (json.task_id) result.taskId = json.task_id;
      if (json.status) result.status = json.status;
      if (json.share_url || json.url || json.output_url) {
        result.shareUrl = json.share_url || json.url || json.output_url;
      }
      const imgs = collectImages(json);
      if (imgs.length) result.images.push(...imgs);
    } else {
      result.packets.push({ raw: packetText });
    }
  }

  result.reply = visible.join('').replace(/[\x1c\x1d\x1e]/g, '').trim();

  if (!result.reply && result.status) result.reply = String(result.status);

  return result;
}

function collectImages(obj) {
  const out = [];
  if (!obj || typeof obj !== 'object') return out;

  if (Array.isArray(obj.images)) {
    for (const item of obj.images) {
      const url = typeof item === 'string' ? item : (item && (item.url || item.output_url || item.share_url));
      if (url) out.push(url);
    }
  }
  if (obj.type === 'generated_image' && (obj.url || obj.output_url || obj.share_url)) {
    out.push(obj.url || obj.output_url || obj.share_url);
  }
  if (obj.image_url) out.push(obj.image_url);

  return out;
}

async function pollTask(taskId, opts = {}) {
  const apiKey = opts.apiKey || process.env.DEEPAI_API_KEY || makeTryItKey();
  const end = Date.now() + 180000;

  while (Date.now() < end) {
    const form = new FormData();
    form.set('task_id', taskId);

    const res = await fetch(`${API}/check_chat_task_status`, {
      method: 'POST',
      headers: { 'api-key': apiKey, 'user-agent': UA, origin: SITE, referer: `${SITE}/chat`, accept: '*/*' },
      body: form,
      signal: AbortSignal.timeout(30000),
    });

    const raw = await res.text();
    const parsed = parseStream(raw);
    if (parsed.reply || parsed.status === 'done' || parsed.taskId === null) {
      if (parsed.reply) return parsed;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }

  throw new Error('Waktu habis menunggu tugas DeepAI');
}

function readHistory(file) {
  if (!file || !fs.existsSync(file)) return [];
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
}

function writeHistory(file, history) {
  if (!file) return;
  fs.writeFileSync(file, JSON.stringify(history, null, 2));
}

module.exports = { chat, parseStream, makeTryItKey, pollTask, toMessages };

if (require.main === module) {
  const args = process.argv.slice(2);
  const isInteractive = args.includes('--interactive') || args.includes('-i');
  const model = flag(args, 'model') || 'standard';
  const style = flag(args, 'style') || 'chat';
  const web = args.includes('--web');
  const historyFile = flag(args, 'history');
  const key = flag(args, 'key') || process.env.DEEPAI_API_KEY;
  const message = args.filter((a) => !a.startsWith('--')).join(' ').trim();

  const opts = { model, style, web, apiKey: key || undefined };

  if (isInteractive) {
    const history = readHistory(historyFile);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: 'you> ' });

    console.error('DeepAI chat. Ketik "exit" untuk keluar.');
    rl.prompt();

    rl.on('line', async (line) => {
      const text = line.trim();
      if (!text) { rl.prompt(); return; }
      if (text === 'exit' || text === 'quit') { rl.close(); return; }

      try {
        const result = await chat(text, { ...opts, history });
        console.log(`ai> ${result.reply}`);
        if (result.thinking) console.error(`[thinking] ${result.thinking}`);
        if (result.images.length) console.error(`[images] ${result.images.join(' ')}`);
        history.push({ role: 'user', content: text });
        history.push({ role: 'assistant', content: result.reply });
        writeHistory(historyFile, history);
      } catch (err) {
        console.error(`error> ${err.message}`);
      }
      rl.prompt();
    });

    rl.on('close', () => process.exit(0));
    return;
  }

  if (!message) {
    console.log(JSON.stringify({
      status: false,
      creator: 'Hady',
      message: 'Cara pakai: node deepai.js "pertanyaan" [--model=standard] [--style=chat] [--web] [--history=chat.json]',
    }, null, 2));
    process.exit(1);
  }

  const history = readHistory(historyFile);

  chat(message, { ...opts, history })
    .then((result) => {
      if (result.taskId && !result.reply) {
        return pollTask(result.taskId, { apiKey: opts.apiKey }).then((done) => ({ ...result, ...done }));
      }
      return result;
    })
    .then((result) => {
      const nextHistory = [...history, { role: 'user', content: message }, { role: 'assistant', content: result.reply }];
      writeHistory(historyFile, nextHistory);

      console.log(JSON.stringify({
        status: true,
        creator: 'Hady',
        result: {
          model,
          style,
          reply: result.reply,
          thinking: result.thinking || null,
          images: result.images,
          shareUrl: result.shareUrl,
          taskId: result.taskId,
          status: result.status,
        },
      }, null, 2));
    })
    .catch((err) => {
      console.log(JSON.stringify({ status: false, creator: 'Hady', message: err.message }, null, 2));
      process.exit(1);
    });
}