importScripts("common.js");

// Altyazı metni çeviri için dışarı gönderildiğinden kullanıcı kabul etmeden hiçbir istek yapılmaz
async function hasConsent() {
  const { consent } = await chrome.storage.local.get("consent");
  return consent === true;
}

chrome.runtime.onInstalled.addListener(async () => {
  migrateData();
  // Karşılama ekranı panelin içindedir; onay verilene kadar orada açık kalır
  if (!(await hasConsent())) chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
});

chrome.runtime.onStartup.addListener(() => {
  archiveExpiredLearnedWords();
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  const actions = {
    getWordDetails: () => getWordDetails(request.word, request.lang),
    translateSentence: () => translateSentence(request.text, request.lang)
  };
  if (!Object.hasOwn(actions, request.action)) return;
  (async () => {
    sendResponse((await hasConsent()) ? await actions[request.action]() : { translation: "", failed: true, error: "consent" });
  })();
  return true;
});

// Eski sürümlerden kalan verileri yeni biçime taşır:
// kelimeler küçük harfe, bağlam cümleleri diziye çevrilir, tekrarlar birleştirilir.
function migrateData() {
  chrome.storage.local.get(["savedWords", "learnedWords", "learnedWordsMeta", "wordNotes", "wordContexts"], (r) => {
    if (chrome.runtime.lastError || !r) return;

    const saved = [];
    (r.savedWords || []).forEach(w => {
      const word = normalizeWord(w);
      if (word && !saved.includes(word)) saved.push(word);
    });

    const learned = [];
    (r.learnedWords || []).forEach(w => {
      const word = normalizeWord(w);
      if (word && !saved.includes(word) && !learned.includes(word)) learned.push(word);
    });

    const meta = {};
    Object.keys(r.learnedWordsMeta || {}).forEach(k => {
      meta[normalizeWord(k)] = r.learnedWordsMeta[k];
    });

    const notes = {};
    Object.keys(r.wordNotes || {}).forEach(k => {
      const key = normalizeWord(k);
      const note = r.wordNotes[k];
      if (!note) return;
      notes[key] = notes[key] && notes[key] !== note ? `${notes[key]}\n${note}` : note;
    });

    const contexts = {};
    Object.keys(r.wordContexts || {}).forEach(k => {
      const key = normalizeWord(k);
      toContextList(r.wordContexts[k]).reverse().forEach(s => addContext(contexts, key, s));
    });

    chrome.storage.local.set({
      savedWords: saved,
      learnedWords: learned,
      learnedWordsMeta: meta,
      wordNotes: notes,
      wordContexts: contexts
    }, () => archiveExpiredLearnedWords());
  });
}

// Aynı altyazı/kelime için tekrar istek atıp Google'ın 429 (rate-limit) engeline takılmamak için önbellek
const translationCache = new Map();
const TRANSLATION_CACHE_LIMIT = 500;
const REQUEST_TIMEOUT = 8000; // Servis yanıt vermezse beklemeyi bırak

async function translateSentence(text, lang) {
  if (!text || !text.trim()) return { translation: "" };
  const target = LANGUAGES[lang] ? lang : DEFAULT_SETTINGS.targetLang;
  const key = `${target}|${text.trim()}`;
  if (translationCache.has(key)) return { translation: translationCache.get(key) };

  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=${target}&dt=t&q=${encodeURIComponent(text.trim())}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT) });
    if (!response.ok) {
      console.warn("Çeviri isteği başarısız:", response.status);
      return { translation: "", error: response.status };
    }
    const data = await response.json();
    if (data && data[0]) {
      const translation = data[0].map(item => item && item[0] ? item[0] : "").join("");
      if (translation) {
        if (translationCache.size >= TRANSLATION_CACHE_LIMIT) {
          translationCache.delete(translationCache.keys().next().value);
        }
        translationCache.set(key, translation);
      }
      return { translation };
    }
  } catch (err) {
    console.error("Çeviri hatası:", err);
  }
  return { translation: "", error: true };
}

const IRREGULAR_FORMS = {
  went: "go", gone: "go", goes: "go", was: "be", were: "be", been: "be", is: "be", are: "be", am: "be",
  did: "do", done: "do", does: "do", had: "have", has: "have", saw: "see", seen: "see",
  took: "take", taken: "take", made: "make", said: "say", got: "get", gotten: "get",
  came: "come", knew: "know", known: "know", thought: "think", told: "tell", felt: "feel",
  left: "leave", brought: "bring", bought: "buy", caught: "catch", taught: "teach",
  found: "find", gave: "give", given: "give", kept: "keep", meant: "mean", met: "meet",
  ran: "run", sat: "sit", spoke: "speak", spoken: "speak", stood: "stand", wrote: "write",
  written: "write", ate: "eat", eaten: "eat", fell: "fall", fallen: "fall", forgot: "forget",
  forgotten: "forget", began: "begin", begun: "begin", broke: "break", broken: "break",
  chose: "choose", chosen: "choose", drove: "drive", driven: "drive", flew: "fly", flown: "fly",
  heard: "hear", held: "hold", lost: "lose", paid: "pay", sent: "send", sold: "sell",
  slept: "sleep", spent: "spend", understood: "understand", won: "win", wore: "wear", worn: "wear",
  children: "child", men: "man", women: "woman", people: "person", feet: "foot", teeth: "tooth",
  mice: "mouse", better: "good", best: "good", worse: "bad", worst: "bad"
};

// Sözlükte bulunamayan çekimli kelimeler için olası kök adayları (running -> run, cities -> city, liked -> like)
function lemmaCandidates(word) {
  const candidates = [word];
  const add = (c) => { if (c && c.length > 1 && !candidates.includes(c)) candidates.push(c); };
  // running -> run, stopped -> stop; kill/pass/stuff/buzz gibi kökler zaten çift harfle biter
  const undouble = (base) => {
    const last = base[base.length - 1];
    return (base.length > 2 && last === base[base.length - 2] && !"lsfz".includes(last)) ? base.slice(0, -1) : null;
  };

  if (IRREGULAR_FORMS[word]) add(IRREGULAR_FORMS[word]);

  if (word.endsWith("ies")) add(word.slice(0, -3) + "y");
  if (word.endsWith("ves")) { add(word.slice(0, -3) + "f"); add(word.slice(0, -3) + "fe"); }
  if (word.endsWith("s") && !word.endsWith("ss")) add(word.slice(0, -1)); // uses -> use (önce), boxes -> box (sonra)
  if (word.endsWith("es")) add(word.slice(0, -2));
  if (word.endsWith("ied")) add(word.slice(0, -3) + "y");

  [["ing", 3], ["ed", 2], ["er", 2], ["est", 3]].forEach(([suffix, len]) => {
    if (!word.endsWith(suffix) || word.length - len < 2) return;
    const base = word.slice(0, -len);
    add(undouble(base)); // running -> run, bigger -> big
    add(base + "e");     // making -> make, used -> use (base'den önce, yoksa "us" bulunur)
    add(base);           // playing -> play
  });

  return candidates.slice(0, 6);
}

async function getWordDetails(word, lang) {
  const result = {
    turkishMeaning: "",
    lemma: "",
    phonetic: "",
    audioUrl: "",
    partsOfSpeech: [],
    synonyms: [],
    antonyms: [],
    examples: []
  };

  try {
    const transRes = await translateSentence(word, lang);
    result.turkishMeaning = transRes.translation || word;
    if (!transRes.translation) result.failed = true;

    let entry = null;
    for (const candidate of lemmaCandidates(normalizeWord(word))) {
      const dictRes = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(candidate)}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT) });
      if (dictRes.ok) {
        const dictData = await dictRes.json();
        if (Array.isArray(dictData) && dictData.length > 0) {
          entry = dictData[0];
          if (candidate !== normalizeWord(word)) result.lemma = candidate;
          break;
        }
      } else if (dictRes.status !== 404) {
        break; // 429 / sunucu hatası: diğer adayları denemek boşuna istek olur
      }
    }

    if (entry) {
      const posSet = new Set();
      const synSet = new Set();
      const antSet = new Set();
      const examples = [];

      const phonetics = entry.phonetics || [];
      result.phonetic = entry.phonetic || (phonetics.find(p => p.text) || {}).text || "";
      result.audioUrl = (phonetics.find(p => p.audio) || {}).audio || "";

      if (entry.meanings) {
        entry.meanings.forEach(m => {
          if (m.partOfSpeech) posSet.add(m.partOfSpeech);
          if (m.synonyms) m.synonyms.forEach(s => synSet.add(s));
          if (m.antonyms) m.antonyms.forEach(a => antSet.add(a));
          if (m.definitions) {
            m.definitions.forEach(d => {
              if (d.example) examples.push(d.example);
              if (d.synonyms) d.synonyms.forEach(s => synSet.add(s));
              if (d.antonyms) d.antonyms.forEach(a => antSet.add(a));
            });
          }
        });
      }

      result.partsOfSpeech = Array.from(posSet);
      result.synonyms = Array.from(synSet).slice(0, 6);
      result.antonyms = Array.from(antSet).slice(0, 6);
      result.examples = examples.slice(0, 3);
    }
  } catch (err) {
    console.error("Sözlük hatası:", err);
  }

  return result;
}
