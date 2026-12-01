// SPDX-License-Identifier: MIT
/**
 * Developer-only component guide (served at <panel>/ui when UI_GUIDE=1).
 * Renders every primitive in every state so a change can be eyeballed once.
 */
import { escapeHtml as esc } from './escape.js';

const guide = document.getElementById('guide');

const section = (title, body) => `
  <section class="panel">
    <div class="panel-head"><h2>${esc(title)}</h2></div>
    <div class="stack">${body}</div>
  </section>`;

guide.innerHTML = `
  <h1>Component guide</h1>
  <p class="faint">Dev only. Toggle the theme with the browser emulation or set data-theme on &lt;html&gt;.</p>

  ${section('Buttons', `
    <div class="btn-row">
      <button class="btn primary">Primary</button>
      <button class="btn">Secondary</button>
      <button class="btn ghost">Ghost</button>
      <button class="btn danger">Danger</button>
      <button class="btn small">Small</button>
      <button class="btn icon" aria-label="Icon">◉</button>
      <button class="btn" disabled>Disabled</button>
    </div>`)}

  ${section('Fields', `
    <div class="form-grid">
      <label class="field"><span>Text</span><input type="text" value="value"><span class="help">Helper text</span></label>
      <label class="field"><span>Select</span><select><option>One</option><option>Two</option></select></label>
      <label class="field full"><span>Textarea</span><textarea>Some text</textarea></label>
      <label class="check"><input type="checkbox" checked><span>Checkbox</span></label>
    </div>`)}

  ${section('Badges and notices', `
    <div class="pill-row"><span class="badge">Neutral</span><span class="badge ok">OK</span><span class="badge warn">Warn</span><span class="badge danger">Danger</span><span class="badge info">Info</span></div>
    <div class="notice">Default notice</div>
    <div class="notice info">Info notice</div>
    <div class="notice warn">Warning notice</div>`)}

  ${section('Stats and steps', `
    <div class="cards">
      <div class="stat stat-cyan"><div class="label">Label</div><div class="value">12</div><div class="hint">hint</div></div>
      <div class="stat stat-violet"><div class="label">Label</div><div class="value">3</div><div class="hint">hint</div></div>
    </div>
    <div class="steps">
      <div class="step"><div class="n">1</div><h3>Step</h3><p>Description.</p></div>
      <div class="step"><div class="n">2</div><h3>Step</h3><p>Description.</p></div>
    </div>`)}

  ${section('Table and key/value', `
    <div class="table-wrap"><table><thead><tr><th>Name</th><th>Status</th></tr></thead>
      <tbody><tr><td>Row</td><td><span class="badge ok">On</span></td></tr></tbody></table></div>
    <div class="kv"><span class="k">Key</span><span class="v mono">value</span></div>`)}

  ${section('Code, empty state, toast', `
    <div class="code-block"><pre class="code">vless://example</pre><button class="btn small copy">Copy</button></div>
    <div class="empty"><strong>Nothing here</strong>Empty state body.</div>
    <div class="toast">Toast message</div>`)}

  ${section('Palette and dialog', `
    <div class="sheet palette"><input type="text" placeholder="Search…">
      <div class="palette-list"><button class="palette-item" aria-selected="true">Item<span class="hint">page</span></button>
      <button class="palette-item">Item<span class="hint">action</span></button></div></div>`)}
`;
