// Persistent idempotency + context records in Redis (Upstash REST API).
// Works with the env vars Vercel's Upstash integration creates (KV_REST_API_*)
// or Upstash's own names (UPSTASH_REDIS_REST_*).

const creds = () => ({
  url: (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/+$/, ''),
  token: process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '',
});

export const storeConfigured = () => {
  const { url, token } = creds();
  return Boolean(url && token);
};

async function command(args, attempt = 1) {
  const { url, token } = creds();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args.map(String)),
      signal: AbortSignal.timeout(4000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) throw new Error(`store ${res.status}: ${body.error || 'request failed'}`);
    return body.result;
  } catch (err) {
    if (attempt < 2) return command(args, attempt + 1);
    throw err;
  }
}

const PREFIX = 'adx:';

export const store = {
  /** Set only if absent. Returns true when this call created the key. */
  async claim(key, value, ttlSeconds) {
    return (await command(['SET', PREFIX + key, value, 'NX', 'EX', ttlSeconds])) === 'OK';
  },
  async set(key, value, ttlSeconds) {
    await command(['SET', PREFIX + key, value, 'EX', ttlSeconds]);
  },
  async get(key) {
    return command(['GET', PREFIX + key]);
  },
  async getJson(key) {
    const raw = await command(['GET', PREFIX + key]);
    if (raw == null) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },
  async setJson(key, value, ttlSeconds) {
    await command(['SET', PREFIX + key, JSON.stringify(value), 'EX', ttlSeconds]);
  },
  async del(key) {
    await command(['DEL', PREFIX + key]);
  },
};

export const DAY = 86400;
