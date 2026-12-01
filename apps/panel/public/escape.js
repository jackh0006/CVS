// SPDX-License-Identifier: MIT
/**
 * HTML escaping for the control panel.
 *
 * Every value that reaches `innerHTML`, an attribute or a `data-*` field must
 * pass through `escapeHtml`. Kept in its own module so `tests/xss.test.js` can
 * exercise it without a DOM.
 */

const ENTITIES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;'
};

export function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"'`]/g, (character) => ENTITIES[character]);
}

/** True when a string is safe to place inside a double-quoted attribute. */
export function isSafeAttributeValue(value) {
  return typeof value === 'string' && !/["'`<>&\u0000-\u001f\u007f]/.test(value);
}

export { escapeHtml as esc };
