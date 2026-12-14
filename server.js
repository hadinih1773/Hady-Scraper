/*
 * server.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : http://localhost:3000
 */

const express = require('express');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = 3000;

// Parse JSON bodies
app.use(express.json());

// Serve static files from the scrape directory
app.use(express.static(__dirname));

app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
    <html lang="id">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>AIO Downloader</title>
      <style>
        body { font-family: Arial, sans-serif; max-width: 800px; margin: 0 auto; padding: 20px; }
        .url-input { width: 100%; padding: 10px; font-size: 16px; }
        .btn { padding: 10px 20px; font-size: 16px; cursor: pointer; }
        .result { margin-top: 20px; padding: 10px; border: 1px solid #ddd; display: none; }
      </style>
    </head>
    <body>
      <h1>AIO Downloader</h1>
      <input type="text" class="url-input" id="url" placeholder="Masukkan URL video...">
      <button class="btn" onclick="processUrl()">Proses</button>
      <div id="result" class="result"></div>

      <script>
        async function processUrl() {
          const url = document.getElementById('url').value;
          const resultDiv = document.getElementById('result');
          resultDiv.style.display = 'block';
          resultDiv.innerHTML = 'Sedang memproses...';

          try {
            const response = await fetch('/api/process', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url })
            });
            const data = await response.json();
            resultDiv.innerHTML = '<pre>' + JSON.stringify(data, null, 2) + '</pre>';
          } catch (error) {
            resultDiv.innerHTML = '<p style="color: red;">Error: ' + error.message + '</p>';
          }
        }
      </script>
    </body>
    </html>`
);
});

app.post('/api/process', (req, res) => {
  const { url } = req.body;
  if (!url) {
    return res.status(400).json({ error: 'URL wajib diisi' });
  }
  
  // Coba proses dengan ytdl atau tikwm
  // Untuk sekarang, kembalikan info dasar
  res.json({ 
    status: 'success', 
    message: 'URL diterima', 
    url: url,
    note: 'Fungsi penuh tersedia di aka-web interface'
  });
});

app.listen(PORT, () => {
  console.log(`Server berjalan di http://localhost:${PORT}`);
});