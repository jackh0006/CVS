// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, normalizeState } from '../packages/shared/src/schema.js';

test('CVS is the default panel identity', () => {
  assert.equal(defaultSettings().panelTitle, 'CVS');
});

test('legacy default panel identity migrates to CVS without changing state shape', () => {
  const state = normalizeState({ settings: { panelTitle: 'Northline Studio' } });
  assert.equal(state.settings.panelTitle, 'CVS');
  assert.equal(state.settings.coverHtml.includes('Northline Studio'), false);
});
