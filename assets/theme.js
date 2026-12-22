// Light / dark switch. Loaded in <head> so the page never flashes in the wrong colours.
// Add class="theme-toggle" to any button to make it the switch.
(function () {
  'use strict';
  var KEY = 'dx_theme';
  var root = document.documentElement;
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) { /* storage unavailable */ }
  var dark = saved ? saved === 'dark' : !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  function apply() {
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    document.querySelectorAll('.theme-toggle').forEach(function (b) {
      b.setAttribute('aria-pressed', String(dark));
      b.textContent = dark ? 'Light mode' : 'Dark mode';
    });
  }
  apply();
  window.applyTheme = apply; // call after adding a toggle button to the page
  document.addEventListener('DOMContentLoaded', apply);
  document.addEventListener('click', function (e) {
    if (!e.target.closest || !e.target.closest('.theme-toggle')) return;
    dark = !dark;
    try { localStorage.setItem(KEY, dark ? 'dark' : 'light'); } catch (err) { /* storage unavailable */ }
    apply();
  });
})();
