// POST /api/ev/booking — browser context for a booking the GHL calendar just
// reported as complete. This alone never sends a conversion: the Schedule is
// only sent once the GHL appointment webhook has verified the booking.
import { clientIp, fromOurSite, pageUrl, readJson, send, userAgent } from '../_lib/http.js';
import { hashContact, validExternalId, validFbc, validFbp } from '../_lib/meta.js';
import { getBooked, processSchedule, saveContext, validAppointmentId } from '../_lib/schedule.js';
import { store, storeConfigured, DAY } from '../_lib/store.js';

const str = (v, max = 300) => (v == null ? '' : String(v).slice(0, max));

// Internal attribution only; never sent to Meta.
function attribution(a) {
  if (!a || typeof a !== 'object') return null;
  const fields = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'landing_page', 'referrer', 'ts'];
  const out = {};
  for (const f of fields) if (a[f] != null && a[f] !== '') out[f] = f === 'ts' ? Number(a[f]) || null : str(a[f], 1000);
  return Object.keys(out).length ? out : null;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });
  if (!fromOurSite(req)) return send(res, 403, { error: 'forbidden' });

  let body;
  try {
    body = await readJson(req, 16 * 1024);
  } catch {
    return send(res, 400, { error: 'invalid_body' });
  }

  const id = validAppointmentId(body.appointment_id);
  if (!id) return send(res, 400, { error: 'invalid_appointment_id' });
  if (!storeConfigured()) return send(res, 503, { error: 'not_configured' });

  const now = Date.now();
  let ctx;
  if (body.consent === false) {
    ctx = { consent: false, receivedAt: Math.floor(now / 1000) };
  } else {
    const c = body.contact && typeof body.contact === 'object' ? body.contact : {};
    const bookedAtMs = Number(body.booked_at);
    ctx = {
      consent: true,
      receivedAt: Math.floor(now / 1000),
      // Only trusted when it is close to the time we received it.
      bookedAt: Math.abs(bookedAtMs - now) < 10 * 60 * 1000 ? Math.floor(bookedAtMs / 1000) : Math.floor(now / 1000),
      calendarId: str(body.calendar_id, 64),
      eventSourceUrl: pageUrl(body.event_source_url),
      fbp: validFbp(body.fbp),
      fbc: validFbc(body.fbc),
      externalId: validExternalId(body.external_id),
      contactId: /^[A-Za-z0-9_-]{6,64}$/.test(str(c.contact_id, 64)) ? str(c.contact_id, 64) : '',
      ip: clientIp(req),
      userAgent: userAgent(req),
      // Standard contact fields only, hashed on arrival; no form answers.
      user: hashContact({
        email: c.email,
        phone: c.phone,
        firstName: c.first_name,
        lastName: c.last_name,
        city: c.city,
        state: c.state,
        zip: c.postal_code,
        country: c.country,
      }),
    };
  }
  await saveContext(id, ctx);

  const firstTouch = attribution(body.attribution?.first);
  const lastTouch = attribution(body.attribution?.last);
  if (ctx.consent && (firstTouch || lastTouch)) {
    await store.setJson(`attr:${id}`, { first: firstTouch, last: lastTouch, calendarId: str(body.calendar_id, 64), recordedAt: now }, 400 * DAY);
  }

  // If the webhook already verified this booking, send now (idempotent).
  if (await getBooked(id)) {
    const result = await processSchedule(id);
    return send(res, 202, { status: result.status });
  }
  return send(res, 202, { status: 'context_saved' });
}
