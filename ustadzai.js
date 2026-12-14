#!/usr/bin/env node
/*
 * ustadzai.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://ustadzai.app
 */
/**
 * Tanya Ustadz AI dari terminal. Node.js 18+, tanpa dependency.
 * Penggunaan: node ustadzai.js "pertanyaan"
 * Output: JSON { status, creator, result }.
 */

'use strict';

const BASE = process.env.USTADZAI_BASE || 'https://ustadzai.app';
const CREATOR = 'Hady';
const ENDPOINT = `${BASE}/api/knowledge/ask/stream`;

function out(status, result) {
  console.log(JSON.stringify({ status, creator: CREATOR, result }, null, 2));
}

/**
 * Kirim pertanyaan ke endpoint streaming dan kumpulkan semua event.
 * @param {string} question
 * @returns {Promise<object>} isi event `done`
 */
async function ask(question) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Origin: BASE,
      Referer: `${BASE}/chat`,
      'User-Agent': 'ustadzai.js/1.0 (+node)',
    },
    body: JSON.stringify({ question, language: 'id', conversation_id: null }),
    signal: AbortSignal.timeout(180000),
  });

  const isSse = (res.headers.get('content-type') || '').includes('text/event-stream');
  if (!res.ok || !res.body || !isSse) {
    let message = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data && data.message) message = data.message;
    } catch {
      /* balasan bukan JSON */
    }
    throw new Error(message);
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let done = null;
  let streamError = null;

  const handle = (block) => {
    const ev = /^event: *(.+)$/m.exec(block);
    const data = /^data: *(.*)$/m.exec(block);
    if (!ev || !data) return;
    let payload;
    try {
      payload = JSON.parse(data[1]);
    } catch {
      return;
    }
    const event = ev[1].trim();
    if (event === 'done') done = payload;
    else if (event === 'error') streamError = (payload && payload.message) || 'Gagal memproses jawaban.';
  };

  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let idx;
    while ((idx = buffer.indexOf('\n\n')) >= 0) {
      handle(buffer.slice(0, idx));
      buffer = buffer.slice(idx + 2);
      if (streamError || done) break;
    }
    if (streamError || done) break;
  }
  if (!streamError && !done && buffer.trim()) handle(buffer);

  if (streamError) throw new Error(streamError);
  if (!done) throw new Error('Koneksi terputus sebelum jawaban selesai.');
  return done;
}

async function main() {
  const question = process.argv.slice(2).join(' ').trim();
  if (!question) {
    out(false, { message: 'Pertanyaan kosong. Penggunaan: node ustadzai.js "pertanyaan"' });
    process.exitCode = 1;
    return;
  }

  try {
    const done = await ask(question);
    const d = (done && done.data) || {};
    out(true, {
      id: d.id,
      conversation_id: d.conversation_id,
      question: d.question,
      language: d.language,
      status: d.status,
      answer_source: d.answer_source,
      retrieved_chunks: d.retrieved_chunks,
      created_at: d.created_at,
      answer: d.answer || '',
      sources: d.sources || [],
    });
  } catch (err) {
    out(false, { message: (err && err.message) || String(err) });
    process.exitCode = 1;
  }
}

main();
