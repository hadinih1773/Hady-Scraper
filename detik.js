/*
 * detik.js Scrape By Hady.
 * About Hady : https://hadinih-dev.vercel.app.
 * Base URL : https://www.detik.com
 */

/**
 * detik.js - Scraper for detik.com latest articles
 *
 * Mengambil berita terbaru dari detik.com homepage
 *
 * Cara penggunaan:
 *   node detik.js
 *
 * Akan menampilkan JSON dengan daftar berita terbarine dari detik.com beserta info yang bisa di-scrape.
 */

const axios = require('axios');
const cheerio = require('cheerio');

async function fetchLatestNews() {
  try {
    // Ambil halaman utama detik.com
    const response = await axios.get('https://www.detik.com/', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
      },
      timeout: 15000,
    });

    const html = response.data;
    const $ = cheerio.load(html);

    const articles = [];

    // Cari semua element berita di homepage - detik.com menggunakan kelas tertentu
    // Coba berbagai selector untuk menemukan Artikel terbaru
    $('.media__title, .title, .news__title, .list__title, .jeg-post__title, h3.title, h2.title, .jeg-block__inner, .jeg-grid__item').each((idx, el) => {
      const title = $(el).text().trim();
      if (title && title.length > 5 && title.length < 200) {
        // Cari link - anchor tag ada di dalam parent div
        let link = '';
        const anchor = $(el).parent().find('a').first();
        if (anchor.length && anchor.attr('href')) {
          link = anchor.attr('href');
        }
        
        // Jika link relativ, tambahkan domain
        if (link && !link.startsWith('http')) {
          link = 'https://www.detik.com' + link;
        }

        // Ambil featured image dari meta tag og:image di halaman induk
        // atau dari image di dalam article container
        let featuredImage = '';
        // Coba ambil dari meta tag og:image pertama di halaman
        const metaOgImage = $('meta[property="og:image"]').first();
        if (metaOgImage && metaOgImage.attr('content')) {
          featuredImage = metaOgImage.attr('content');
        } else {
          // Coba gambar di dalam container artikel
          const img = $(el).find('img').first();
          if (img.length && img.attr('src')) {
            featuredImage = img.attr('src');
            // Pastikan URL absolut
            if (featuredImage && !featuredImage.startsWith('http')) {
              featuredImage = 'https://www.detik.com' + featuredImage;
            }
          }
        }

        // Avoid duplicates
        const alreadyExists = articles.some(a => a.title === title && a.link === link);
        if (!alreadyExists) {
          articles.push({
            title: title,
            link: link || null,
            featured_image: featuredImage || null,
          });
        }
      }
    });

    // Ambil meta info tambahan dari meta tags
    const description = $('meta[name="description"]').attr('content') || null;
    const keywords = $('meta[name="keywords"]').attr('content') || null;

    console.log(JSON.stringify({
      success: true,
      source: 'detik.com',
      timestamp: new Date().toISOString(),
      description: description,
      keywords: keywords,
      total_articles: articles.length,
      articles: articles.slice(0, 20), // Maksimal 20 artikel terbaru
    }, null, 2));

  } catch (error) {
    console.error(JSON.stringify({
      success: false,
      error: error.message,
    }, null, 2));
    process.exit(1);
  }
}

fetchLatestNews();