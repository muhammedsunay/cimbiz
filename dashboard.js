// Sabitler ve ortak yardımcılar common.js'ten gelir
const EMPTY = {
  savedWords: [], learnedWords: [], learnedWordsMeta: {}, archivedWords: {},
  wordContexts: {}, wordNotes: {}, wordSrs: {}
};
const WORD_KEYS = Object.keys(EMPTY);
const POS_NAMES = {
  noun: "isim", verb: "fiil", adjective: "sıfat", adverb: "zarf", pronoun: "zamir",
  preposition: "edat", conjunction: "bağlaç", interjection: "ünlem", determiner: "belirteç",
  numeral: "sayı", "proper noun": "özel isim"
};

const $ = (id) => document.getElementById(id);
// "constructor" gibi kelimeler nesnelerin yerleşik alanlarıyla karışmasın
const pick = (object, key) => (Object.hasOwn(object, key) ? object[key] : undefined);

// Öğe üretir; metinler her zaman metin olarak eklenir, HTML olarak yorumlanmaz
function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== ""));
  return el;
}

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}

let data = structuredClone(EMPTY);
let settings = getSettings();
let dualEnabled = true;
let tab = "active";
let selected = null;
let shownDetail = "";

const contextsOf = (word) => toContextList(pick(data.wordContexts, word));
const noteOf = (word) => pick(data.wordNotes, word) || "";
const srsOf = (word) => pick(data.wordSrs, word) || { box: 0, due: 0 };
const isDue = (word) => srsOf(word).due <= Date.now();
const isArchived = (word) => Object.hasOwn(data.archivedWords, word);

/* ---------- Depolama ---------- */

function readInto(stored) {
  const result = {};
  WORD_KEYS.forEach((key) => { result[key] = stored[key] || structuredClone(EMPTY[key]); });
  result.savedWords = [...new Set(result.savedWords.map(normalizeWord))].filter(Boolean);
  result.learnedWords = [...new Set(result.learnedWords.map(normalizeWord))].filter(Boolean);
  return result;
}

// Oku-değiştir-yaz işlemlerini sıraya koyar; hızlı tıklamalar birbirinin kaydını ezmez.
// change, taze veriyi yerinde değiştirir ve değiştirdiği anahtarları döndürür.
let storageQueue = Promise.resolve();
function updateStorage(change) {
  const run = async () => {
    try {
      const fresh = readInto(await chrome.storage.local.get(WORD_KEYS));
      const keys = change(fresh) || [];
      if (keys.length) await chrome.storage.local.set(Object.fromEntries(keys.map((key) => [key, fresh[key]])));
    } catch (err) {
      console.error("Kayıt hatası:", err);
      showToast("Kaydedilemedi, tekrar dene");
    }
  };
  storageQueue = storageQueue.then(run);
  return storageQueue;
}

async function load() {
  const stored = await chrome.storage.local.get([...WORD_KEYS, "settings", "dualSubtitlesEnabled", "consent"]);
  data = readInto(stored);
  settings = getSettings(stored.settings);
  dualEnabled = stored.dualSubtitlesEnabled !== false;
  showWelcome(stored.consent !== true);
}

function markLearned(words) {
  return updateStorage((d) => {
    const done = new Set(words);
    d.savedWords = d.savedWords.filter((w) => !done.has(w));
    words.forEach((word) => {
      if (!d.learnedWords.includes(word)) d.learnedWords.push(word);
      d.learnedWordsMeta[word] = Date.now();
      delete d.archivedWords[word];
      delete d.wordSrs[word];
    });
    return ["savedWords", "learnedWords", "learnedWordsMeta", "archivedWords", "wordSrs"];
  });
}

// Tekrar çalışma listesine alır. srs verilirse kutular geri yüklenir, yoksa baştan başlar.
function markActive(words, srs = {}) {
  return updateStorage((d) => {
    const back = new Set(words);
    d.learnedWords = d.learnedWords.filter((w) => !back.has(w));
    words.forEach((word) => {
      if (!d.savedWords.includes(word)) d.savedWords.push(word);
      delete d.learnedWordsMeta[word];
      delete d.archivedWords[word];
      delete d.wordSrs[word];
      if (pick(srs, word)) d.wordSrs[word] = srs[word];
    });
    return ["savedWords", "learnedWords", "learnedWordsMeta", "archivedWords", "wordSrs"];
  });
}

function setSrs(word, srs) {
  data.wordSrs[word] = srs;
  return updateStorage((d) => {
    d.wordSrs[word] = srs;
    return ["wordSrs"];
  });
}

/* ---------- Kelime bilgisi ---------- */

const detailsCache = new Map();
const cacheKey = (word) => `${settings.targetLang}|${word}`;

async function fetchDetails(word) {
  const key = cacheKey(word);
  if (detailsCache.has(key)) return detailsCache.get(key);
  let details = null;
  try {
    details = await chrome.runtime.sendMessage({ action: "getWordDetails", word, lang: settings.targetLang });
  } catch (err) {
    console.error("Ayrıntı hatası:", err);
  }
  details = { partsOfSpeech: [], synonyms: [], antonyms: [], examples: [], failed: !details, ...details };
  // Başarısız sonucu saklama ki sonraki açılışta tekrar denensin
  if (!details.failed) detailsCache.set(key, details);
  return details;
}

const meaningText = (details) => (details.failed ? "Çeviri alınamadı" : details.turkishMeaning);
const posText = (details) => details.partsOfSpeech.map((p) => POS_NAMES[p] || p).join(", ");
const pronunciation = (details) => [details.phonetic, details.lemma && `kökü: ${details.lemma}`].filter(Boolean).join("   ");

// Sözlükte gerçek ses kaydı varsa onu çalar, yoksa tarayıcının sesli okumasını kullanır
let audio = null;
function speak(word) {
  const readAloud = () => {
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(word);
    utterance.lang = "en-US";
    speechSynthesis.speak(utterance);
  };
  const url = detailsCache.get(cacheKey(word))?.audioUrl;
  audio?.pause();
  if (!url) return readAloud();
  audio = new Audio(url);
  audio.play().catch((err) => { if (err.name !== "AbortError") readAloud(); });
}

// Cümleyi altyazı gibi yazar ve kelimeyi videodaki rengiyle işaretler
function caption(word, isLearned) {
  const sentence = contextsOf(word)[0];
  if (!sentence) return h("p", { className: "caption empty" }, "Bu kelimenin altyazı cümlesi kayıtlı değil.");
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "['’]");
  const parts = sentence.split(new RegExp(`(?<![\\p{L}\\p{N}])(${escaped})(?![\\p{L}\\p{N}])`, "giu"));
  return h("p", { className: "caption", lang: "en" }, parts.map((part, i) =>
    i % 2 ? h("span", { className: isLearned ? "mark learned" : "mark" }, part) : part
  ));
}

/* ---------- Liste ---------- */

function dueText(due) {
  const days = Math.ceil((due - Date.now()) / DAY_MS);
  if (days <= 0) return "bugün";
  return days === 1 ? "yarın" : `${days} gün sonra`;
}

function learnedText(word) {
  if (isArchived(word)) {
    const date = new Date(data.archivedWords[word]).toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
    return `Arşivde, öğrenildi: ${date}`;
  }
  const since = pick(data.learnedWordsMeta, word) || Date.now();
  const days = Math.max(1, Math.ceil((since + settings.learnedDays * DAY_MS - Date.now()) / DAY_MS));
  return `${days} gün sonra arşive`;
}

// En son eklenen veya öğrenilen en üstte; arşiv, öğrenilenlerin altında
function currentWords() {
  if (tab === "active") return [...data.savedWords].reverse();
  const newest = (times) => (a, b) => (pick(times, b) || 0) - (pick(times, a) || 0);
  const learned = [...data.learnedWords].sort(newest(data.learnedWordsMeta));
  const archived = Object.keys(data.archivedWords).filter((w) => !learned.includes(w)).sort(newest(data.archivedWords));
  return [...learned, ...archived];
}

function renderList() {
  const query = $("search").value.trim().toLowerCase();
  const words = currentWords().filter((w) => w.includes(query));
  const due = data.savedWords.filter(isDue).length;

  $("activeCount").textContent = data.savedWords.length;
  $("learnedCount").textContent = new Set([...data.learnedWords, ...Object.keys(data.archivedWords)]).size;
  $("tabActive").setAttribute("aria-pressed", tab === "active");
  $("tabLearned").setAttribute("aria-pressed", tab === "learned");
  $("studyBtn").textContent = due ? `Bugünkü tekrar: ${due} kelime` : "Beklemeden tekrar et";
  ["studyBtn", "exportBtn", "learnAllBtn"].forEach((id) => { $(id).disabled = data.savedWords.length === 0; });

  if (!words.includes(selected)) selected = words[0] || null;

  $("list").className = tab;
  $("list").replaceChildren(...(words.length ? words.map((word) => {
    const button = h("button", { type: "button" },
      h("strong", { lang: "en" }, word),
      h("span", {}, tab === "active" ? contextsOf(word)[0] : learnedText(word)));
    button.dataset.word = word;
    button.setAttribute("aria-current", word === selected);
    return h("li", {}, button);
  }) : [h("li", { className: "none" }, query ? "Eşleşen kelime yok." : "Liste boş.")]));

  renderDetail();
}

$("list").addEventListener("click", (e) => {
  const button = e.target.closest("button");
  if (!button) return;
  selected = button.dataset.word;
  showSettings(false);
  $("list").querySelectorAll("button").forEach((b) => b.setAttribute("aria-current", b === button));
  renderDetail();
});

$("list").addEventListener("keydown", (e) => {
  const step = { ArrowDown: "nextElementSibling", ArrowUp: "previousElementSibling" }[e.key];
  const next = step && e.target.closest("li")?.[step]?.querySelector("button");
  if (!next) return;
  e.preventDefault();
  next.focus();
  next.click();
});

/* ---------- Ayrıntı ---------- */

function boxes(word) {
  const { box, due } = srsOf(word);
  return h("p", { className: "boxes", title: "Kartlarda bildikçe kutular dolar, tekrar aralığı uzar" },
    SRS_INTERVAL_DAYS.map((_, i) => h("i", { className: i <= box ? "on" : "" })),
    h("span", {}, `Kutu ${box + 1}/${SRS_INTERVAL_DAYS.length}, tekrar ${dueText(due)}`));
}

function renderDetail() {
  // Aynı kelime zaten açıksa dokunma; yazılmakta olan not kaybolmasın
  const query = $("search").value.trim();
  const key = JSON.stringify(selected
    ? [tab, selected, contextsOf(selected), srsOf(selected), settings, isArchived(selected)]
    : [tab, null, !!query, settings]);
  if (key === shownDetail) return;
  shownDetail = key;

  if (!selected) {
    const [title, text] = query
      ? ["Eşleşen kelime yok", "Aramayı değiştir veya temizle."]
      : tab === "active"
        ? ["İlk kelimeni kaydet", "Netflix veya YouTube'da altyazıyı aç, bilmediğin kelimeye tıkla. Kelime, geçtiği cümleyle birlikte burada görünür."]
        : ["Henüz öğrenilen kelime yok", `"Öğrendim" dediğin kelimeler altyazılarda ${settings.learnedDays} gün sarı görünür, sonra arşivde saklanır.`];
    $("detail").replaceChildren(h("div", { className: "blank" }, h("div", {}, h("h2", {}, title), h("p", {}, text))));
    return;
  }

  const word = selected;
  const isLearned = tab === "learned";
  const meaning = h("p", { className: "meaning" }, "Anlamı getiriliyor…");
  const spoken = h("small");
  const facts = h("div");
  const note = h("textarea", { id: "note", value: noteOf(word), placeholder: "Kendi cümlen, bir ipucu, akılda kalan bir şey…" });
  note.addEventListener("input", () => {
    const value = note.value;
    data.wordNotes[word] = value;
    updateStorage((d) => {
      d.wordNotes[word] = value;
      return ["wordNotes"];
    });
  });
  const section = (title, content) => h("section", {}, h("h3", {}, title), content);
  const bullets = (items) => h("ul", { lang: "en" }, items.map((item) => h("li", {}, item)));

  $("detail").replaceChildren(
    h("div", { className: "screen" },
      h("div", { className: "word" }, h("h2", { lang: "en" }, word), meaning, spoken),
      caption(word, isLearned)),
    h("div", { className: "actions" },
      isLearned
        ? h("button", { className: "btn main", onclick: () => { markActive([word]); showToast(`"${word}" yeniden listende`); } }, "Yeniden çalış")
        : h("button", { className: "btn main", onclick: () => learn([word]) }, icon("check"), "Öğrendim"),
      h("button", { className: "btn", onclick: () => speak(word) }, icon("sound"), "Dinle"),
      isLearned ? h("p", {}, learnedText(word)) : boxes(word),
      h("button", { className: "btn danger", onclick: () => removeWord(word) }, "Sil")),
    h("div", { className: "info" },
      facts,
      h("section", {}, h("h3", {}, h("label", { htmlFor: "note" }, "Notun")), note)));
  $("detail").scrollTop = 0;

  fetchDetails(word).then((details) => {
    meaning.textContent = meaningText(details);
    spoken.textContent = pronunciation(details);
    const line = (items) => h("p", { lang: "en" }, items.join(", "));
    const others = contextsOf(word).slice(1);
    facts.replaceChildren(...[
      details.partsOfSpeech.length && section("Türü", h("p", {}, posText(details))),
      details.synonyms.length && section("Eş anlamlıları", line(details.synonyms)),
      details.antonyms.length && section("Zıt anlamlıları", line(details.antonyms)),
      others.length && section("Geçtiği diğer cümleler", bullets(others)),
      details.examples.length && section("Örnek cümleler", bullets(details.examples))
    ].filter(Boolean));
    if (!facts.childElementCount) facts.append(h("p", {}, "Sözlükte bu kelime için ek bilgi bulunamadı."));
  });
}

function learn(words) {
  const srs = { ...data.wordSrs };
  markLearned(words);
  showToast(words.length === 1 ? `"${words[0]}" öğrenildi` : `${words.length} kelime öğrenildi`, () => markActive(words, srs));
}

// Kelimeyi notu ve cümleleriyle siler; geri alınırsa hepsi eski yerine döner
function removeWord(word) {
  let undo = null;
  updateStorage((d) => {
    const lists = ["savedWords", "learnedWords"].map((key) => [key, d[key].indexOf(word)]).filter(([, i]) => i >= 0);
    const maps = WORD_KEYS.filter((key) => !Array.isArray(d[key]) && Object.hasOwn(d[key], word)).map((key) => [key, d[key][word]]);
    const keys = [...lists, ...maps].map(([key]) => key);
    lists.forEach(([key, i]) => d[key].splice(i, 1));
    maps.forEach(([key]) => delete d[key][word]);
    undo = () => updateStorage((now) => {
      lists.forEach(([key, i]) => { if (!now[key].includes(word)) now[key].splice(i, 0, word); });
      maps.forEach(([key, value]) => { now[key][word] = value; });
      return keys;
    });
    return keys;
  });
  showToast(`"${word}" silindi`, () => undo?.());
}

let toastTimer;
function showToast(text, undo) {
  const [label, button] = $("toast").children;
  label.textContent = text;
  button.hidden = !undo;
  button.onclick = () => { $("toast").hidden = true; undo(); };
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 6000);
}

/* ---------- Aralıklı tekrar ---------- */

let deck = [];
let knownCount = 0;

function buildDeck(all) {
  deck = data.savedWords.filter((w) => all || isDue(w)).sort((a, b) => srsOf(a).due - srsOf(b).due);
  knownCount = 0;
  renderCard();
}

function openStudy() {
  $("app").inert = true;
  $("study").hidden = false;
  buildDeck(!data.savedWords.some(isDue));
}

function closeStudy() {
  $("study").hidden = true;
  $("app").inert = false;
  $("studyBtn").focus();
}

function flip() {
  $("cardWrap").querySelector(".card")?.classList.toggle("flipped");
}

function renderDone() {
  const left = data.savedWords;
  const next = left.length ? Math.min(...left.map((w) => srsOf(w).due)) : 0;
  $("cardWrap").replaceChildren(h("div", { className: "done" },
    h("h2", {}, "Bugünlük bitti"),
    h("p", {}, left.length ? `Sıradaki tekrar ${dueText(next)}.` : "Çalışılacak kelime kalmadı."),
    left.length ? h("button", { className: "btn", onclick: () => buildDeck(true) }, "Beklemeden tekrar et") : null));
}

function renderCard() {
  const total = deck.length + knownCount;
  $("studyProgress").style.width = `${total ? (knownCount / total) * 100 : 0}%`;
  $("answers").hidden = $("shuffleBtn").hidden = deck.length === 0;
  if (deck.length === 0) {
    $("studyStatus").textContent = `${knownCount} bildin`;
    renderDone();
    return;
  }

  const word = deck[0];
  $("studyStatus").textContent = `${knownCount} bildin, ${deck.length} kaldı. Kutu ${srsOf(word).box + 1}/${SRS_INTERVAL_DAYS.length}`;

  // Her kart yeni öğedir; geç gelen yanıt başka bir kartın arkasını değiştiremez
  const answer = h("div", { className: "big" }, "…");
  $("cardWrap").replaceChildren(h("div", { className: "card", onclick: flip },
    h("div", { className: "face" }, h("div", { className: "big", lang: "en" }, word), caption(word, false)),
    h("div", { className: "face back" }, answer)));

  fetchDetails(word).then((details) => {
    const small = (text, lang = "tr") => (text ? h("small", { lang }, text) : "");
    answer.replaceChildren(...[
      meaningText(details),
      small([pronunciation(details), posText(details)].filter(Boolean).join("   ")),
      small(details.examples[0], "en"),
      small(noteOf(word) && `Notun: ${noteOf(word)}`)
    ].filter(Boolean));
  });
}

// Bildim: bir üst kutu, son kutudan sonra öğrenildi. Bilemedim: ilk kutu, destenin sonunda yeniden sorulur.
function answerCard(known) {
  const word = deck.shift();
  if (!word) return;
  if (!known) {
    setSrs(word, { box: 0, due: Date.now() });
    deck.push(word);
  } else {
    knownCount++;
    const box = srsOf(word).box + 1;
    if (box >= SRS_INTERVAL_DAYS.length) {
      data.savedWords = data.savedWords.filter((w) => w !== word);
      markLearned([word]);
    } else {
      setSrs(word, { box, due: Date.now() + SRS_INTERVAL_DAYS[box] * DAY_MS });
    }
  }
  renderCard();
}

$("studyBtn").addEventListener("click", openStudy);
$("studyExit").addEventListener("click", closeStudy);
$("shuffleBtn").addEventListener("click", () => {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  renderCard();
});
$("flipBtn").addEventListener("click", flip);
$("againBtn").addEventListener("click", () => answerCard(false));
$("knowBtn").addEventListener("click", () => answerCard(true));

document.addEventListener("keydown", (e) => {
  if ($("study").hidden || e.repeat) return;
  if (e.key === "Escape") closeStudy();
  if (deck.length === 0) return;
  if (e.key === "ArrowRight") answerCard(true);
  if (e.key === "ArrowLeft") answerCard(false);
  // Odaktaki başka bir düğme boşlukla kendi işini yapsın
  if (e.key === " " && (e.target.tagName !== "BUTTON" || e.target === $("flipBtn"))) {
    e.preventDefault();
    flip();
  }
});

/* ---------- Karşılama ve onay ---------- */

function showWelcome(open) {
  if (open === !$("welcome").hidden) return;
  $("welcome").hidden = !open;
  $("app").inert = open;
  if (open) $("study").hidden = true;
  // Onaydan önce istenemeyen anlamlar şimdi getirilsin
  shownDetail = "";
}

$("acceptBtn").addEventListener("click", () => chrome.storage.local.set({ consent: true }));
$("revokeBtn").addEventListener("click", () => chrome.storage.local.set({ consent: false }));

/* ---------- Ayarlar ---------- */

function showSettings(open) {
  $("settings").hidden = !open;
  $("detail").hidden = open;
  $("settingsBtn").setAttribute("aria-pressed", open);
  if (open) renderSettings();
}

function renderSettings() {
  $("setHoverPause").checked = settings.hoverPause;
  $("setDualSubs").checked = dualEnabled;
  $("setTargetLang").value = settings.targetLang;
  $("setLearnedDays").value = settings.learnedDays;
  $("stats").replaceChildren(...[
    ["Çalışılan", data.savedWords.length],
    ["Bugün tekrar", data.savedWords.filter(isDue).length],
    ["İlerleyen", data.savedWords.filter((w) => srsOf(w).box >= 2).length],
    ["Öğrenilen", $("learnedCount").textContent]
  ].map(([title, value]) => h("div", {}, h("dt", {}, title), h("dd", {}, String(value)))));
}

function saveSettings() {
  settings = getSettings({
    hoverPause: $("setHoverPause").checked,
    targetLang: $("setTargetLang").value,
    learnedDays: parseInt($("setLearnedDays").value, 10)
  });
  $("setLearnedDays").value = settings.learnedDays;
  chrome.storage.local.set({ settings });
}

$("setTargetLang").append(...Object.entries(LANGUAGES).map(([value, name]) => h("option", { value }, name)));
["setHoverPause", "setTargetLang", "setLearnedDays"].forEach((id) => $(id).addEventListener("change", saveSettings));
$("setDualSubs").addEventListener("change", (e) => chrome.storage.local.set({ dualSubtitlesEnabled: e.target.checked }));
$("settingsBtn").addEventListener("click", () => showSettings($("settings").hidden));

$("backupBtn").addEventListener("click", async () => {
  const createdAt = new Date().toISOString();
  // Onay kişiye ve cihaza aittir, yedekle taşınmaz
  const { consent, ...stored } = await chrome.storage.local.get(null);
  const backup = { app: "Cimbiz", version: 1, createdAt, data: stored };
  downloadFile(JSON.stringify(backup, null, 2), `cimbiz-yedek-${createdAt.slice(0, 10)}.json`, "application/json");
});

$("restoreBtn").addEventListener("click", () => $("restoreInput").click());
$("restoreInput").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  let backup = null;
  try {
    backup = JSON.parse(await file.text());
  } catch {
    // Aşağıdaki denetim geçersiz dosyayı bildirir
  }
  e.target.value = "";
  const stored = ["Cimbiz", "KelimeKaydedici"].includes(backup?.app) ? backup.data : null; // ikincisi eski adı
  if (!stored || typeof stored !== "object" || !Array.isArray(stored.savedWords || [])) {
    alert("Bu dosya bir Cımbız yedeği değil.");
    return;
  }
  delete stored.consent;
  const count = (stored.savedWords || []).length;
  if (!confirm(`Yedekte çalıştığın ${count} kelime var. Şu anki tüm verilerin yerine yedek yüklensin mi?`)) return;

  try {
    // Önce yaz, sonra fazlalıkları sil: yazma başarısız olursa eldeki veriler kaybolmaz
    const oldKeys = Object.keys(await chrome.storage.local.get(null));
    await chrome.storage.local.set(stored);
    const extra = oldKeys.filter((key) => key !== "consent" && !(key in stored));
    if (extra.length) await chrome.storage.local.remove(extra);
    await load();
    renderList();
    renderSettings();
    showToast("Yedek geri yüklendi");
  } catch (err) {
    console.error("Geri yükleme hatası:", err);
    alert("Yedek geri yüklenemedi.");
  }
});

/* ---------- İndirme ---------- */

let exportRun = 0;
const dialog = $("exportDialog");

$("exportBtn").addEventListener("click", () => {
  $("exportStatus").textContent = "";
  $("exportStart").disabled = false;
  dialog.showModal();
});
$("exportCancel").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () => { exportRun++; }); // Süren hazırlığı iptal et

if (!("closedBy" in HTMLDialogElement.prototype)) {
  dialog.addEventListener("click", (e) => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) dialog.close();
  });
}

$("exportForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { format, scope } = Object.fromEntries(new FormData(e.target));
  const words = [...data.savedWords];
  const details = new Map();

  // Anki kartının arkasında anlam olduğu için CSV her zaman sözlük verisi ister
  if (scope === "detailed" || format === "csv") {
    const run = ++exportRun;
    $("exportStart").disabled = true;
    for (const [i, word] of words.entries()) {
      $("exportStatus").textContent = `Ayrıntılar hazırlanıyor: ${i + 1} / ${words.length}`;
      details.set(word, await fetchDetails(word));
      // "close" olayı arka plandaki sekmede gecikebilir; pencerenin kendisine de bak
      if (run !== exportRun || !dialog.open) return;
    }
  }

  dialog.close();
  if (format === "csv") downloadFile(ankiCsv(words, details, scope), "anki_kelimeler.csv", "text/csv");
  else if (format === "txt") downloadFile(plainText(words, details), details.size ? "kelimeler-ayrintili.txt" : "kelimeler.txt", "text/plain");
  else printWords(words, details);
});

function downloadFile(content, name, type) {
  const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Bir kelimenin dolu olan alanları: [başlık, metin]
function fields(word, details) {
  return [
    ["Okunuşu", pronunciation(details)],
    ["Altyazı", contextsOf(word).join(" / ")],
    ["Türü", posText(details)],
    ["Eş anlamlıları", details.synonyms.join(", ")],
    ["Zıt anlamlıları", details.antonyms.join(", ")],
    ["Örnekler", details.examples.join(" / ")],
    ["Notun", noteOf(word)]
  ].filter(([, text]) => text);
}

function plainText(words, details) {
  if (details.size === 0) return words.join("\r\n");
  return words.map((word) => [
    `${word}: ${meaningText(details.get(word))}`,
    ...fields(word, details.get(word)).map(([title, value]) => `  ${title}: ${value}`)
  ].join("\r\n")).join("\r\n\r\n");
}

// Anki: 1. alan ön yüz, 2. alan arka yüz (HTML), 3. alan etiket
function ankiCsv(words, details, scope) {
  const html = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\r?\n/g, "<br>");
  const cell = (text) => `"${text.replace(/"/g, '""')}"`;
  const rows = words.map((word) => {
    const d = details.get(word);
    const extra = scope === "detailed"
      ? [...contextsOf(word).map((s) => `<i>${html(s)}</i>`), noteOf(word) && `Not: ${html(noteOf(word))}`]
      : [];
    const back = [`<b>${html(meaningText(d))}</b>`, d.phonetic && html(d.phonetic), ...extra].filter(Boolean).join("<br>");
    return [html(word), back, "Cimbiz"].map(cell).join(";");
  });
  return ["#separator:Semicolon", "#html:true", "#tags column:3", ...rows].join("\n");
}

function printWords(words, details) {
  const date = new Date().toLocaleDateString("tr-TR");
  $("print").replaceChildren(
    h("h2", {}, "Kelime listem"),
    h("p", { className: "sub" }, `${words.length} kelime, ${date}`),
    ...(details.size === 0
      ? [h("ul", { className: "simple" }, words.map((w) => h("li", {}, w)))]
      : words.map((word) => h("article", {},
          h("h3", {}, word, " ", h("span", {}, meaningText(details.get(word)))),
          fields(word, details.get(word)).map(([title, value]) => h("p", {}, h("b", {}, `${title}: `), value))))));
  window.print();
}

/* ---------- Başlangıç ---------- */

function setTab(next) {
  tab = next;
  selected = null;
  showSettings(false);
  renderList();
}

$("tabActive").addEventListener("click", () => setTab("active"));
$("tabLearned").addEventListener("click", () => setTab("learned"));
$("search").addEventListener("input", () => { showSettings(false); renderList(); });
$("themeBtn").addEventListener("click", toggleScheme);
$("learnAllBtn").addEventListener("click", () => learn([...data.savedWords]));

// Panelin kendi değişiklikleri ve videodan eklenen kelimeler aynı yoldan ekrana gelir.
// Kart destesi bilerek yenilenmez, yoksa çalışma sırası kaybolur.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  const next = { ...data };
  WORD_KEYS.forEach((key) => { if (key in changes) next[key] = changes[key].newValue; });
  data = readInto(next);
  if (changes.settings) settings = getSettings(changes.settings.newValue);
  if (changes.dualSubtitlesEnabled) dualEnabled = changes.dualSubtitlesEnabled.newValue !== false;
  if (changes.consent) showWelcome(changes.consent.newValue !== true);
  if (changes.settings || changes.consent || WORD_KEYS.some((key) => key !== "wordNotes" && key in changes)) renderList();
  if (!$("settings").hidden) renderSettings();
});

(async () => {
  await load();
  renderList();
  archiveExpiredLearnedWords();
})();
