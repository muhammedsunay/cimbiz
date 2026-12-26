const SUBTITLE_SELECTOR = [
  ".ytp-caption-segment",
  ".caption-visual-line",
  ".ytp-caption-window-bottom",
  ".captions-text",
  ".player-timedtext",
  "[data-uia='player-timedtext']",
  ".player-timedtext-text-container",
  ".jw-text-track-display",
  ".jw-cue",
  ".plyr__captions",
  ".vjs-text-track-display",
  ".vjs-tt-cue"
].join(",");

const SAVED_COLOR = "#7df0b0";
const LEARNED_COLOR = "#ffd84a";

// Z ile geri almak için bu sekmede son eklenen kelime: { word, sentence, prevLearnedTime }
let lastAdded = null;
let pausedVideo = null;
let dualEnabled = true;
let settings = getSettings();
// Karşılama ekranındaki onay verilmeden altyazı okunmaz, kelime kaydedilmez
let consent = false;

// Düz ve kıvrık kesme işareti aynı kelime sayılır
const wordKey = (word) => normalizeWord(word).replace(/’/g, "'");

// Eklenti yenilendiğinde eski sekmelerdeki betik devre dışı kalır
function isContextValid() {
  return typeof chrome !== "undefined" && !!chrome.runtime?.id;
}

function readStorage(keys, callback) {
  if (!isContextValid()) return;
  chrome.storage.local.get(keys, (result) => {
    if (!isContextValid() || chrome.runtime.lastError || !result) return;
    callback(result);
  });
}

/* ---------- Altyazı metni ---------- */

// İç içe eşleşmelerde aynı metni iki kez almamak için en dıştaki altyazı öğesini bulur
function getOutermostSubtitle(el) {
  let outermost = null;
  let current = el.closest(SUBTITLE_SELECTOR);
  while (current) {
    outermost = current;
    current = current.parentElement?.closest(SUBTITLE_SELECTOR);
  }
  return outermost;
}

// Satırlar ayrı öğelerde olduğunda kelimelerin birbirine yapışmasını önler
function getSubtitleText(root) {
  let text = "";
  const visit = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.nodeValue;
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const gap = node.classList.contains("kw-highlight") ? "" : " ";
      text += gap;
      node.childNodes.forEach(visit);
      text += gap;
    }
  };
  visit(root);
  return text.replace(/\s+/g, " ").trim();
}

/* ---------- Video üstü arayüz ---------- */

const UI_CSS = `
  :host { all: initial; }
  div { box-sizing: border-box; font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
  [hidden] { display: none !important; }

  .sub {
    position: fixed; left: 50%; bottom: 84px; z-index: 2147483647;
    max-width: min(86vw, 900px); padding: 8px 18px; border-radius: 8px;
    background: rgb(7 18 16 / .9); color: #ffffff;
    font-size: clamp(16px, 1.7vw, 26px); font-weight: 500; line-height: 1.4; text-align: center;
    transform: translateX(-50%); cursor: grab; user-select: none; touch-action: none;
  }
  .sub:hover { outline: 2px solid ${SAVED_COLOR}; }
  .sub.drag { cursor: grabbing; }

  .card {
    position: fixed; top: 24px; right: 24px; z-index: 2147483647;
    width: max-content; max-width: min(340px, calc(100vw - 48px)); padding: 16px 20px; border-radius: 12px;
    background: #0f3d33; color: #eefaf4; pointer-events: none;
    animation: in .2s ease-out;
  }
  .title { font-size: 24px; font-weight: 700; line-height: 1.2; overflow-wrap: anywhere; color: ${SAVED_COLOR}; }
  .card.plain .title { font-size: 17px; font-weight: 600; color: #eefaf4; }
  .text { margin-top: 2px; font-size: 19px; line-height: 1.35; }
  .hint { margin-top: 8px; font-size: 14px; line-height: 1.4; color: #a9cbbe; }
  .title:empty, .text:empty, .hint:empty { display: none; }
  @keyframes in { from { opacity: 0; transform: translateY(-8px); } }
  @media (prefers-reduced-motion: reduce) { .card { animation: none; } }
`;

let ui = null;

// Arayüz Shadow DOM içindedir: sitenin stilleri bozamaz, biz de siteyi bozmayız
function getUi() {
  if (!ui) {
    const host = document.createElement("div");
    host.id = "kw-ui";
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = UI_CSS;
    const make = (className, parent) => {
      const el = document.createElement("div");
      el.className = className;
      parent.append(el);
      return el;
    };
    root.append(style);
    const sub = make("sub", root);
    const card = make("card", root);
    sub.hidden = card.hidden = true;
    sub.title = "Sürükleyerek taşı, çift tıklayarak yerine döndür";
    ui = { host, sub, card, title: make("title", card), text: make("text", card), hint: make("hint", card) };
    enableDragging(sub);
  }
  // Tam ekranda yalnızca tam ekran öğesinin içindekiler görünür
  const parent = document.fullscreenElement || document.body;
  if (ui.host.parentElement !== parent) parent.append(ui.host);
  return ui;
}

// Kullanıcı kutuyu taşımadıysa çeviri, altyazının hemen üstünde durur
let subMoved = false;
function anchorSub() {
  if (!ui || ui.sub.hidden || subMoved) return;
  const rects = Array.from(document.querySelectorAll(SUBTITLE_SELECTOR), (el) => el.getBoundingClientRect()).filter((r) => r.width && r.height);
  if (rects.length === 0) return;
  const top = Math.min(...rects.map((r) => r.top));
  const left = Math.min(...rects.map((r) => r.left));
  const right = Math.max(...rects.map((r) => r.right));
  const { sub } = ui;
  // Üstte yer yoksa altyazının altına geç
  const above = top - sub.offsetHeight - 8 >= 0;
  const bottom = Math.max(...rects.map((r) => r.bottom));
  sub.style.left = `${(left + right) / 2}px`;
  sub.style.top = `${above ? top - sub.offsetHeight - 8 : bottom + 8}px`;
  sub.style.bottom = "auto";
}

// Konum pencereye oranla saklanır; pencere boyutu değişince kutu ekran dışında kalmaz
function placeSub(sub, pos) {
  subMoved = typeof pos?.left === "string" || (typeof pos?.x === "number" && typeof pos?.y === "number");
  sub.style.transform = "";
  // 1.3 sürümü konumu sol üst köşenin pikseli olarak saklıyordu
  if (typeof pos?.left === "string") {
    sub.style.left = `min(${pos.left}, 80vw)`;
    sub.style.top = `min(${pos.top}, 92vh)`;
    sub.style.bottom = "auto";
    sub.style.transform = "none";
    return;
  }
  if (typeof pos?.x !== "number" || typeof pos?.y !== "number") {
    sub.style.left = sub.style.top = sub.style.bottom = "";
    anchorSub();
    return;
  }
  sub.style.left = `${Math.min(Math.max(pos.x, 0.05), 0.95) * 100}%`;
  sub.style.top = `${Math.min(Math.max(pos.y, 0), 0.92) * 100}%`;
  sub.style.bottom = "auto";
}

function enableDragging(sub) {
  let grab = null;
  readStorage(["dualSubPos"], ({ dualSubPos }) => placeSub(sub, dualSubPos));

  sub.addEventListener("pointerdown", (e) => {
    const rect = sub.getBoundingClientRect();
    grab = { dx: e.clientX - (rect.left + rect.width / 2), dy: e.clientY - rect.top, pos: null };
    sub.setPointerCapture(e.pointerId);
    sub.classList.add("drag");
    e.preventDefault();
  });
  sub.addEventListener("pointermove", (e) => {
    if (!grab) return;
    // Kaydırma çubuğu genişliğe dahil edilmez, yoksa kutu imlecin gerisinde kalır
    const { clientWidth } = document.documentElement;
    grab.pos = { x: (e.clientX - grab.dx) / clientWidth, y: (e.clientY - grab.dy) / innerHeight };
    placeSub(sub, grab.pos);
  });
  const release = () => {
    if (grab?.pos && isContextValid()) chrome.storage.local.set({ dualSubPos: grab.pos });
    grab = null;
    sub.classList.remove("drag");
  };
  sub.addEventListener("pointerup", release);
  sub.addEventListener("pointercancel", release);
  sub.addEventListener("dblclick", () => {
    placeSub(sub, null);
    if (isContextValid()) chrome.storage.local.remove("dualSubPos");
  });
}

let cardTimer = null;
function showCard({ title, text = "", hint = "", plain = false }) {
  const { card, ...parts } = getUi();
  card.classList.toggle("plain", plain);
  parts.title.textContent = title;
  parts.text.textContent = text;
  parts.hint.textContent = hint;
  card.hidden = false;
  clearTimeout(cardTimer);
  cardTimer = setTimeout(() => { card.hidden = true; }, plain ? 2200 : 4500);
}

// Kaydedilen kelimenin anlamını videodan çıkmadan gösterir
function showWordCard(word, hint) {
  showCard({ title: word, text: "…", hint });
  chrome.runtime.sendMessage({ action: "translateSentence", text: word, lang: settings.targetLang }, (response) => {
    const failed = chrome.runtime.lastError || !response?.translation;
    if (ui.title.textContent !== word) return;
    ui.text.textContent = failed ? "Çeviri alınamadı" : response.translation;
  });
}

/* ---------- Çift altyazı ---------- */

let lastSentence = "";
let translateTimer = null;

function updateDualSubtitle() {
  let sentence = "";
  if (dualEnabled && consent) {
    const roots = new Set(Array.from(document.querySelectorAll(SUBTITLE_SELECTOR), getOutermostSubtitle));
    sentence = [...new Set(Array.from(roots, getSubtitleText).filter(Boolean))].join(" ");
  }

  if (!sentence) {
    clearTimeout(translateTimer);
    lastSentence = "";
    if (ui) ui.sub.hidden = true;
    return;
  }

  const { sub } = getUi();
  anchorSub();
  // Metin değişmediyse bekleyen zamanlayıcıyı sıfırlama; yoksa çeviri hiç gönderilmeyebilir
  if (sentence === lastSentence) return;
  lastSentence = sentence;

  clearTimeout(translateTimer);
  translateTimer = setTimeout(() => {
    if (!isContextValid()) return;
    chrome.runtime.sendMessage({ action: "translateSentence", text: sentence, lang: settings.targetLang }, (response) => {
      const failed = chrome.runtime.lastError || !response?.translation;
      // Yanıt gelene kadar altyazı değiştiyse eski çeviriyi gösterme
      if (sentence !== lastSentence) return;
      sub.textContent = failed ? "" : response.translation;
      sub.hidden = !!failed;
      anchorSub();
    });
  }, 250);
}

/* ---------- Renklendirme ---------- */

function unwrapHighlights() {
  document.querySelectorAll(".kw-highlight").forEach((span) => {
    span.replaceWith(document.createTextNode(span.textContent));
  });
}

function highlightNode(textNode, regex, savedSet) {
  const text = textNode.nodeValue;
  const fragment = document.createDocumentFragment();
  let last = 0;
  for (const match of text.matchAll(regex)) {
    const word = match[0];
    const color = savedSet.has(wordKey(word)) ? SAVED_COLOR : LEARNED_COLOR;
    const span = document.createElement("span");
    span.className = "kw-highlight";
    span.textContent = word;
    span.style.cssText = `display: inline !important; background: transparent !important; color: ${color} !important; font: inherit !important; font-weight: bold !important; text-shadow: inherit !important; padding: 0 !important; margin: 0 !important; line-height: inherit !important; position: relative !important; z-index: 999999 !important; pointer-events: auto !important; cursor: pointer !important;`;
    fragment.append(text.slice(last, match.index), span);
    last = match.index + word.length;
  }
  if (last === 0) return;
  fragment.append(text.slice(last));
  textNode.replaceWith(fragment);
}

function highlightWords() {
  if (!consent) return;
  // Hiç kelime kayıtlı değilken de altyazı tıklanabilir olmalı (ilk kelime için)
  const containers = document.querySelectorAll(SUBTITLE_SELECTOR);
  if (containers.length === 0) return;
  containers.forEach((container) => { container.style.pointerEvents = "auto"; });

  readStorage(["savedWords", "learnedWords"], ({ savedWords = [], learnedWords = [] }) => {
    const words = [...savedWords, ...learnedWords];
    if (words.length === 0) return;

    const savedSet = new Set(savedWords.map(wordKey));
    // Uzun kelimeler önce denensin ki kısa olanlar onları bölmesin
    const escaped = words.map(wordKey).filter(Boolean).sort((a, b) => b.length - a.length)
      .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "['’]"));
    if (escaped.length === 0) return;
    // Yalnızca tam kelimeler: "don't" içindeki "don" veya "well-known" içindeki "well" eşleşmez
    const regex = new RegExp(`(?<![\\p{L}\\p{N}]['’-]?)(${escaped.join("|")})(?!['’-]?[\\p{L}\\p{N}])`, "giu");

    new Set(Array.from(containers, getOutermostSubtitle)).forEach((root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const nodes = [];
      while (walker.nextNode()) {
        if (!walker.currentNode.parentElement?.closest(".kw-highlight")) nodes.push(walker.currentNode);
      }
      nodes.forEach((node) => highlightNode(node, regex, savedSet));
    });
  });
}

function refreshHighlights() {
  unwrapHighlights();
  highlightWords();
}

/* ---------- Fareyle durdurma ---------- */

const isSubtitle = (el) => !!el?.closest?.(SUBTITLE_SELECTOR);

document.addEventListener("mouseover", (e) => {
  if (!consent || !settings.hoverPause || pausedVideo || !isContextValid() || !isSubtitle(e.target)) return;
  const video = Array.from(document.querySelectorAll("video")).find((v) => !v.paused && !v.ended);
  if (!video) return;
  video.pause();
  pausedVideo = video;
});

document.addEventListener("mouseout", (e) => {
  if (!pausedVideo || !isSubtitle(e.target) || isSubtitle(e.relatedTarget)) return;
  const video = pausedVideo;
  pausedVideo = null;
  if (video.paused) video.play().catch(() => {});
});

/* ---------- Kelime kaydetme ---------- */

function getClickedWord(target, x, y) {
  if (target.classList.contains("kw-highlight")) return target.textContent.trim();

  const range = document.caretRangeFromPoint?.(x, y);
  if (range?.startContainer.nodeType !== Node.TEXT_NODE) return "";

  // Kesme işareti ve tire kelimenin parçasıdır ("don't", "well-known")
  const wordChar = /[\p{L}\p{M}\p{N}'’-]/u;
  const text = range.startContainer.nodeValue;
  let start = range.startOffset;
  let end = start;
  while (start > 0 && wordChar.test(text[start - 1])) start--;
  while (end < text.length && wordChar.test(text[end])) end++;

  // Baştaki ve sondaki tırnak/tireleri at ("-Hello" -> "Hello")
  return text.slice(start, end).replace(/^['’-]+|['’-]+$/g, "");
}

document.addEventListener("click", (e) => {
  if (!consent || !isContextValid()) return;
  const target = [e.target, document.elementFromPoint(e.clientX, e.clientY)].find(isSubtitle);
  if (!target) return;

  const word = wordKey(getClickedWord(target, e.clientX, e.clientY));
  // Sayı gibi harf içermeyen parçaları kaydetme
  if (!word || word.length >= 50 || !/\p{L}/u.test(word)) return;
  const sentence = getSubtitleText(getOutermostSubtitle(target));

  readStorage(["savedWords", "learnedWords", "learnedWordsMeta", "wordContexts"], (result) => {
    const { savedWords = [], learnedWords = [], learnedWordsMeta = {}, wordContexts = {} } = result;
    const isNew = !savedWords.some((w) => wordKey(w) === word);
    if (isNew) savedWords.push(word);

    const wasLearned = learnedWords.some((w) => wordKey(w) === word);
    const prevLearnedTime = wasLearned ? Number(learnedWordsMeta[word]) || Date.now() : null;
    delete learnedWordsMeta[word];

    const known = Object.hasOwn(wordContexts, word) ? toContextList(wordContexts[word]) : [];
    const newSentence = sentence && !known.includes(sentence);
    addContext(wordContexts, word, sentence);

    chrome.storage.local.set({
      savedWords,
      learnedWords: learnedWords.filter((w) => wordKey(w) !== word),
      learnedWordsMeta,
      wordContexts
    }, () => {
      if (isNew) lastAdded = { word, sentence: newSentence ? sentence : null, prevLearnedTime };
      showWordCard(word, isNew ? "Kaydedildi. Geri almak için Z" : newSentence ? "Zaten listende, bu cümle eklendi" : "Zaten listende");
    });
  });
}, true);

/* ---------- Kısayollar ---------- */

document.addEventListener("keydown", (e) => {
  if (!consent || !isContextValid()) return;
  // Ctrl+Z / Ctrl+D gibi kısayollar ve video olmayan sayfalar kelime silmemeli
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  if (!document.querySelector("video")) return;

  const target = e.composedPath()[0];
  if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable) return;

  const pressed = e.key.toLowerCase();
  if (pressed === "z") {
    // Yalnızca bu sekmede son eklenen kelime geri alınır; cümlesi ve eski durumu da geri döner
    if (!lastAdded) return;
    const { word, sentence, prevLearnedTime } = lastAdded;
    lastAdded = null;
    readStorage(["savedWords", "learnedWords", "learnedWordsMeta", "wordContexts"], (result) => {
      const { savedWords = [], learnedWords = [], learnedWordsMeta = {}, wordContexts = {} } = result;
      if (!savedWords.some((w) => wordKey(w) === word)) return;

      const contexts = Object.hasOwn(wordContexts, word) ? toContextList(wordContexts[word]) : [];
      const remaining = contexts.filter((s) => s !== sentence);
      if (remaining.length) wordContexts[word] = remaining;
      else delete wordContexts[word];

      if (prevLearnedTime) {
        if (!learnedWords.includes(word)) learnedWords.push(word);
        learnedWordsMeta[word] = prevLearnedTime;
      }
      chrome.storage.local.set({
        savedWords: savedWords.filter((w) => wordKey(w) !== word), learnedWords, learnedWordsMeta, wordContexts
      }, () => showCard({ title: `"${word}" geri alındı`, plain: true }));
    });
  } else if (pressed === "d") {
    chrome.storage.local.set({ dualSubtitlesEnabled: !dualEnabled });
    showCard({ title: dualEnabled ? "Çift altyazı kapalı" : "Çift altyazı açık", plain: true });
  }
});

/* ---------- Başlangıç ---------- */

// Art arda gelen sayfa değişikliklerini tek güncellemede toplar
let updateScheduled = false;
function scheduleUpdate() {
  if (updateScheduled) return;
  updateScheduled = true;
  setTimeout(() => {
    updateScheduled = false;
    if (!isContextValid()) {
      observer.disconnect();
      return;
    }
    highlightWords();
    updateDualSubtitle();
  }, 50);
}

const observer = new MutationObserver(scheduleUpdate);
observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true });

window.addEventListener("scroll", anchorSub, { passive: true });
window.addEventListener("resize", anchorSub);

document.addEventListener("fullscreenchange", () => {
  if (ui) getUi();
  scheduleUpdate();
});

// Panelde veya simge penceresinde yapılan değişiklikler açık videoya da yansır
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !isContextValid()) return;
  if (changes.settings) {
    const oldLang = settings.targetLang;
    settings = getSettings(changes.settings.newValue);
    if (oldLang !== settings.targetLang) lastSentence = ""; // yeni dilde tekrar çevir
  }
  if (changes.consent) consent = changes.consent.newValue === true;
  if (changes.dualSubtitlesEnabled) dualEnabled = changes.dualSubtitlesEnabled.newValue !== false;
  if (changes.settings || changes.dualSubtitlesEnabled || changes.consent) updateDualSubtitle();
  if (changes.savedWords || changes.learnedWords || changes.consent) refreshHighlights();
});

readStorage(["dualSubtitlesEnabled", "settings", "consent"], (stored) => {
  consent = stored.consent === true;
  dualEnabled = stored.dualSubtitlesEnabled !== false;
  settings = getSettings(stored.settings);
  scheduleUpdate();
});

archiveExpiredLearnedWords();
