(function () {
  var saved = null;
  try {
    saved = localStorage.getItem("theme");
  } catch (e) {}
  var explicit = saved === "light" || saved === "dark" ? saved : null;
  var prefersLight = typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: light)").matches
    : false;
  var theme = explicit || (prefersLight ? "light" : "dark");
  document.documentElement.setAttribute("data-theme", theme);
  document.documentElement.setAttribute("data-theme-preference", explicit || "system");
})();
