const byId = (id) => document.getElementById(id);

chrome.storage.local.get(["savedWords", "wordSrs", "dualSubtitlesEnabled", "consent"], ({ savedWords = [], wordSrs = {}, dualSubtitlesEnabled = true, consent }) => {
  const due = savedWords.filter((w) => !Object.hasOwn(wordSrs, w) || wordSrs[w].due <= Date.now()).length;
  byId("count").textContent = savedWords.length;
  byId("due").textContent = due ? `${due} kelime bugün tekrar bekliyor` : savedWords.length ? "Bugünkü tekrarın tamam" : "";
  byId("dual").checked = dualSubtitlesEnabled;
  if (!consent) byId("open").textContent = "Kurulumu tamamla";

  const rows = savedWords.slice(-4).reverse().map((word) => {
    const li = document.createElement("li");
    li.textContent = word;
    return li;
  });
  if (rows.length === 0) {
    const li = document.createElement("li");
    li.className = "none";
    li.lang = "tr";
    li.textContent = "Videoda altyazıdaki bir kelimeye tıklayarak başla.";
    rows.push(li);
  }
  byId("recent").replaceChildren(...rows);
});

// Açık videolar bu değişikliği depodan anında öğrenir
byId("dual").addEventListener("change", (e) => {
  chrome.storage.local.set({ dualSubtitlesEnabled: e.target.checked });
});

byId("open").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
  window.close();
});
