/**
 * YouTube APK InnerTube 3-in-1 (Search, Download + CDN, Channel Stalker)
 * Extracted from com.google.android.youtube v21.49.127
 * Author: VamxAPI
 * Download: curl -sL "https://code.vamxapi.my.id/snippet/raw/yt-apk" -o yt-apk.js
 * Usage:
 *   node yt-apk.js search "lofi hip hop"
 *   node yt-apk.js down "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
 *   node yt-apk.js stalk "@MrBeast"
 */

const INNERTUBE_API_KEY = "AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w";
const ANDROID_UA = "com.google.android.youtube/21.49.127 (Linux; U; Android 15; en_US) gzip";
const VR_UA = "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";
const WEB_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const ANDROID_CLIENT = {
  clientName: "ANDROID",
  clientVersion: "21.49.127",
  androidSdkVersion: 35,
  osName: "Android",
  osVersion: "15",
  hl: "id",
  gl: "ID",
};

const VR_CLIENT = {
  clientName: "ANDROID_VR",
  clientVersion: "1.60.19",
  androidSdkVersion: 32,
  deviceMake: "Oculus",
  deviceModel: "Quest 3",
  osName: "Android",
  osVersion: "12L",
  hl: "en",
  gl: "US",
};

async function innerTubePost(endpoint, body, userAgent = ANDROID_UA, extraHeaders = {}) {
  const res = await fetch(
    `https://youtubei.googleapis.com/youtubei/v1/${endpoint}?key=${INNERTUBE_API_KEY}&prettyPrint=false`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": userAgent,
        ...extraHeaders,
      },
      body: JSON.stringify(body),
    }
  );
  if (!res.ok) throw new Error(`InnerTube ${endpoint} HTTP ${res.status}`);
  return res.json();
}

function pickText(obj) {
  if (!obj) return null;
  if (typeof obj.simpleText === "string") return obj.simpleText;
  if (Array.isArray(obj.runs)) return obj.runs.map((r) => r.text || "").join("");
  return null;
}

function extractVideoId(input) {
  if (!input) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(input.trim())) return input.trim();
  const m = input.match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : null;
}

function normalizeChannelUrl(input) {
  const s = input.trim();
  if (/^UC[a-zA-Z0-9_-]{22}$/.test(s)) return { browseId: s };
  if (s.startsWith("http://") || s.startsWith("https://")) return { url: s };
  if (s.startsWith("@")) return { url: `https://www.youtube.com/${s}` };
  return { url: `https://www.youtube.com/@${s}` };
}

async function uploadVideoToCdn(videoUrl, userAgent, videoId = "video") {
  const vidRes = await fetch(videoUrl, { headers: { "User-Agent": userAgent } });
  if (!vidRes.ok) throw new Error(`Download video HTTP ${vidRes.status}`);
  const buffer = Buffer.from(await vidRes.arrayBuffer());
  const filename = `${videoId}.mp4`;

  // 1. Primary: Qu.ax
  try {
    const form = new FormData();
    form.append("files[]", new Blob([buffer], { type: "video/mp4" }), filename);
    const upRes = await fetch("https://qu.ax/upload.php", {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(30000),
    });
    const upJson = await upRes.json();
    const qUrl = upJson?.files?.[0]?.url;
    if (upJson?.success && qUrl) {
      return { url: qUrl, size: buffer.length, provider: "qu.ax" };
    }
  } catch (_) {}

  // 2. Fallback: Tmpfiles.org
  try {
    const form = new FormData();
    form.append("file", new Blob([buffer], { type: "video/mp4" }), filename);
    const upRes = await fetch("https://tmpfiles.org/api/v1/upload", {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(30000),
    });
    const upJson = await upRes.json();
    const tUrl = upJson?.data?.url;
    if (upJson?.status === "success" && tUrl) {
      return {
        url: tUrl.replace("https://tmpfiles.org/", "https://tmpfiles.org/dl/"),
        size: buffer.length,
        provider: "tmpfiles.org",
      };
    }
  } catch (_) {}

  throw new Error("Gagal upload video ke CDN eksternal");
}

async function ytApkSearch(query, limit = 10) {
  if (!query || !query.trim()) {
    return { status: false, creator: "VamxAPI", message: "Query pencarian wajib diisi" };
  }

  const data = await innerTubePost(
    "search",
    { context: { client: ANDROID_CLIENT }, query: query.trim() },
    ANDROID_UA,
    { "X-Goog-Api-Format-Version": "2" }
  );

  const sections = data?.contents?.sectionListRenderer?.contents || [];
  const results = [];

  for (const sec of sections) {
    const items = sec?.itemSectionRenderer?.contents || [];
    for (const item of items) {
      const v = item.compactVideoRenderer || item.videoWithContextRenderer || item.videoRenderer;
      if (!v || !v.videoId) continue;

      const bylineRun = v.longBylineText?.runs?.[0] || v.shortBylineText?.runs?.[0];
      results.push({
        videoId: v.videoId,
        title: pickText(v.title),
        author: pickText(v.longBylineText) || pickText(v.shortBylineText),
        channelId: bylineRun?.navigationEndpoint?.browseEndpoint?.browseId || null,
        duration: pickText(v.lengthText),
        views: pickText(v.viewCountText),
        publishedTime: pickText(v.publishedTimeText),
        thumbnail: v.thumbnail?.thumbnails?.slice(-1)[0]?.url || null,
        url: `https://www.youtube.com/watch?v=${v.videoId}`,
      });

      if (results.length >= limit) break;
    }
    if (results.length >= limit) break;
  }

  return {
    status: true,
    creator: "VamxAPI",
    mode: "search",
    query: query.trim(),
    total: results.length,
    result: results,
  };
}

async function ytApkDownload(urlOrId) {
  const videoId = extractVideoId(urlOrId);
  if (!videoId) {
    return { status: false, creator: "VamxAPI", message: "Invalid YouTube URL or Video ID" };
  }

  const fetchPlayer = (useVr) =>
    innerTubePost(
      "player",
      {
        context: { client: useVr ? VR_CLIENT : { ...ANDROID_CLIENT, hl: "en", gl: "US" } },
        videoId,
        contentCheckOk: true,
        racyOk: true,
      },
      useVr ? VR_UA : ANDROID_UA,
      { "X-Goog-Api-Format-Version": "2" }
    );

  let usedVr = true;
  let data = await fetchPlayer(true);
  if (data.playabilityStatus?.status !== "OK") {
    usedVr = false;
    data = await fetchPlayer(false);
  }

  if (data.playabilityStatus?.status !== "OK") {
    return {
      status: false,
      creator: "VamxAPI",
      message: data.playabilityStatus?.reason || "Video unavailable",
    };
  }

  const vd = data.videoDetails || {};
  const sd = data.streamingData || {};

  const muxed = (sd.formats || [])
    .filter((f) => f.url)
    .map((f) => ({
      itag: f.itag,
      quality: f.qualityLabel || f.quality,
      mimeType: f.mimeType,
      sizeBytes: f.contentLength ? Number(f.contentLength) : null,
      url: f.url,
    }));

  const adaptive = (sd.adaptiveFormats || []).filter((f) => f.url);
  const videoOnly = adaptive
    .filter((f) => f.mimeType?.startsWith("video/"))
    .map((f) => ({
      itag: f.itag,
      quality: f.qualityLabel || f.quality,
      fps: f.fps || null,
      mimeType: f.mimeType,
      sizeBytes: f.contentLength ? Number(f.contentLength) : null,
      url: f.url,
    }));

  const audioOnly = adaptive
    .filter((f) => f.mimeType?.startsWith("audio/"))
    .map((f) => ({
      itag: f.itag,
      quality: f.audioQuality || null,
      bitrate: f.bitrate || null,
      mimeType: f.mimeType,
      sizeBytes: f.contentLength ? Number(f.contentLength) : null,
      url: f.url,
    }));

  let cdn = null;
  if (muxed.length > 0 && muxed[0].url) {
    try {
      cdn = await uploadVideoToCdn(muxed[0].url, usedVr ? VR_UA : ANDROID_UA, vd.videoId || videoId);
    } catch (e) {
      cdn = { error: e.message };
    }
  }

  return {
    status: true,
    creator: "VamxAPI",
    mode: "down",
    result: {
      videoId: vd.videoId,
      title: vd.title,
      author: vd.author,
      channelId: vd.channelId,
      durationSeconds: Number(vd.lengthSeconds || 0),
      viewCount: Number(vd.viewCount || 0),
      thumbnail: vd.thumbnail?.thumbnails?.slice(-1)[0]?.url || null,
      cdnUrl: cdn?.url || null,
      cdnSize: cdn?.size || null,
      cdnProvider: cdn?.provider || null,
      muxed,
      videoOnly,
      audioOnly,
    },
  };
}

async function ytApkStalker(input) {
  if (!input) {
    return { status: false, creator: "VamxAPI", message: "Channel handle, ID, or URL is required" };
  }

  const target = normalizeChannelUrl(input);
  let browseId = target.browseId;
  if (!browseId) {
    const resolved = await innerTubePost(
      "navigation/resolve_url",
      { context: { client: { ...ANDROID_CLIENT, hl: "en", gl: "US" } }, url: target.url },
      ANDROID_UA,
      { "X-Youtube-Client-Name": "3", "X-Youtube-Client-Version": "21.49.127" }
    );
    browseId = resolved.endpoint?.browseEndpoint?.browseId || null;
  }
  if (!browseId) {
    return { status: false, creator: "VamxAPI", message: "Channel not found" };
  }

  const data = await innerTubePost(
    "browse",
    {
      context: { client: { clientName: "WEB", clientVersion: "2.20261201.00.00", hl: "en", gl: "US" } },
      browseId,
    },
    WEB_UA
  );

  const meta = data.metadata?.channelMetadataRenderer || {};
  const ph = data.header?.pageHeaderRenderer?.content?.pageHeaderViewModel || {};
  const rows = ph.metadata?.contentMetadataViewModel?.metadataRows || [];

  let handle = null;
  let subscriberCount = null;
  let videoCount = null;
  for (const row of rows) {
    for (const part of row.metadataParts || []) {
      const txt = part.text?.content || "";
      if (txt.startsWith("@")) handle = txt;
      else if (/subscriber/i.test(txt)) subscriberCount = txt;
      else if (/video/i.test(txt)) videoCount = txt;
    }
  }

  return {
    status: true,
    creator: "VamxAPI",
    mode: "stalk",
    result: {
      channelId: meta.externalId || browseId,
      title: meta.title || ph.title?.dynamicTextViewModel?.text?.content || null,
      handle,
      url: meta.channelUrl || null,
      vanityUrl: meta.vanityChannelUrl || null,
      subscriberCount,
      videoCount,
      description: meta.description || null,
      isFamilySafe: meta.isFamilySafe ?? null,
      avatar: meta.avatar?.thumbnails?.slice(-1)[0]?.url || null,
      banner: ph.banner?.imageBannerViewModel?.image?.sources?.slice(-1)[0]?.url || null,
      keywords: meta.keywords || null,
    },
  };
}

if (require.main === module) {
  const mode = (process.argv[2] || "search").toLowerCase();
  const arg = process.argv[3];

  const runner = async () => {
    if (mode === "search") return ytApkSearch(arg || "lofi hip hop", Number(process.argv[4]) || 10);
    if (mode === "down" || mode === "dl" || mode === "download") {
      return ytApkDownload(arg || "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    }
    if (mode === "stalk" || mode === "stalker") return ytApkStalker(arg || "@MrBeast");
    return {
      status: false,
      creator: "VamxAPI",
      message: "Mode tidak dikenal. Gunakan: search | down | stalk",
    };
  };

  runner()
    .then((res) => console.log(JSON.stringify(res, null, 2)))
    .catch((err) => {
      console.error(JSON.stringify({ status: false, creator: "VamxAPI", error: err.message }, null, 2));
      process.exit(1);
    });
}

module.exports = { ytApkSearch, ytApkDownload, ytApkStalker };
