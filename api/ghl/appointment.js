// POST /api/ghl/appointment?key=<GHL_WEBHOOK_SECRET>
// GoHighLevel workflow webhook ("Customer Booked Appointment" trigger).
// This is the verified source of truth for Schedule conversions.
import { config } from '../_lib/config.js';
import { readJson, secretMatches, send, webhookSecretFrom } from '../_lib/http.js';
import { hashContact } from '../_lib/meta.js';
import { getContext, getSent, processSchedule, saveBooked, validAppointmentId } from '../_lib/schedule.js';
import { storeConfigured } from '../_lib/store.js';

const SKIP_STATUSES = new Set(['cancelled', 'canceled', 'noshow', 'no_show', 'no-show', 'invalid', 'deleted']);
const first = (...values) => values.find((v) => v != null && v !== '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toSeconds(value) {
  if (value == null || value === '') return 0;
  const n = typeof value === 'number' ? value : /^\d+$/.test(String(value)) ? Number(value) : Date.parse(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n > 1e12 ? n / 1000 : n);
}

/** Works with the standard workflow webhook payload and GHL's AppointmentCreate shape. */
export function parseWebhook(body) {
  const cal = body.calendar && typeof body.calendar === 'object' ? body.calendar : {};
  const appt = body.appointment && typeof body.appointment === 'object' ? body.appointment : {};
  const cd = body.customData && typeof body.customData === 'object' ? body.customData : body.custom_data || {};
  const contact = body.contact && typeof body.contact === 'object' ? body.contact : {};

  return {
    appointmentId: validAppointmentId(first(cd.appointment_id, cal.appointmentId, cal.appointment_id, appt.id, body.appointment_id, body.appointmentId)),
    calendarId: String(first(cd.calendar_id, cal.id, cal.calendarId, appt.calendarId, body.calendar_id, '') || ''),
    // GHL sends both `status` (booked/cancelled) and `appoinmentStatus` (sic; confirmed/cancelled/showed/noshow).
    statuses: [cal.status, cal.appoinmentStatus, cal.appointmentStatus, appt.appointmentStatus, appt.status, body.appointment_status]
      .filter((v) => v != null && v !== '')
      .map((v) => String(v).toLowerCase()),
    createdAt: toSeconds(first(cd.booked_at, cal.date_created, cal.dateAdded, cal.createdAt, cal.created_at, appt.dateAdded, appt.createdAt)),
    contactId: String(first(body.contact_id, body.contactId, contact.id, appt.contactId, '') || '').slice(0, 64),
    contact: {
      email: first(body.email, contact.email),
      phone: first(body.phone, contact.phone),
      firstName: first(body.first_name, body.firstName, contact.firstName, contact.first_name),
      lastName: first(body.last_name, body.lastName, contact.lastName, contact.last_name),
      city: first(body.city, contact.city),
      state: first(body.state, contact.state),
      zip: first(body.postal_code, body.postalCode, contact.postalCode, contact.postal_code),
      country: first(body.country, contact.country),
    },
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'method_not_allowed' });

  const secret = config.webhookSecret();
  if (!secret) return send(res, 503, { error: 'GHL_WEBHOOK_SECRET is not set' });
  if (!secretMatches(webhookSecretFrom(req), secret)) return send(res, 401, { error: 'unauthorized' });
  if (!storeConfigured() || !config.accessToken()) return send(res, 503, { error: 'not_configured' });

  let body;
  try {
    body = await readJson(req, 256 * 1024);
  } catch {
    return send(res, 400, { error: 'invalid_body' });
  }

  const w = parseWebhook(body);
  // Field names only (no values) so the payload shape can be checked in the logs.
  console.log(JSON.stringify({ msg: 'ghl_webhook', keys: Object.keys(body).slice(0, 60), calendarKeys: Object.keys(body.calendar || {}).slice(0, 40), appointmentId: w.appointmentId || null, calendarId: w.calendarId || null, statuses: w.statuses }));

  if (!w.appointmentId) return send(res, 422, { error: 'no_appointment_id' });
  if (!config.scheduleCalendarIds().includes(w.calendarId)) return send(res, 200, { status: 'ignored_calendar' });
  if (w.statuses.some((st) => SKIP_STATUSES.has(st))) return send(res, 200, { status: 'ignored_status' });

  // Duplicate webhooks, reschedules and later status changes land here.
  if (await getSent(w.appointmentId)) return send(res, 200, { status: 'duplicate' });

  await saveBooked(w.appointmentId, {
    calendarId: w.calendarId,
    createdAt: w.createdAt || 0,
    receivedAt: Math.floor(Date.now() / 1000),
    contactId: /^[A-Za-z0-9_-]{6,64}$/.test(w.contactId) ? w.contactId : '',
    user: hashContact(w.contact),
  });

  // The browser usually reports the booking first. If it hasn't yet, give it a
  // few seconds so fbp/fbc/IP/user agent can be included, then send anyway.
  const deadline = Date.now() + config.contextWaitMs();
  while (Date.now() < deadline && !(await getContext(w.appointmentId))) await sleep(500);

  const result = await processSchedule(w.appointmentId);
  if (result.status === 'error') return send(res, result.retryable ? 503 : 500, { status: 'error' });
  return send(res, 200, result);
}
