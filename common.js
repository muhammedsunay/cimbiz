// Content script, arka plan (service worker) ve panel arasında paylaşılan sabitler ve yardımcılar

const DEFAULT_SETTINGS = {
  hoverPause: true,   // Fare altyazının üstüne gelince videoyu durdur
  targetLang: "tr",   // Çeviri hedef dili
  learnedDays: 3      // Öğrenilen kelime kaç gün sarı vurgulansın, sonra arşive taşınsın
};

const LANGUAGES = {
  tr: "Türkçe",
  de: "Almanca",
  fr: "Fransızca",
  es: "İspanyolca",
  it: "İtalyanca",
  ru: "Rusça",
  ar: "Arapça",
  az: "Azerbaycanca"
};

// Aralıklı tekrar (Leitner) kutuları: kutu i'deki kelime SRS_INTERVAL_DAYS[i] gün sonra tekrar sorulur.
// Son kutuda da "Bildim" denirse kelime öğrenilmiş sayılır.
const SRS_INTERVAL_DAYS = [0, 1, 3, 7, 14];
const MAX_CONTEXTS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

function normalizeWord(word) {
  return String(word || "").trim().toLowerCase();
}

function getSettings(stored) {
  const settings = Object.assign({}, DEFAULT_SETTINGS, stored || {});
  const days = Number(settings.learnedDays);
  settings.learnedDays = Number.isFinite(days) ? Math.min(60, Math.max(1, Math.round(days))) : DEFAULT_SETTINGS.learnedDays;
  if (!LANGUAGES[settings.targetLang]) settings.targetLang = DEFAULT_SETTINGS.targetLang;
  return settings;
}

// Eski sürüm bağlamı tek string olarak saklıyordu, yenisi dizi tutar
function toContextList(value) {
  if (!value) return [];
  return Array.isArray(value) ? value.filter(Boolean) : [value];
}

// Cümleyi kelimenin bağlam listesinin başına ekler (en yeni önce, tekrarsız, en fazla MAX_CONTEXTS)
function addContext(contexts, word, sentence) {
  if (!sentence) return contexts;
  const list = toContextList(Object.hasOwn(contexts, word) ? contexts[word] : null).filter(s => s !== sentence);
  list.unshift(sentence);
  contexts[word] = list.slice(0, MAX_CONTEXTS);
  return contexts;
}

// Süresi dolan öğrenilen kelimeleri silmek yerine arşive taşır
function archiveExpiredLearnedWords(callback) {
  chrome.storage.local.get(["learnedWords", "learnedWordsMeta", "archivedWords", "settings"], (result) => {
    if (chrome.runtime.lastError || !result) return;
    const limit = getSettings(result.settings).learnedDays * DAY_MS;
    const meta = result.learnedWordsMeta || {};
    const archived = result.archivedWords || {};
    const now = Date.now();

    const learned = [];
    const newMeta = {};
    let changed = false;

    (result.learnedWords || []).forEach(w => {
      const word = normalizeWord(w);
      if (!word || learned.includes(word)) return;
      const time = Number(meta[word]) || now;
      if (!meta[word]) changed = true;

      if (now - time < limit) {
        learned.push(word);
        newMeta[word] = time;
      } else {
        archived[word] = time;
        changed = true;
      }
    });

    if (changed) {
      chrome.storage.local.set({ learnedWords: learned, learnedWordsMeta: newMeta, archivedWords: archived }, () => {
        if (callback) callback();
      });
    } else if (callback) {
      callback();
    }
  });
}
