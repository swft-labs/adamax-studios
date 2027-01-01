// Meta Conversions API: customer-information normalisation, SHA-256 hashing
// and the Graph API call (with retries). The access token never leaves this
// module and is never logged or returned.

import { createHash } from 'node:crypto';
import { config } from './config.js';

const sha256 = (value) => createHash('sha256').update(value, 'utf8').digest('hex');
const isSha256 = (value) => /^[a-f0-9]{64}$/.test(value);
const clean = (value, max = 200) => (value == null ? '' : String(value).trim().slice(0, max));
const hashed = (value) => (value ? (isSha256(value) ? value : sha256(value)) : '');

const US_STATES = {
  alabama: 'al', alaska: 'ak', arizona: 'az', arkansas: 'ar', california: 'ca', colorado: 'co',
  connecticut: 'ct', delaware: 'de', 'district of columbia': 'dc', florida: 'fl', georgia: 'ga',
  hawaii: 'hi', idaho: 'id', illinois: 'il', indiana: 'in', iowa: 'ia', kansas: 'ks', kentucky: 'ky',
  louisiana: 'la', maine: 'me', maryland: 'md', massachusetts: 'ma', michigan: 'mi', minnesota: 'mn',
  mississippi: 'ms', missouri: 'mo', montana: 'mt', nebraska: 'ne', nevada: 'nv', 'new hampshire': 'nh',
  'new jersey': 'nj', 'new mexico': 'nm', 'new york': 'ny', 'north carolina': 'nc', 'north dakota': 'nd',
  ohio: 'oh', oklahoma: 'ok', oregon: 'or', pennsylvania: 'pa', 'rhode island': 'ri',
  'south carolina': 'sc', 'south dakota': 'sd', tennessee: 'tn', texas: 'tx', utah: 'ut', vermont: 'vt',
  virginia: 'va', washington: 'wa', 'west virginia': 'wv', wisconsin: 'wi', wyoming: 'wy',
};
const COUNTRIES = { 'united states': 'us', 'united states of america': 'us', usa: 'us', 'u.s.': 'us', 'u.s.a.': 'us', 'united kingdom': 'gb', uk: 'gb', canada: 'ca', australia: 'au' };

// Normalisation rules from Meta's customer information parameters docs.
export const normalize = {
  email(v) {
    const s = clean(v, 320).toLowerCase();
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? s : '';
  },
  phone(v, country) {
    let d = clean(v, 40).replace(/\D/g, '').replace(/^00/, '');
    if (d.length === 10 && (!country || country === 'us' || country === 'ca')) d = '1' + d;
    return d.length >= 8 && d.length <= 15 ? d : '';
  },
  name(v) {
    return clean(v, 100).toLowerCase().normalize('NFC').replace(/[\s\p{P}\p{S}\d]/gu, '');
  },
  city(v) {
    return clean(v, 100).toLowerCase().normalize('NFC').replace(/[\s\p{P}\p{S}\d]/gu, '');
  },
  country(v) {
    const s = clean(v, 60).toLowerCase();
    if (/^[a-z]{2}$/.test(s)) return s;
    return COUNTRIES[s] || '';
  },
  state(v, country) {
    const s = clean(v, 60).toLowerCase();
    if (!s) return '';
    if (/^[a-z]{2}$/.test(s)) return s;
    if (!country || country === 'us') return US_STATES[s] || s.replace(/[\s\p{P}\p{S}\d]/gu, '');
    return s.replace(/[\s\p{P}\p{S}\d]/gu, '');
  },
  zip(v, country) {
    let s = clean(v, 20).toLowerCase().replace(/[\s-]/g, '');
    if ((!country || country === 'us') && /^\d{5}/.test(s)) s = s.slice(0, 5);
    return s;
  },
};

/** Raw contact fields → Meta-normalised, SHA-256 hashed fields (no raw PII kept). */
export function hashContact(contact = {}) {
  const country = normalize.country(contact.country);
  const out = {
    em: hashed(normalize.email(contact.email)),
    ph: hashed(normalize.phone(contact.phone, country)),
    fn: hashed(normalize.name(contact.firstName)),
    ln: hashed(normalize.name(contact.lastName)),
    ct: hashed(normalize.city(contact.city)),
    st: hashed(normalize.state(contact.state, country)),
    zp: hashed(normalize.zip(contact.zip, country)),
    country: hashed(country),
  };
  for (const k of Object.keys(out)) if (!out[k]) delete out[k];
  return out;
}

const FBP = /^fb\.[0-2]\.\d{10,13}\.\d{1,20}$/;
const FBC = /^fb\.[0-2]\.\d{10,13}\.[A-Za-z0-9_\-.]{10,500}$/;
export const validFbp = (v) => (FBP.test(clean(v, 100)) ? clean(v, 100) : '');
export const validFbc = (v) => (FBC.test(clean(v, 600)) ? clean(v, 600) : '');
export const validExternalId = (v) => (/^[A-Za-z0-9_-]{8,64}$/.test(clean(v, 64)) ? clean(v, 64) : '');

/**
 * Build CAPI user_data. `hashedUser` are fields from hashContact(); the rest
 * are raw identifiers Meta wants unhashed (fbp, fbc, IP, user agent).
 */
export function userData({ hashedUser = {}, externalIds = [], fbp, fbc, ip, userAgent }) {
  const ud = {};
  for (const [k, v] of Object.entries(hashedUser)) if (v) ud[k] = [v];
  const ext = [...new Set(externalIds.filter(Boolean).map((id) => hashed(String(id))))];
  if (ext.length) ud.external_id = ext;
  if (validFbp(fbp)) ud.fbp = validFbp(fbp);
  if (validFbc(fbc)) ud.fbc = validFbc(fbc);
  if (ip) ud.client_ip_address = clean(ip, 64);
  if (userAgent) ud.client_user_agent = clean(userAgent, 512);
  return ud;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Meta error codes worth retrying: 1/2 unknown/temporary, 4/17/32/613 throttling.
const RETRYABLE_META_CODES = new Set([1, 2, 4, 17, 32, 341, 613]);

/**
 * POST events to /{pixel-id}/events. Retries network errors, 5xx, 429 and
 * Meta's temporary error codes with backoff. Returns a summary without secrets.
 */
export async function sendEvents(events, { attempts = 3 } = {}) {
  const token = config.accessToken();
  if (!token) return { ok: false, retryable: false, error: 'META_CAPI_ACCESS_TOKEN is not set' };

  const url = `${config.graphBaseUrl()}/${config.graphVersion()}/${encodeURIComponent(config.pixelId())}/events`;
  const payload = { data: events, access_token: token };
  const testCode = config.testEventCode();
  if (testCode) payload.test_event_code = testCode;

  let last = { ok: false, retryable: true, error: 'not attempted' };
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && !body.error) {
        return { ok: true, status: res.status, eventsReceived: body.events_received, fbtraceId: body.fbtrace_id, attempts: i };
      }
      const code = body?.error?.code;
      const retryable = res.status >= 500 || res.status === 429 || RETRYABLE_META_CODES.has(code);
      last = {
        ok: false,
        retryable,
        status: res.status,
        error: `${code ?? res.status}: ${String(body?.error?.message || 'request failed').slice(0, 300)}`,
        fbtraceId: body?.error?.fbtrace_id,
        attempts: i,
      };
      if (!retryable) return last;
    } catch (err) {
      last = { ok: false, retryable: true, error: `network: ${String(err?.message || err).slice(0, 200)}`, attempts: i };
    }
    if (i < attempts) await sleep(400 * 3 ** (i - 1));
  }
  return last;
}
