// SPDX-License-Identifier: MIT
import { handleDoh } from '../../../packages/shared/src/doh.js';
const DEFAULT_PATH = '/dns-query';
const LEGACY_PATH = '/api/resolve';

const COVER = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Juniper Studio — design & engineering</title>
<meta name="description" content="Juniper Studio is an independent design and engineering practice.">
<style>
:root{color-scheme:light dark;--bg:#f7f7f5;--fg:#141414;--muted:#666;--line:#e3e3df;--card:#fff;--accent:#1f4fbf}
@media (prefers-color-scheme:dark){:root{--bg:#0e0f10;--fg:#eceff3;--muted:#9aa3ad;--line:#24282d;--card:#15181b;--accent:#7aa2ff}}
*{box-sizing:border-box}body{margin:0;font:16px/1.65 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;background:var(--bg);color:var(--fg)}
header{max-width:1040px;margin:0 auto;padding:28px 24px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line)}
.logo{font-weight:700;letter-spacing:-.02em;font-size:18px}.logo span{color:var(--accent)}
nav a{color:var(--muted);text-decoration:none;margin-left:22px;font-size:14px}nav a:hover{color:var(--fg)}
main{max-width:1040px;margin:0 auto;padding:72px 24px}
.hero{max-width:720px}.eyebrow{font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);margin-bottom:18px}
h1{font-size:clamp(38px,6vw,64px);line-height:1.03;letter-spacing:-.035em;margin:0 0 22px}
.lead{font-size:19px;color:var(--muted);margin:0 0 34px}
.button{display:inline-block;background:var(--fg);color:var(--bg);padding:12px 18px;border-radius:10px;text-decoration:none;font-size:14px;font-weight:600}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;margin-top:64px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:22px}
.card h3{margin:0 0 8px;font-size:16px}.card p{margin:0;color:var(--muted);font-size:14px}
footer{max-width:1040px;margin:0 auto;padding:34px 24px;border-top:1px solid var(--line);color:var(--muted);font-size:13px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
</style>
</head>
<body>
<header><div class="logo">Juniper<span>.</span></div><nav><a href="#work">Work</a><a href="#about">About</a><a href="#contact">Contact</a></nav></header>
<main>
  <section class="hero">
    <div class="eyebrow">Independent studio · est. 2019</div>
    <h1>Interfaces, systems, and the quiet details between them.</h1>
    <p class="lead">We design and build digital products for small teams who care about craft, speed, and longevity.</p>
    <a class="button" href="#contact">Start a conversation</a>
  </section>
  <section class="grid" id="work">
    <div class="card"><h3>Product design</h3><p>Research, interaction, design systems, and the hard parts of shipping.</p></div>
    <div class="card"><h3>Engineering</h3><p>TypeScript, edge infrastructure, performance, and resilient delivery.</p></div>
    <div class="card"><h3>Advisory</h3><p>Short engagements for teams that need a second pair of eyes.</p></div>
  </section>
</main>
<footer><span>© <span id="y"></span> Juniper Studio</span><span>hello@example.com</span></footer>
<script>document.getElementById('y').textContent=new Date().getFullYear()</script>
</body>
</html>`;

function dnsPath(env) {
  const value = typeof env.DNS_PATH === 'string' && env.DNS_PATH.trim() ? env.DNS_PATH.trim() : DEFAULT_PATH;
  return (value.startsWith('/') ? value : `/${value}`).replace(/\/+$/, '') || DEFAULT_PATH;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === dnsPath(env) || url.pathname === LEGACY_PATH) return handleDoh(request, url);
    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      return new Response(COVER, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'public, max-age=300',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer'
        }
      });
    }
    return new Response('Not found', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
    });
  }
};
