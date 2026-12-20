import {
  FLOADER_API,
  MAX_FILE_BYTES,
  extractHdDownloadUrl,
  isFacebookCdnResponseUrl,
  isSupportedFacebookUrl,
  safeVideoId
} from "../_lib/facebook.js";

const MAX_REQUEST_BYTES = 8192;

function jsonResponse(status, code, error) {
  return Response.json({ ok: false, code, error }, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function guardedMp4Stream(body) {
  let total = 0;
  let prefix = new Uint8Array(0);
  let formatChecked = false;

  return body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      total += bytes.byteLength;
      if (total > MAX_FILE_BYTES) throw new Error("الملف يتجاوز حد الحجم البالغ 95 ميجابايت.");

      if (!formatChecked && prefix.byteLength < 8) {
        const needed = 8 - prefix.byteLength;
        const addition = bytes.subarray(0, needed);
        const combined = new Uint8Array(prefix.byteLength + addition.byteLength);
        combined.set(prefix);
        combined.set(addition, prefix.byteLength);
        prefix = combined;
        if (prefix.byteLength >= 8) {
          const brand = new TextDecoder().decode(prefix.subarray(4, 8));
          if (brand !== "ftyp") throw new Error("الاستجابة لا تبدو ملف MP4.");
          formatChecked = true;
        }
      }
      controller.enqueue(bytes);
    },
    flush() {
      if (!formatChecked) throw new Error("ملف الفيديو المستلم غير مكتمل.");
      if (total < 1024) throw new Error("ملف الفيديو المستلم قصير جدًا أو غير صالح.");
    }
  }));
}

export async function onRequestPost({ request, env }) {
  let rawBody;
  try {
    rawBody = await request.text();
  } catch {
    return jsonResponse(400, "invalid_body", "تعذر قراءة بيانات الطلب.");
  }
  if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
    return jsonResponse(413, "request_too_large", "بيانات الرابط أكبر من الحد المسموح.");
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return jsonResponse(400, "invalid_json", "صيغة الطلب غير صالحة.");
  }
  const facebookUrl = typeof payload?.url === "string" ? payload.url.trim() : "";
  if (!isSupportedFacebookUrl(facebookUrl)) {
    return jsonResponse(400, "unsupported_url", "الرابط غير مدعوم. استخدم رابط HTTPS من Facebook أو fb.watch.");
  }

  try {
    const resolverEndpoint = typeof env?.FLOADER_API === "string" && env.FLOADER_API.trim()
      ? env.FLOADER_API.trim()
      : FLOADER_API;
    const lookupUrl = new URL(resolverEndpoint);
    lookupUrl.searchParams.set("url", facebookUrl);
    const lookup = await fetch(lookupUrl, {
      method: "GET",
      headers: {
        "Accept": "text/html,application/xhtml+xml",
        "User-Agent": "Mozilla/5.0 (compatible; facebook-video-pages/1.0)"
      },
      redirect: "follow",
      signal: request.signal
    });
    if (!lookup.ok) {
      return jsonResponse(502, "resolver_unavailable", "تعذر الاتصال بخدمة استخراج الفيديو. حاول مرة أخرى لاحقًا.");
    }

    const resolverBody = await lookup.text();
    const directUrl = extractHdDownloadUrl(resolverBody);
    const media = await fetch(directUrl, {
      method: "GET",
      headers: { "Accept": "video/mp4,application/octet-stream;q=0.9,*/*;q=0.5" },
      redirect: "follow",
      signal: request.signal
    });
    if (!media.ok || !media.body) {
      return jsonResponse(502, "video_unavailable", "تعذر استلام ملف الفيديو من المصدر.");
    }
    if (!isFacebookCdnResponseUrl(media.url || directUrl)) {
      return jsonResponse(502, "unexpected_media_host", "أعاد مصدر الفيديو عنوانًا غير متوقع، فأوقفنا التنزيل.");
    }

    const contentType = (media.headers.get("content-type") || "").toLowerCase();
    if (contentType && !contentType.includes("video") && !contentType.includes("octet-stream")) {
      return jsonResponse(502, "unexpected_content_type", "المصدر لم يُرجع ملف فيديو صالحًا.");
    }

    const lengthHeader = media.headers.get("content-length");
    const contentLength = lengthHeader && /^\d+$/.test(lengthHeader) ? Number(lengthHeader) : null;
    if (contentLength !== null && contentLength > MAX_FILE_BYTES) {
      return jsonResponse(413, "file_too_large", "حجم الفيديو يتجاوز الحد المسموح وهو 95 ميجابايت.");
    }
    if (contentLength !== null && contentLength < 1024) {
      return jsonResponse(502, "invalid_video", "الملف الذي أعاده المصدر غير صالح.");
    }

    const filename = `${safeVideoId(facebookUrl)}.mp4`;
    const headers = new Headers({
      "Content-Type": "video/mp4",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    });
    if (contentLength !== null) headers.set("Content-Length", String(contentLength));

    return new Response(guardedMp4Stream(media.body), { status: 200, headers });
  } catch (error) {
    if (error?.name === "AbortError") {
      return jsonResponse(499, "cancelled", "تم إيقاف طلب التنزيل.");
    }
    const message = error instanceof Error ? error.message : "تعذر تنزيل الفيديو.";
    return jsonResponse(502, "download_failed", message);
  }
}
