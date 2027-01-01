import { timingSafeEqual } from 'node:crypto';
import { config } from './config.js';

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  if (body === undefined) return res.end();
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

/** JSON body from Vercel's parsed req.body or the raw stream (capped). */
export async function readJson(req, limit = 32 * 1024) {
  let body;
  try {
    body = req.body;
  } catch {
    throw new Error('invalid json');
  }
  if (body !== undefined && body !== null && body !== '') {
    if (Buffer.isBuffer(body)) body = body.toString('utf8');
    if (typeof body === 'string') {
      if (body.length > limit) throw new Error('too large');
      return JSON.parse(body);
    }
    if (typeof body === 'object') return body;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

const header = (req, name) => {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v || '';
};

export function clientIp(req) {
  const forwarded = header(req, 'x-forwarded-for') || header(req, 'x-vercel-forwarded-for');
  const ip = forwarded.split(',')[0].trim() || header(req, 'x-real-ip') || req.socket?.remoteAddress || '';
  return ip.replace(/^::ffff:/, '');
}

export const userAgent = (req) => header(req, 'user-agent');

function allowedHosts() {
  const site = new URL(config.siteUrl()).host;
  return new Set([site, ...config.extraAllowedHosts(), ...config.vercelHosts(), 'localhost', '127.0.0.1']);
}

const hostOf = (value) => {
  try {
    return new URL(value).hostname;
  } catch {
    return '';
  }
};

const hostAllowed = (hostname) => {
  if (!hostname) return false;
  for (const h of allowedHosts()) if (h.split(':')[0] === hostname) return true;
  return false;
};

/** Browser endpoints only accept requests sent from our own pages. */
export function fromOurSite(req) {
  const origin = header(req, 'origin');
  if (origin) return hostAllowed(hostOf(origin));
  return hostAllowed(hostOf(header(req, 'referer')));
}

/** A page URL from the browser, kept only if it is on our site. */
export function pageUrl(value) {
  const s = String(value || '').slice(0, 1000);
  if (/^https?:\/\//.test(s) && hostAllowed(hostOf(s))) return s;
  return config.siteUrl() + '/';
}

export function queryParam(req, name) {
  try {
    return new URL(req.url, 'http://localhost').searchParams.get(name) || '';
  } catch {
    return '';
  }
}

export function secretMatches(given, expected) {
  if (!given || !expected) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}

export function webhookSecretFrom(req) {
  const auth = header(req, 'authorization');
  if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
  return header(req, 'x-webhook-secret') || queryParam(req, 'key');
}
