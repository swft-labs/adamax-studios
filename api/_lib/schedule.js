// Schedule (booked sales call) — one CAPI event per GoHighLevel appointment.
//
// Two inputs meet here, keyed by appointment ID:
//   booked:<id>  the verified booking, written by the GHL appointment webhook
//   ctx:<id>     browser context (fbp, fbc, IP, user agent, consent), written
//                by /api/ev/booking when the calendar reports a completed booking
// The event is sent only once a verified booking exists. Whichever input
// arrives second triggers the send; sent:<id> is the persistent idempotency
// record, lock:<id> stops two invocations sending at the same moment.

import { config } from './config.js';
import { store, DAY } from './store.js';
import { sendEvents, userData } from './meta.js';

export const scheduleEventId = (appointmentId) => `schedule_${appointmentId}`;
export const validAppointmentId = (v) => (/^[A-Za-z0-9_-]{6,64}$/.test(String(v || '')) ? String(v) : '');

const KEEP = 400 * DAY; // idempotency + attribution records
const SEVEN_DAYS = 7 * DAY;

const keys = (id) => ({
  booked: `sched:booked:${id}`,
  ctx: `sched:ctx:${id}`,
  sent: `sched:sent:${id}`,
  lock: `sched:lock:${id}`,
  failed: `sched:failed:${id}`,
});

export async function saveBooked(id, record) {
  await store.setJson(keys(id).booked, record, KEEP);
}
export async function saveContext(id, ctx) {
  await store.setJson(keys(id).ctx, ctx, SEVEN_DAYS);
}
export const getBooked = (id) => store.getJson(keys(id).booked);
export const getContext = (id) => store.getJson(keys(id).ctx);
export const getSent = (id) => store.getJson(keys(id).sent);

function merge(primary = {}, fallback = {}) {
  const out = { ...fallback };
  for (const [k, v] of Object.entries(primary)) if (v) out[k] = v;
  return out;
}

export function buildScheduleEvent(id, booked, ctx) {
  const now = Math.floor(Date.now() / 1000);
  // Booking creation time (not the appointment's future start time).
  let eventTime = booked.createdAt || ctx?.bookedAt || booked.receivedAt || now;
  if (eventTime > now) eventTime = now;

  return {
    event_name: 'Schedule',
    event_time: eventTime,
    event_id: scheduleEventId(id),
    action_source: 'website',
    event_source_url: ctx?.eventSourceUrl || config.siteUrl() + '/',
    user_data: userData({
      hashedUser: merge(booked.user, ctx?.user),
      externalIds: [ctx?.externalId, booked.contactId || ctx?.contactId],
      fbp: ctx?.fbp,
      fbc: ctx?.fbc,
      ip: ctx?.ip,
      userAgent: ctx?.userAgent,
    }),
  };
}

/** Send the Schedule event for this appointment if it is due. Safe to call repeatedly. */
export async function processSchedule(id) {
  const k = keys(id);
  if (await store.get(k.sent)) return { status: 'duplicate' };

  const booked = await store.getJson(k.booked);
  if (!booked) return { status: 'awaiting_verified_booking' };

  if (!(await store.claim(k.lock, String(Date.now()), 60))) return { status: 'in_progress' };
  try {
    if (await store.get(k.sent)) return { status: 'duplicate' };

    const ctx = await store.getJson(k.ctx);
    if (ctx && ctx.consent === false) {
      await store.setJson(k.sent, { status: 'not_sent_opted_out', at: Date.now() }, KEEP);
      return { status: 'opted_out' };
    }

    const event = buildScheduleEvent(id, booked, ctx);
    if (Math.floor(Date.now() / 1000) - event.event_time > SEVEN_DAYS) {
      // Meta rejects events older than 7 days; this is an old appointment being updated.
      await store.setJson(k.sent, { status: 'not_sent_stale', at: Date.now() }, KEEP);
      return { status: 'stale' };
    }

    const result = await sendEvents([event]);
    if (!result.ok) {
      await store.setJson(k.failed, { at: Date.now(), error: result.error, fbtraceId: result.fbtraceId }, 30 * DAY);
      console.error(JSON.stringify({ msg: 'capi_schedule_failed', appointmentId: id, error: result.error }));
      return { status: 'error', retryable: result.retryable };
    }

    await store.setJson(
      k.sent,
      { status: 'sent', at: Date.now(), eventId: event.event_id, eventTime: event.event_time, withBrowserContext: Boolean(ctx), fbtraceId: result.fbtraceId },
      KEEP,
    );
    console.log(JSON.stringify({ msg: 'capi_schedule_sent', appointmentId: id, withBrowserContext: Boolean(ctx), testEvent: Boolean(config.testEventCode()) }));
    return { status: 'sent', withBrowserContext: Boolean(ctx) };
  } finally {
    await store.del(k.lock).catch(() => {});
  }
}
