// Server delle notifiche push di "Caffè?" (Cloudflare Worker, piano gratuito).
// - POST /subscribe   { group, id, sub }                  salva l'iscrizione push di un telefono
// - POST /unsubscribe { group, id }                       la cancella
// - POST /notify      { group, from, to?, title, body, tag } invia la notifica a tutti (tranne chi la manda)
// Le iscrizioni stanno in Workers KV (binding SUBS). Le chiavi VAPID sono segreti del Worker.

const ALLOWED_ORIGINS = ['https://dsaldamarco.github.io', 'http://localhost:8765'];
const APP_URL = 'https://dsaldamarco.github.io/caffe-pronto/';
const SUB_TTL = 60 * 24 * 3600; // un'iscrizione non rinnovata scade dopo 60 giorni

export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
    if (req.method !== 'POST') return json({ ok: true, service: 'caffe-push' });

    let b;
    try { b = await req.json(); } catch { return json({ error: 'json' }, 400); }
    const okId = v => typeof v === 'string' && /^[\w-]{1,64}$/.test(v);
    if (!okId(b.group)) return json({ error: 'group' }, 400);
    const path = new URL(req.url).pathname;

    if (path === '/subscribe') {
      const s = b.sub;
      if (!okId(b.id) || !s || typeof s.endpoint !== 'string' || !s.endpoint.startsWith('https://') || !s.keys?.p256dh || !s.keys?.auth)
        return json({ error: 'sub' }, 400);
      await env.SUBS.put(`g:${b.group}:${b.id}`, JSON.stringify({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }), { expirationTtl: SUB_TTL });
      return json({ ok: true });
    }
    if (path === '/unsubscribe') {
      if (!okId(b.id)) return json({ error: 'id' }, 400);
      await env.SUBS.delete(`g:${b.group}:${b.id}`);
      return json({ ok: true });
    }
    if (path === '/notify') {
      const payload = JSON.stringify({
        title: String(b.title || 'Caffè?').slice(0, 80),
        body: String(b.body || '').slice(0, 160),
        tag: String(b.tag || 'caffe').slice(0, 64),
        url: APP_URL + (b.group.startsWith('caffe-d3296ec1157bcb14') ? '' : '?g=' + b.group),
      });
      const keys = [];
      if (okId(b.to)) keys.push(`g:${b.group}:${b.to}`);
      else {
        let cursor;
        do {
          const page = await env.SUBS.list({ prefix: `g:${b.group}:`, cursor });
          keys.push(...page.keys.map(k => k.name));
          cursor = page.list_complete ? null : page.cursor;
        } while (cursor);
      }
      const targets = keys.filter(k => k !== `g:${b.group}:${b.from}`);
      const send = async key => {
        const raw = await env.SUBS.get(key);
        if (!raw) return 'missing';
        const res = await sendPush(JSON.parse(raw), payload, env);
        if (res.status === 404 || res.status === 410) await env.SUBS.delete(key); // telefono che si è disiscritto
        return res.status;
      };
      const results = await Promise.all(targets.map(k => send(k).catch(e => 'error:' + e.message)));
      return json({ ok: true, sent: results });
    }
    return json({ error: 'path' }, 404);
  },
};

// ---------- Web Push (RFC 8291 aes128gcm + VAPID RFC 8292) con WebCrypto ----------
const enc = new TextEncoder();
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const concat = (...arrs) => { const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0)); let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; } return out; };

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

export async function encryptPayload(sub, payload) {
  const uaPublic = unb64u(sub.keys.p256dh);
  const auth = unb64u(sub.keys.auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(auth, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(enc.encode(payload), new Uint8Array([2]))));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return concat(header, asPublic, cipher);
}

export async function vapidAuth(endpoint, env) {
  const aud = new URL(endpoint).origin;
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: APP_URL })));
  const pub = unb64u(env.VAPID_PUBLIC);
  const jwk = { kty: 'EC', crv: 'P-256', d: env.VAPID_PRIVATE, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)) };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${claims}`));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${env.VAPID_PUBLIC}`;
}

async function sendPush(sub, payload, env) {
  return fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'TTL': '3600',
      'Urgency': 'high',
      'Authorization': await vapidAuth(sub.endpoint, env),
    },
    body: await encryptPayload(sub, payload),
  });
}
