// Local harness: static site + /api functions (:8790), mock Upstash REST (:8791),
// mock Meta Graph API (:8792). All credentials below are fakes for local tests.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = process.argv[2] || fileURLToPath(new URL('../../', import.meta.url));
const TOKEN = 'EAAtestSECRETtoken9876543210';
Object.assign(process.env, {
  META_CAPI_ACCESS_TOKEN: TOKEN,
  KV_REST_API_URL: 'http://127.0.0.1:8791',
  KV_REST_API_TOKEN: 'kv-test-token',
  META_GRAPH_BASE_URL: 'http://127.0.0.1:8792',
  GHL_WEBHOOK_SECRET: 'wh-test-secret-123',
  SITE_URL: 'http://localhost:8790',
  SCHEDULE_CONTEXT_WAIT_MS: '3000',
  META_TEST_EVENT_CODE: 'TEST12345',
});

// ── mock Upstash ──
const kv = new Map(); // key -> {v, exp}
let kvCalls = 0;
const live = (k) => { const e = kv.get(k); if (!e) return null; if (e.exp && e.exp < Date.now()) { kv.delete(k); return null; } return e; };
http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    if (req.url === '/_dump') { res.end(JSON.stringify(Object.fromEntries([...kv].map(([k, e]) => [k, e.v])))); return; }
    if (req.url === '/_reset') { kv.clear(); res.end('{}'); return; }
    if (req.headers.authorization !== 'Bearer kv-test-token') { res.statusCode = 401; res.end('{"error":"unauthorized"}'); return; }
    kvCalls++;
    const [cmd, key, val, ...rest] = JSON.parse(b);
    let result = null;
    if (cmd === 'GET') result = live(key)?.v ?? null;
    else if (cmd === 'DEL') result = kv.delete(key) ? 1 : 0;
    else if (cmd === 'SET') {
      const nx = rest.includes('NX'); const exi = rest.indexOf('EX'); const exp = exi >= 0 ? Date.now() + Number(rest[exi + 1]) * 1000 : 0;
      if (nx && live(key)) result = null; else { kv.set(key, { v: val, exp }); result = 'OK'; }
    }
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ result }));
  });
}).listen(8791);

// ── mock Meta Graph ──
const graph = []; let failNext = 0; let failCode = 500;
http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/_events') { res.end(JSON.stringify(graph)); return; }
    if (req.url === '/_reset') { graph.length = 0; failNext = 0; res.end('{}'); return; }
    if (req.url.startsWith('/_fail')) { const u = new URL(req.url, 'http://x'); failNext = Number(u.searchParams.get('n')); failCode = Number(u.searchParams.get('code') || 500); res.end('{}'); return; }
    const body = JSON.parse(b || '{}');
    const rec = { url: req.url, at: Date.now(), body, failed: false };
    if (failNext > 0) { failNext--; rec.failed = true; graph.push(rec); res.statusCode = failCode; res.end(JSON.stringify({ error: { code: 2, message: 'temporary', fbtrace_id: 'x' } })); return; }
    graph.push(rec);
    res.end(JSON.stringify({ events_received: body.data.length, fbtrace_id: 'trace' + graph.length }));
  });
}).listen(8792);

// ── site + functions ──
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg' };
const responses = []; // API responses for token-leak check
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/_api_log') { res.end(JSON.stringify(responses)); return; }
  if (u.pathname.startsWith('/api/')) {
    const rel = u.pathname.replace(/\/+$/, '') + '.js';
    if (rel.includes('/_lib/') || rel.includes('..')) { res.statusCode = 404; return res.end(); }
    const file = path.join(ROOT, rel);
    if (!fs.existsSync(file)) { res.statusCode = 404; return res.end(); }
    const mod = await import(pathToFileURL(file).href);
    const origEnd = res.end.bind(res);
    res.end = (chunk) => { responses.push({ path: u.pathname, status: res.statusCode, body: chunk ? String(chunk) : '' }); return origEnd(chunk); };
    try { await mod.default(req, res); } catch (e) { console.error('handler error', e); if (!res.writableEnded) { res.statusCode = 500; res.end('{"error":"crash"}'); } }
    return;
  }
  let p = decodeURIComponent(u.pathname);
  let file = path.join(ROOT, p);
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.statusCode = 404; return res.end('not found'); }
  res.setHeader('content-type', TYPES[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
}).listen(8790, () => console.log('ready'));
