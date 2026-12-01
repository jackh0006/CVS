// SPDX-License-Identifier: MIT
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, accept',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff'
};

export async function handleDoh(request, url, upstreamUrl = 'https://cloudflare-dns.com/dns-query') {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  try {
    if (request.method === 'GET') {
      const dns = url.searchParams.get('dns');
      if (dns) {
        if (dns.length < 16 || dns.length > 87380 || !/^[A-Za-z0-9_-]+$/.test(dns)) return new Response(null, { status: 400, headers: CORS });
        const target = new URL(upstreamUrl);
        target.searchParams.set('dns', dns);
        const upstream = await fetch(target.toString(), {
          headers: { accept: request.headers.get('accept') || 'application/dns-message' }
        });
        return new Response(upstream.body, {
          status: upstream.status,
          headers: { ...CORS, 'content-type': upstream.headers.get('content-type') || 'application/dns-message' }
        });
      }
      const name = url.searchParams.get('name');
      if (name) {
        const target = new URL(upstreamUrl);
        target.searchParams.set('name', name);
        target.searchParams.set('type', url.searchParams.get('type') || 'A');
        const upstream = await fetch(target.toString(), { headers: { accept: 'application/dns-json' } });
        return new Response(upstream.body, {
          status: upstream.status,
          headers: { ...CORS, 'content-type': upstream.headers.get('content-type') || 'application/dns-json' }
        });
      }
      return new Response('Bad request', { status: 400, headers: CORS });
    }

    if (request.method === 'POST') {
      if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/dns-message') {
        return new Response('Expected application/dns-message', { status: 415, headers: CORS });
      }
      if (Number(request.headers.get('content-length')) > 65535) return new Response(null, { status: 413, headers: CORS });
      const reader = request.body?.getReader();
      const chunks = [];
      let length = 0;
      while (reader) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 65535) {
          await reader.cancel();
          return new Response(null, { status: 413, headers: CORS });
        }
        chunks.push(value);
      }
      const body = new Blob(chunks);
      if (length < 12) return new Response('Bad request', { status: 400, headers: CORS });
      const upstream = await fetch(upstreamUrl, {
        method: 'POST',
        headers: {
          'content-type': request.headers.get('content-type') || 'application/dns-message',
          accept: request.headers.get('accept') || 'application/dns-message'
        },
        body
      });
      return new Response(upstream.body, {
        status: upstream.status,
        headers: { ...CORS, 'content-type': upstream.headers.get('content-type') || 'application/dns-message' }
      });
    }

    return new Response('Method not allowed', { status: 405, headers: CORS });
  } catch {
    return new Response('DNS upstream unavailable', { status: 502, headers: CORS });
  }
}
