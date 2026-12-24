const NOTUBE_SERVERS = Array.from({ length: 39 }, (_, index) => index + 40);

export function isYouTubeUrl(value) {
  if (typeof value !== "string" || value.length < 10 || value.length > 4096) return false;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" &&
      ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"].includes(host) &&
      !url.username && !url.password && (!url.port || url.port === "443");
  } catch { return false; }
}

async function postForm(server, path, fields, signal, allowEmpty = false) {
  const body = new URLSearchParams(fields);
  const response = await fetch(`https://s${server}.notube.net/${path}`, {
    method: "POST",
    headers: {
      Accept: "application/json, text/plain, */*",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      Origin: "https://notube.net",
      Referer: "https://notube.net/en/youtube-app-484"
    },
    body,
    signal
  });
  if (!response.ok) throw new Error(`noTube ${path}: HTTP ${response.status}`);
  const text = await response.text();
  if (!text.trim() && !allowEmpty) throw new Error(`noTube ${path}: empty response`);
  return text;
}

export async function prepareYouTubeDownload(sourceUrl, signal) {
  let lastError;
  // خطة Cloudflare المجانية تسمح بـ 50 طلبًا خارجيًا فقط، لذلك نجرب 8 خوادم كحد أقصى
  const servers = [...NOTUBE_SERVERS].sort(() => Math.random() - 0.5).slice(0, 8);
  for (const server of servers) {
    try {
      const weightText = await postForm(server, "recover_weight.php", {
        url: sourceUrl, format: "mp4", lang: "ar", subscribed: "false"
      }, signal);
      const weight = JSON.parse(weightText);
      if (!weight.token || !weight.name_mp4) throw new Error("noTube returned no token");

      const fileText = await postForm(server, "recover_file.php", {
        url: sourceUrl, format: "mp4", name_mp4: weight.name_mp4, lang: "ar",
        token: weight.token, subscribed: "false", playlist: "false", adblock: "false"
      }, signal);
      const file = JSON.parse(fileText);
      if (file.retour !== "OK" || !file.token) throw new Error(file.retour || "recover_file failed");

      // noTube requires conversion for the YouTube HLS/video source before final download.
      await postForm(server, "conversion.php", { token: file.token }, signal, true);
      return { server, token: file.token, title: weight.titre_mp4 || "YouTube video" };
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      lastError = error;
    }
  }
  throw lastError || new Error("All noTube servers failed");
}

export function noTubeDownloadUrl(token, lang = "ar") {
  return `https://notube.net/${lang}/download?token=${encodeURIComponent(token)}`;
}

// يقرأ رابط الملف المباشر من زر التنزيل في صفحة noTube، ويرجع null إذا لم يجده
export async function noTubeDirectUrl(token, signal) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const response = await fetch(noTubeDownloadUrl(token), { headers: { Accept: "text/html" }, signal });
      if (response.ok) {
        const tag = (await response.text()).match(/<a\b[^>]*\bid="downloadButton"[^>]*>/i)?.[0];
        const href = tag?.match(/\bhref="([^"]+)"/i)?.[1]?.replace(/&amp;/g, "&");
        if (href) {
          const url = new URL(href);
          if (url.protocol === "https:" && url.hostname.endsWith(".notube.net") && url.pathname === "/download.php" && url.searchParams.get("key")) return url.href;
        }
      }
    } catch (error) {
      if (error?.name === "AbortError") throw error;
    }
    if (attempt < 4) await new Promise((done) => setTimeout(done, 2000));
  }
  return null;
}
