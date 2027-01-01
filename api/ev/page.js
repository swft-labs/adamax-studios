// POST /api/ev/page — server copy of the browser PageView (same event ID).
import { config } from '../_lib/config.js';
import { clientIp, fromOurSite, pageUrl, readJson, send, userAgent } from '../_lib/http.js';
import { sendEvents, userData, validExternalId } from '../_lib/meta.js';
import { store, storeConfigured, DAY } from '../_lib/store.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });
  if (!fromOurSite(req)) return send(res, 403, { error: 'forbidden' });

  let body;
  try {
    body = await readJson(req, 8 * 1024);
  } catch {
    return send(res, 400, { error: 'invalid_body' });
  }

  const eventId = String(body.event_id || '');
  if (!/^pv\.[A-Za-z0-9_-]{16,64}$/.test(eventId)) return send(res, 400, { error: 'invalid_event_id' });
  if (body.consent === false) return send(res, 204);

  if (!config.accessToken() || !storeConfigured()) return send(res, 503, { error: 'not_configured' });

  // Persistent idempotency: a retried or replayed beacon is sent once.
  const key = `pv:${eventId}`;
  if (!(await store.claim(key, '1', 2 * DAY))) return send(res, 200, { status: 'duplicate' });

  const referrer = String(body.referrer || '').slice(0, 1000);
  const event = {
    event_name: 'PageView',
    event_time: Math.floor(Date.now() / 1000),
    event_id: eventId,
    action_source: 'website',
    event_source_url: pageUrl(body.event_source_url),
    ...(/^https?:\/\//.test(referrer) ? { referrer_url: referrer } : {}),
    user_data: userData({
      externalIds: [validExternalId(body.external_id)],
      fbp: body.fbp,
      fbc: body.fbc,
      ip: clientIp(req),
      userAgent: userAgent(req),
    }),
  };

  const result = await sendEvents([event]);
  if (!result.ok) {
    await store.del(key).catch(() => {});
    console.error(JSON.stringify({ msg: 'capi_pageview_failed', error: result.error }));
    return send(res, 502, { status: 'error' });
  }
  return send(res, 200, { status: 'sent' });
}
