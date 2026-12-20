const MAX_LINKS = 100;
const textarea = document.querySelector("#video-links");
const countLabel = document.querySelector("#input-count");
const startButton = document.querySelector("#start-button");
const clearButton = document.querySelector("#clear-button");
const cancelButton = document.querySelector("#cancel-button");
const feedback = document.querySelector("#feedback");
const resultsSection = document.querySelector("#results-section");
const resultsList = document.querySelector("#results-list");
const resultsSummary = document.querySelector("#results-summary");

let isRunning = false;
let stopRequested = false;
let activeController = null;

function parseLinks(value) {
  return value.split(/[\s,;]+/u).map((item) => item.trim()).filter(Boolean);
}

function isSupportedFacebookUrl(value) {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    const allowedHost = host === "facebook.com" || host.endsWith(".facebook.com") || host === "fb.watch";
    return parsed.protocol === "https:" && allowedHost && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function toArabicDigits(value) {
  return String(value).replace(/[0-9]/g, (digit) => "٠١٢٣٤٥٦٧٨٩"[Number(digit)]);
}

function updateCount() {
  const count = parseLinks(textarea.value).length;
  countLabel.textContent = `${toArabicDigits(count)} / ${toArabicDigits(MAX_LINKS)}`;
  countLabel.dataset.over = count > MAX_LINKS ? "true" : "false";
}

function setFeedback(message, tone = "normal") {
  feedback.textContent = message;
  feedback.dataset.tone = tone;
}

function setRunning(running) {
  isRunning = running;
  startButton.disabled = running;
  clearButton.disabled = running;
  textarea.disabled = running;
  cancelButton.hidden = !running;
  if (!running) activeController = null;
}

function makeResultRow(url) {
  const item = document.createElement("li");
  item.className = "result";
  item.dataset.state = "pending";

  const main = document.createElement("div");
  main.className = "result-main";
  const linkText = document.createElement("span");
  linkText.className = "result-url";
  linkText.textContent = url;
  linkText.title = url;
  const detail = document.createElement("span");
  detail.className = "result-detail";
  detail.textContent = "في قائمة الانتظار";
  main.append(linkText, detail);

  const badge = document.createElement("span");
  badge.className = "result-badge";
  badge.textContent = "بانتظار البدء";

  const progress = document.createElement("progress");
  progress.className = "result-progress";
  progress.max = 100;
  progress.value = 0;
  progress.hidden = true;
  progress.setAttribute("aria-label", "تقدم تنزيل الفيديو");

  item.append(main, badge, progress);
  resultsList.append(item);
  return { item, detail, badge, progress };
}

function setRowState(row, state, badge, detail, progress = null) {
  row.item.dataset.state = state;
  row.badge.textContent = badge;
  row.detail.textContent = detail;
  if (progress === null) {
    row.progress.hidden = true;
  } else {
    row.progress.hidden = false;
    row.progress.value = progress;
  }
}

function filenameForUrl(value, index) {
  try {
    const parts = new URL(value).pathname.split("/").filter(Boolean);
    const last = (parts.at(-1) || `video-${index}`).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
    return `${last || `facebook-video-${index}`}.mp4`;
  } catch {
    return `facebook-video-${index}.mp4`;
  }
}

async function readError(response) {
  try {
    const data = await response.json();
    return typeof data.error === "string" ? data.error : "تعذر إكمال التنزيل.";
  } catch {
    return "تعذر إكمال التنزيل. حاول مرة أخرى لاحقًا.";
  }
}

async function downloadOne(url, index, row, signal) {
  setRowState(row, "working", "جارٍ التجهيز", "نتحقق من الرابط ونطلب نسخة HD…");
  const response = await fetch("/api/download", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "video/mp4, application/json" },
    body: JSON.stringify({ url }),
    signal,
    cache: "no-store",
    credentials: "same-origin"
  });

  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  if (!response.ok || contentType.includes("application/json")) {
    throw new Error(await readError(response));
  }
  if (!response.body) throw new Error("لم يصل ملف قابل للتنزيل من الخدمة.");

  const total = Number(response.headers.get("content-length")) || 0;
  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;
  setRowState(row, "working", "جارٍ التنزيل", total ? "تم استلام رابط الملف…" : "يتم استلام ملف الفيديو…", 0);

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      const percent = total ? Math.min(100, Math.floor((loaded / total) * 100)) : 0;
      const sizeText = `${(loaded / (1024 * 1024)).toFixed(1)} م.ب`;
      const detail = total ? `تم تنزيل ${sizeText} — ${toArabicDigits(percent)}٪` : `تم تنزيل ${sizeText}`;
      setRowState(row, "working", "جارٍ التنزيل", detail, percent);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }

  if (!loaded) throw new Error("الملف المستلم فارغ.");
  const blob = new Blob(chunks, { type: "video/mp4" });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filenameForUrl(url, index);
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
  setRowState(row, "done", "اكتمل", `تم تنزيل الملف — ${(loaded / (1024 * 1024)).toFixed(1)} م.ب`);
}

textarea.addEventListener("input", updateCount);
updateCount();

clearButton.addEventListener("click", () => {
  if (isRunning) return;
  textarea.value = "";
  resultsList.replaceChildren();
  resultsSection.hidden = true;
  resultsSummary.textContent = "";
  setFeedback("تم مسح الروابط. الصق روابط جديدة للبدء.");
  updateCount();
  textarea.focus();
});

cancelButton.addEventListener("click", () => {
  if (!isRunning) return;
  stopRequested = true;
  setFeedback("جارٍ إيقاف التنزيل الحالي…");
  activeController?.abort();
});

startButton.addEventListener("click", async () => {
  if (isRunning) return;
  const links = parseLinks(textarea.value);
  if (!links.length) {
    setFeedback("الصق رابط فيديو واحدًا على الأقل للبدء.", "error");
    textarea.focus();
    return;
  }
  if (links.length > MAX_LINKS) {
    setFeedback(`الحد الأقصى ${toArabicDigits(MAX_LINKS)} رابط في الدفعة. قلّل عدد الروابط ثم حاول مجددًا.`, "error");
    return;
  }

  stopRequested = false;
  resultsList.replaceChildren();
  resultsSummary.textContent = "";
  resultsSection.hidden = false;
  const rows = links.map((url) => ({ url, row: makeResultRow(url), valid: isSupportedFacebookUrl(url) }));
  const validCount = rows.filter((entry) => entry.valid).length;
  const invalidCount = rows.length - validCount;
  let successCount = 0;
  let failureCount = invalidCount;
  let completedCount = 0;

  for (const entry of rows) {
    if (!entry.valid) setRowState(entry.row, "unsupported", "رابط غير مدعوم", "استخدم رابط HTTPS من Facebook أو fb.watch.");
  }

  if (!validCount) {
    resultsSummary.textContent = "لا توجد روابط مدعومة.";
    setFeedback("تحقق من الروابط؛ نسمح بروابط Facebook وfb.watch الآمنة فقط.", "error");
    return;
  }

  setRunning(true);
  setFeedback("ستتم معالجة الروابط المدعومة واحدًا تلو الآخر.");
  try {
    for (let index = 0; index < rows.length; index += 1) {
      const entry = rows[index];
      if (!entry.valid) continue;
      if (stopRequested) break;

      activeController = new AbortController();
      try {
        await downloadOne(entry.url, index + 1, entry.row, activeController.signal);
        successCount += 1;
      } catch (error) {
        if (stopRequested || error.name === "AbortError") {
          setRowState(entry.row, "cancelled", "تم الإيقاف", "أوقفتَ هذه الدفعة.");
          break;
        }
        failureCount += 1;
        const message = error instanceof Error ? error.message : "تعذر تنزيل هذا الفيديو.";
        setRowState(entry.row, "error", "تعذر التنزيل", message);
      } finally {
        activeController = null;
        completedCount += 1;
        const percent = Math.round((completedCount / validCount) * 100);
        resultsSummary.textContent = `اكتمل ${toArabicDigits(completedCount)} من ${toArabicDigits(validCount)} رابط مدعوم`;
      }
    }
  } finally {
    setRunning(false);
  }

  if (stopRequested) {
    for (const entry of rows) {
      if (entry.valid && entry.row.item.dataset.state === "pending") {
        setRowState(entry.row, "cancelled", "لم يبدأ", "تم إيقاف الدفعة قبل الوصول لهذا الرابط.");
      }
    }
    setFeedback(`أُوقفت الدفعة. اكتمل تنزيل ${toArabicDigits(successCount)} ملف.`, "normal");
  } else if (failureCount === 0) {
    setFeedback(`اكتملت التنزيلات بنجاح: ${toArabicDigits(successCount)} ملف.`, "success");
  } else {
    setFeedback(`اكتمل التنزيل: ${toArabicDigits(successCount)} نجاح، ${toArabicDigits(failureCount)} لم يكتمل. راجع حالة كل رابط.`, "normal");
  }
});
