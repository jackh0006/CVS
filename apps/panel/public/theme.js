// SPDX-License-Identifier: MIT
/* Applied before first paint so the saved theme/effects never flash. */
(function () {
  var root = document.documentElement;
  var saved = {};
  try { saved = JSON.parse(localStorage.getItem('cvs-ui') || '{}') || {}; } catch (e) { saved = {}; }

  if (saved.theme === 'light' || saved.theme === 'dark') root.dataset.theme = saved.theme;
  // Effects: full on capable devices, light when the device hints at weakness.
  var effects = saved.effects;
  if (effects !== 'full' && effects !== 'balanced' && effects !== 'light') {
    var memory = navigator.deviceMemory || 8;
    var saveData = navigator.connection && navigator.connection.saveData;
    effects = saveData || memory <= 2 ? 'light' : memory <= 4 ? 'balanced' : 'full';
  }
  root.dataset.effects = effects;
})();
