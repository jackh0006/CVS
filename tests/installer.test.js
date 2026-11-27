import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const text = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('installer templates retain every generated Worker-name placeholder', () => {
  assert.match(text('../apps/edge/wrangler.toml.example'), /^name = "__EDGE_NAME__"$/m);
  assert.match(text('../apps/panel/wrangler.toml.example'), /^name = "__PANEL_NAME__"$/m);
  assert.match(text('../apps/dns/wrangler.toml.example'), /^name = "__DNS_NAME__"$/m);
  assert.match(text('../apps/sessions/wrangler.toml.example'), /^name = "__HUB_NAME__"$/m);
});

test('edge and panel templates use the CVS KV binding', () => {
  assert.match(text('../apps/edge/wrangler.toml.example'), /binding = "CVS_KV"/);
  assert.match(text('../apps/panel/wrangler.toml.example'), /binding = "CVS_KV"/);
});
