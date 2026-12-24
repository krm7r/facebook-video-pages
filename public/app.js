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
  return [...new Set(value.split(/[\s,;]+/u).map((item) => item.trim()).filter(Boolean))];
}

function isSupportedVideoUrl(value) {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.toLowerCase();
    const allowedHost = host === "facebook.com" || host.endsWith(".facebook.com") || host === "fb.watch"
      || host === "youtube.com" || host === "www.youtube.com" || host === "m.youtube.com" || host === "youtu.be";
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

function makeResultRow(url, index) {
  const item = document.createElement("li");
  item.className = "result";
  item.dataset.state = "pending";

  const main = document.createElement("div");
  main.className = "result-main";
  const number = document.createElement("span");
  number.className = "result-number";
  number.textContent = toArabicDigits(index);
  const content = document.createElement("div");
  content.className = "result-content";
  const linkText = document.createElement("span");
  linkText.className = "result-url";
  linkText.textContent = url;
  linkText.title = url;
  const detail = document.createElement("span");
  detail.className = "result-detail";
  detail.textContent = "بانتظار المعالجة";
  content.append(linkText, detail);
  main.append(number, content);

  const badge = document.createElement("span");
  badge.className = "result-badge";
  badge.textContent = "قيد الانتظار";

  const media = document.createElement("div");
  media.className = "result-media";
  media.hidden = true;
  const video = document.createElement("video");
  video.className = "result-video";
  video.controls = true;
  video.preload = "metadata";
  video.setAttribute("playsinline", "");
  video.setAttribute("aria-label", `معاينة الفيديو ${index}`);
  media.append(video);

  const actions = document.createElement("div");
  actions.className = "result-actions";
  actions.hidden = true;
  const downloadButton = document.createElement("a");
  downloadButton.className = "button button-download";
  downloadButton.textContent = "تنزيل هذا الفيديو";
  downloadButton.target = "_blank";
  downloadButton.rel = "noopener noreferrer";
  downloadButton.setAttribute("download", `video-${index}.mp4`);
  actions.append(downloadButton);

  item.append(main, badge, media, actions);
  resultsList.append(item);
  return { item, detail, badge, media, video, actions, downloadButton };
}

function setRowState(row, state, badge, detail) {
  row.item.dataset.state = state;
  row.badge.textContent = badge;
  row.detail.textContent = detail;
}

async function readError(response) {
  try {
    const data = await response.json();
    return typeof data.error === "string" ? data.error : "تعذر تجهيز الفيديو.";
  } catch {
    return "تعذر تجهيز الفيديو. حاول مرة أخرى لاحقًا.";
  }
}

function youTubeId(value) {
  const parsed = new URL(value);
  const parts = parsed.pathname.split("/").filter(Boolean);
  const id = parsed.hostname === "youtu.be" ? parts[0]
    : parsed.searchParams.get("v") || (["shorts", "live", "embed"].includes(parts[0]) ? parts[1] : null);
  return /^[\w-]{11}$/.test(id || "") ? id : null;
}

async function resolveOne(url, index, row, signal) {
  setRowState(row, "working", "جارٍ التجهيز", "نبحث عن نسخة قابلة للمعاينة…");
  const response = await fetch(`/api/resolve?url=${encodeURIComponent(url)}`, {
    headers: { Accept: "application/json" },
    signal,
    cache: "no-store",
    credentials: "same-origin"
  });
  if (!response.ok) throw new Error(await readError(response));
  const data = await response.json();
  if (!data.ok || typeof data.url !== "string") throw new Error("لم يصل رابط فيديو صالح للمعاينة.");

  if (data.external) {
    // المعاينة بمشغل يوتيوب الرسمي، والتنزيل من صفحة الخدمة الخارجية
    const id = youTubeId(url);
    if (id) {
      const frame = document.createElement("iframe");
      frame.className = "result-video";
      frame.src = `https://www.youtube-nocookie.com/embed/${id}`;
      frame.title = `معاينة الفيديو ${index}`;
      frame.referrerPolicy = "strict-origin-when-cross-origin";
      frame.allow = "encrypted-media; picture-in-picture; fullscreen";
      frame.style.aspectRatio = "16 / 9";
      frame.style.width = "100%";
      frame.style.border = "0";
      row.media.replaceChildren(frame);
      row.media.hidden = false;
    }
    row.downloadButton.href = data.url;
    row.downloadButton.removeAttribute("download");
    const direct = new URL(data.url).pathname === "/download.php";
    row.downloadButton.textContent = direct ? "تنزيل هذا الفيديو" : "فتح صفحة التنزيل";
    row.actions.hidden = false;
    setRowState(row, "ready", "جاهز", direct ? "اضغط «تنزيل هذا الفيديو» لبدء التنزيل." : "اضغط «فتح صفحة التنزيل» لإكمال تنزيل فيديو يوتيوب.");
    return;
  }

  row.video.src = data.url;
  row.video.load();
  // التنزيل يمر عبر موقعنا حتى يحفظه المتصفح كملف بدل تشغيله
  row.downloadButton.href = `/api/download?url=${encodeURIComponent(url)}`;
  row.downloadButton.download = `video-${index}.mp4`;
  row.media.hidden = false;
  row.actions.hidden = false;
  setRowState(row, "ready", "جاهز للمعاينة", "شغّل المعاينة، ثم اضغط «تنزيل هذا الفيديو» عند اختيارك.");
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
  setFeedback("جارٍ إيقاف تجهيز المعاينات…");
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
    setFeedback(`الحد الأقصى ${toArabicDigits(MAX_LINKS)} رابط في الدفعة الواحدة.`, "error");
    return;
  }

  stopRequested = false;
  resultsList.replaceChildren();
  resultsSummary.textContent = "";
  resultsSection.hidden = false;
  const rows = links.map((url, index) => ({ url, row: makeResultRow(url, index + 1), valid: isSupportedVideoUrl(url) }));
  const validRows = rows.filter((entry) => entry.valid);
  let readyCount = 0;
  let failedCount = rows.length - validRows.length;

  for (const entry of rows) {
    if (!entry.valid) {
      setRowState(entry.row, "unsupported", "رابط غير مدعوم", "استخدم رابط HTTPS من Facebook أو YouTube.");
      failedCount += 0;
    }
  }

  if (!validRows.length) {
    resultsSummary.textContent = "لا توجد روابط مدعومة.";
    setFeedback("تحقق من الروابط؛ نسمح بروابط Facebook وYouTube الآمنة فقط.", "error");
    return;
  }

  setRunning(true);
  setFeedback("نجهّز المعاينات بالترتيب. لن يبدأ أي تنزيل تلقائيًا.");
  try {
    for (const entry of validRows) {
      if (stopRequested) break;
      activeController = new AbortController();
      try {
        await resolveOne(entry.url, rows.indexOf(entry) + 1, entry.row, activeController.signal);
        readyCount += 1;
      } catch (error) {
        if (stopRequested || error.name === "AbortError") {
          setRowState(entry.row, "cancelled", "تم الإيقاف", "يمكنك إعادة المحاولة من زر البدء.");
          break;
        }
        failedCount += 1;
        setRowState(entry.row, "error", "تعذر التجهيز", error instanceof Error ? error.message : "تعذر تجهيز هذا الفيديو.");
      } finally {
        activeController = null;
        resultsSummary.textContent = `جاهز ${toArabicDigits(readyCount)} من ${toArabicDigits(validRows.length)} للمعاينة والتنزيل`;
      }
    }
  } finally {
    setRunning(false);
  }

  if (stopRequested) {
    setFeedback(`تم الإيقاف. أصبح ${toArabicDigits(readyCount)} فيديو جاهزًا للاختيار.`);
  } else if (failedCount === 0) {
    setFeedback(`تم تجهيز ${toArabicDigits(readyCount)} معاينة. اختر الفيديو الذي تريد تنزيله.`, "success");
  } else {
    setFeedback(`تم تجهيز ${toArabicDigits(readyCount)} فيديو، وتعذر تجهيز ${toArabicDigits(failedCount)}. راجع حالة كل رابط.`);
  }
});
