import { isYouTubeUrl, prepareYouTubeDownload, noTubeDownloadUrl } from "./_youtube.js";
const FLOADER_API = "https://floader.net/php/api/api.php";
const MAX_FILE_BYTES = 95 * 1024 * 1024;
const MAX_REQUEST_BYTES = 8192;

function jsonResponse(status, code, error) {
  return new Response(JSON.stringify({ ok: false, code, error }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function isFacebookUrl(value) {
  if (typeof value !== "string" || value.length < 10 || value.length > 4096) return false;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const known = host === "facebook.com" || host.endsWith(".facebook.com") || host === "fb.watch";
    return url.protocol === "https:" && known && (!url.port || url.port === "443") && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isCdnUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && (host === "fbcdn.net" || host.endsWith(".fbcdn.net")) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function decodeHtml(value) {
  return value
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&#(\d+);/g, (m, n) => {
      const point = Number(n);
      return point <= 0x10ffff ? String.fromCodePoint(point) : m;
    }).replace(/&#x([\da-f]+);/gi, (m, n) => {
      const point = Number.parseInt(n, 16);
      return point <= 0x10ffff ? String.fromCodePoint(point) : m;
    });
}

function findCdnInJson(value) {
  const text = value.trim();
  if (!text.startsWith("{") && !text.startsWith("[")) return null;
  let data;
  try { data = JSON.parse(text); } catch { return null; }
  const visit = (node, key = "") => {
    if (typeof node === "string") return /hd|high|download|video|url/i.test(key) && isCdnUrl(node) ? node : null;
    if (Array.isArray(node)) for (const item of node) { const result = visit(item, key); if (result) return result; }
    if (node && typeof node === "object") for (const [childKey, child] of Object.entries(node)) { const result = visit(child, childKey); if (result) return result; }
    return null;
  };
  return visit(data);
}

function extractDownloadUrl(value) {
  const jsonUrl = findCdnInJson(value);
  if (jsonUrl) return jsonUrl;
  const anchors = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let match;
  while ((match = anchors.exec(value)) !== null) {
    const hrefMatch = match[1].match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!hrefMatch) continue;
    const label = decodeHtml(match[2].replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
    if (!/\bHD\b/i.test(label)) continue;
    const href = decodeHtml(hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? "")
      .replace(/\\u00253[dD]/g, "%3D").replace(/\\u0026/gi, "&").replace(/\\u003d/gi, "=");
    if (!isCdnUrl(href)) throw new Error("رابط التنزيل الذي أعادته الخدمة غير موثوق.");
    return href;
  }
  throw new Error("لم تُرجع الخدمة رابط HD لهذا الفيديو.");
}

function safeId(value) {
  try {
    const parts = new URL(value).pathname.split("/").filter(Boolean);
    return ((parts.at(-1) || "facebook-video").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80)) || "facebook-video";
  } catch { return "facebook-video"; }
}

function guardMp4(body) {
  let total = 0;
  let prefix = new Uint8Array(0);
  let checked = false;
  return body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      total += bytes.byteLength;
      if (total > MAX_FILE_BYTES) throw new Error("الملف يتجاوز حد الحجم البالغ 95 ميجابايت.");
      if (!checked && prefix.byteLength < 8) {
        const addition = bytes.subarray(0, 8 - prefix.byteLength);
        const combined = new Uint8Array(prefix.byteLength + addition.byteLength);
        combined.set(prefix); combined.set(addition, prefix.byteLength); prefix = combined;
        if (prefix.byteLength >= 8) {
          if (new TextDecoder().decode(prefix.subarray(4, 8)) !== "ftyp") throw new Error("الاستجابة لا تبدو ملف MP4.");
          checked = true;
        }
      }
      controller.enqueue(bytes);
    },
    flush() {
      if (!checked || total < 1024) throw new Error("ملف الفيديو المستلم غير مكتمل أو غير صالح.");
    }
  }));
}

async function resolveVideoUrl(sourceUrl, env, request) {
  const endpoint = typeof env.FLOADER_API === "string" && env.FLOADER_API.trim() ? env.FLOADER_API.trim() : FLOADER_API;
  const lookupUrl = new URL(endpoint);
  lookupUrl.searchParams.set("url", sourceUrl);
  const lookup = await fetch(lookupUrl, { headers: { Accept: "text/html,application/xhtml+xml,application/json", "User-Agent": "Mozilla/5.0 (compatible; facebook-video-pages/1.0)" }, redirect: "follow", signal: request.signal });
  if (!lookup.ok) throw new Error("تعذر الاتصال بخدمة استخراج الفيديو. حاول مرة أخرى لاحقًا.");
  const body = await lookup.text();
  try {
    return extractDownloadUrl(body);
  } catch (error) {
    // تشخيص مؤقت: يعرض بداية رد الخدمة لمعرفة سبب الفشل
    const snippet = body.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
    throw new Error(`${error.message} [رد الخدمة ${lookup.status}: ${snippet || "فارغ"}]`);
  }
}

async function resolveYouTubeUrl(sourceUrl, request) {
  const prepared = await prepareYouTubeDownload(sourceUrl, request.signal);
  return noTubeDownloadUrl(prepared.token, "ar");
}

async function resolve(request, env) {
  const sourceUrl = new URL(request.url).searchParams.get("url")?.trim() || "";
  if (!isFacebookUrl(sourceUrl) && !isYouTubeUrl(sourceUrl)) return jsonResponse(400, "unsupported_url", "الرابط غير مدعوم. استخدم رابط HTTPS من Facebook أو YouTube.");
  try {
    const directUrl = isYouTubeUrl(sourceUrl)
      ? await resolveYouTubeUrl(sourceUrl, request)
      : await resolveVideoUrl(sourceUrl, env, request);
    return Response.json({ ok: true, url: directUrl, external: isYouTubeUrl(sourceUrl) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonResponse(502, "resolver_failed", error instanceof Error ? error.message : "تعذر استخراج رابط الفيديو.");
  }
}

async function download(request, env) {
  let raw;
  try { raw = await request.text(); } catch { return jsonResponse(400, "invalid_body", "تعذر قراءة بيانات الطلب."); }
  if (new TextEncoder().encode(raw).byteLength > MAX_REQUEST_BYTES) return jsonResponse(413, "request_too_large", "بيانات الرابط أكبر من الحد المسموح.");
  let payload;
  try { payload = JSON.parse(raw); } catch { return jsonResponse(400, "invalid_json", "صيغة الطلب غير صالحة."); }
  const url = typeof payload?.url === "string" ? payload.url.trim() : "";
  if (!isFacebookUrl(url) && !isYouTubeUrl(url)) return jsonResponse(400, "unsupported_url", "الرابط غير مدعوم. استخدم رابط HTTPS من Facebook أو YouTube.");
  if (isYouTubeUrl(url)) {
    try {
      const finalUrl = await resolveYouTubeUrl(url, request);
      return new Response(null, { status: 302, headers: { Location: finalUrl, "Cache-Control": "no-store" } });
    } catch (error) {
      return jsonResponse(502, "youtube_resolver_failed", error instanceof Error ? error.message : "تعذر تجهيز فيديو YouTube.");
    }
  }
  try {
    const directUrl = await resolveVideoUrl(url, env, request);
    const media = await fetch(directUrl, { headers: { Accept: "video/mp4,application/octet-stream;q=0.9,*/*;q=0.5" }, redirect: "follow", signal: request.signal });
    if (!media.ok || !media.body || !isCdnUrl(media.url || directUrl)) return jsonResponse(502, "video_unavailable", "تعذر استلام ملف الفيديو من المصدر.");
    const type = (media.headers.get("content-type") || "").toLowerCase();
    if (type && !type.includes("video") && !type.includes("octet-stream")) return jsonResponse(502, "unexpected_content_type", "المصدر لم يُرجع ملف فيديو صالحًا.");
    const length = media.headers.get("content-length");
    const size = length && /^\d+$/.test(length) ? Number(length) : null;
    if (size !== null && (size > MAX_FILE_BYTES || size < 1024)) return jsonResponse(size > MAX_FILE_BYTES ? 413 : 502, "invalid_video", "حجم الفيديو أو الملف المستلم غير صالح.");
    const headers = new Headers({ "Content-Type": "video/mp4", "Content-Disposition": `attachment; filename="${safeId(url)}.mp4"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
    if (size !== null) headers.set("Content-Length", String(size));
    return new Response(guardMp4(media.body), { status: 200, headers });
  } catch (error) {
    if (error?.name === "AbortError") return jsonResponse(499, "cancelled", "تم إيقاف طلب التنزيل.");
    return jsonResponse(502, "download_failed", error instanceof Error ? error.message : "تعذر تنزيل الفيديو.");
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/resolve") {
      if (request.method !== "GET") return jsonResponse(405, "method_not_allowed", "استخدم GET لهذا المسار.");
      return resolve(request, env);
    }
    if (url.pathname === "/api/download") {
      if (request.method === "GET") {
        const sourceUrl = url.searchParams.get("url")?.trim() || "";
        if (!isFacebookUrl(sourceUrl) && !isYouTubeUrl(sourceUrl)) return jsonResponse(400, "unsupported_url", "الرابط غير مدعوم. استخدم رابط HTTPS من Facebook أو YouTube.");
        try {
          const directUrl = isYouTubeUrl(sourceUrl)
            ? await resolveYouTubeUrl(sourceUrl, request)
            : await resolveVideoUrl(sourceUrl, env, request);
          return new Response(null, { status: 302, headers: { Location: directUrl, "Cache-Control": "no-store" } });
        } catch (error) {
          return jsonResponse(502, "resolver_failed", error instanceof Error ? error.message : "تعذر استخراج رابط الفيديو.");
        }
      }
      if (request.method !== "POST") return jsonResponse(405, "method_not_allowed", "استخدم POST لهذا المسار.");
      return download(request, env);
    }
    return env.ASSETS.fetch(request);
  }
};
