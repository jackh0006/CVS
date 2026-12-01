// SPDX-License-Identifier: MIT
/* Applied before first paint so the saved theme/language never flashes. */
(function () {
  var root = document.documentElement;
  var saved = {};
  try { saved = JSON.parse(localStorage.getItem('cvs-ui') || '{}') || {}; } catch (e) { saved = {}; }

  if (saved.theme === 'light' || saved.theme === 'dark') root.dataset.theme = saved.theme;
  if (saved.lang === 'fa' || saved.lang === 'en') {
    root.lang = saved.lang;
    root.dir = saved.lang === 'fa' ? 'rtl' : 'ltr';
  }

  // Effects: full on capable devices, light when the device hints at weakness.
  var effects = saved.effects;
  if (effects !== 'full' && effects !== 'balanced' && effects !== 'light') {
    var memory = navigator.deviceMemory || 8;
    var saveData = navigator.connection && navigator.connection.saveData;
    effects = saveData || memory <= 2 ? 'light' : memory <= 4 ? 'balanced' : 'full';
  }
  root.dataset.effects = effects;
})();
