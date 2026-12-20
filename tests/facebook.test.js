import test from "node:test";
import assert from "node:assert/strict";
import {
  extractHdDownloadUrl,
  isSupportedFacebookUrl,
  safeVideoId
} from "../functions/_lib/facebook.js";
import { onRequestPost } from "../functions/api/download.js";

 test("accepts HTTPS Facebook and fb.watch URLs", () => {
  assert.equal(isSupportedFacebookUrl("https://www.facebook.com/watch/?v=123"), true);
  assert.equal(isSupportedFacebookUrl("https://m.facebook.com/share/v/abc"), true);
  assert.equal(isSupportedFacebookUrl("https://fb.watch/abc123/"), true);
});

test("rejects non-HTTPS, unrelated and deceptive hosts", () => {
  assert.equal(isSupportedFacebookUrl("http://facebook.com/watch/123"), false);
  assert.equal(isSupportedFacebookUrl("https://facebook.com.evil.test/watch/123"), false);
  assert.equal(isSupportedFacebookUrl("https://notfacebook.com/watch/123"), false);
  assert.equal(isSupportedFacebookUrl("https://user:pass@facebook.com/watch/123"), false);
});

test("extracts the HD Facebook CDN URL and decodes HTML entities", () => {
  const html = '<a href="https://scontent-xx.fbcdn.net/video.mp4?x=1&amp;y=2"><span>Download HD</span></a>';
  assert.equal(extractHdDownloadUrl(html), "https://scontent-xx.fbcdn.net/video.mp4?x=1&y=2");
});

test("extracts an HD Facebook CDN URL from a JSON resolver response", () => {
  const json = JSON.stringify({ data: { hd: "https://scontent-xx.fbcdn.net/video.mp4?token=abc" } });
  assert.equal(extractHdDownloadUrl(json), "https://scontent-xx.fbcdn.net/video.mp4?token=abc");
});

test("does not accept SD-only links or a non-Facebook download host", () => {
  assert.throws(() => extractHdDownloadUrl('<a href="https://scontent.fbcdn.net/a.mp4">Download SD</a>'), /رابط HD/);
  assert.throws(() => extractHdDownloadUrl('<a href="https://fbcdn.net.evil.test/video.mp4">Download HD</a>'), /غير موثوق/);
});

test("creates a safe file identifier from a Facebook URL", () => {
  assert.equal(safeVideoId("https://www.facebook.com/share/v/abc-123/?x=1"), "abc-123");
  assert.equal(safeVideoId("not a URL", "fallback"), "fallback");
});

test("the Pages endpoint rejects an unsupported URL without contacting external services", async () => {
  const request = new Request("https://pages.example/api/download", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: "https://example.org/video" })
  });
  const response = await onRequestPost({ request });
  assert.equal(response.status, 400);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await response.json()).code, "unsupported_url");
});

test("the Pages endpoint rejects malformed JSON", async () => {
  const request = new Request("https://pages.example/api/download", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{" 
  });
  const response = await onRequestPost({ request });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, "invalid_json");
});
