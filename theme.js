// Sayfa çizilmeden önce çalışır; yanlış temanın bir an görünmesini önler
const schemeMeta = document.querySelector('meta[name="color-scheme"]');

function applyScheme() {
  schemeMeta.content = localStorage.getItem("color-scheme") ?? "light dark";
}
applyScheme();
window.addEventListener("storage", applyScheme);

function toggleScheme() {
  const system = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  const shown = localStorage.getItem("color-scheme") ?? system;
  const target = shown === "dark" ? "light" : "dark";
  if (target === system) localStorage.removeItem("color-scheme");
  else localStorage.setItem("color-scheme", target);
  applyScheme();
}

// 1.x sürümündeki tema seçimini bir kez taşı
chrome.storage.local.get(["appTheme"], ({ appTheme }) => {
  if (!appTheme) return;
  localStorage.setItem("color-scheme", appTheme);
  applyScheme();
  chrome.storage.local.remove("appTheme");
});
