export const FLOADER_API = "https://floader.net/php/api/api.php";
export const MAX_FILE_BYTES = 95 * 1024 * 1024;

const ALLOWED_FACEBOOK_HOSTS = new Set(["facebook.com", "fb.watch"]);

export function isSupportedFacebookUrl(value) {
  if (typeof value !== "string" || value.length < 10 || value.length > 4096) return false;
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    const knownHost = ALLOWED_FACEBOOK_HOSTS.has(host) || host.endsWith(".facebook.com");
    const standardPort = !parsed.port || parsed.port === "443";
    return parsed.protocol === "https:" && knownHost && standardPort && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function decodeHtml(value) {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (match, code) => {
      const point = Number(code);
      return point <= 0x10ffff ? String.fromCodePoint(point) : match;
    })
    .replace(/&#x([\da-f]+);/gi, (match, code) => {
      const point = Number.parseInt(code, 16);
      return point <= 0x10ffff ? String.fromCodePoint(point) : match;
    });
}

function isFacebookCdnUrl(value) {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    const allowedHost = host === "fbcdn.net" || host.endsWith(".fbcdn.net");
    return parsed.protocol === "https:" && allowedHost && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export function extractHdDownloadUrl(html) {
  if (typeof html !== "string" || html.length > 1_500_000) {
    throw new Error("استجابة خدمة استخراج الفيديو غير صالحة.");
  }
  const jsonUrl = findHdUrlInJson(html);
  if (jsonUrl) return jsonUrl;
  const anchorPattern = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let match;
  while ((match = anchorPattern.exec(html)) !== null) {
    const attributes = match[1];
    const body = match[2];
    const hrefMatch = attributes.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!hrefMatch) continue;
    const label = decodeHtml(body.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
    if (!/\bHD\b/i.test(label)) continue;

    let href = decodeHtml(hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? "");
    href = href.replace(/\\u00253[dD]/g, "%3D").replace(/\\u0026/gi, "&").replace(/\\u003d/gi, "=");
    if (!isFacebookCdnUrl(href)) {
      throw new Error("رابط التنزيل الذي أعادته الخدمة غير موثوق.");
    }
    return href;
  }
  throw new Error("لم تُرجع الخدمة رابط HD لهذا الفيديو.");
}

function findHdUrlInJson(value) {
  const trimmed = value.trim();
  if (!(trimmed.startsWith("{") || trimmed.startsWith("["))) return null;
  let payload;
  try {
    payload = JSON.parse(trimmed);
  } catch {
    return null;
  }

  const visit = (node, key = "") => {
    if (typeof node === "string") {
      return /hd|high|download|video|url/i.test(key) && isFacebookCdnUrl(node) ? node : null;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        const result = visit(item, key);
        if (result) return result;
      }
      return null;
    }
    if (node && typeof node === "object") {
      for (const [childKey, child] of Object.entries(node)) {
        const result = visit(child, childKey);
        if (result) return result;
      }
    }
    return null;
  };

  return visit(payload);
}

export function safeVideoId(value, fallback = "facebook-video") {
  try {
    const segments = new URL(value).pathname.split("/").filter(Boolean);
    const candidate = (segments.at(-1) || fallback).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
    return candidate || fallback;
  } catch {
    return fallback;
  }
}

export function isFacebookCdnResponseUrl(value) {
  return isFacebookCdnUrl(value);
}
