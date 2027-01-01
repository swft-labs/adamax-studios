// End-to-end checks for the Meta Pixel + Conversions API setup. See TRACKING.md.
// Needs: tests/tracking/devserver.mjs and tls-standin.mjs running, Google Chrome,
// and playwright (npm i --no-save playwright@1). Opens visible Chrome windows:
// the Pixel does not send events from headless browsers.
import { chromium } from 'playwright';
import crypto from 'node:crypto';
const SITE = 'http://localhost:8790';
const CAL = 'XDfbRsdGvqIMZ6dmHaIG';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const j = async (u, o) => (await fetch(u, o)).json();
const graphEvents = () => j('http://127.0.0.1:8792/_events');
const kvDump = () => j('http://127.0.0.1:8791/_dump');
const reset = async () => { await fetch('http://127.0.0.1:8792/_reset'); await fetch('http://127.0.0.1:8791/_reset'); };
const results = []; const check = (name, ok, detail='') => { results.push({ name, ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  — ' + detail : '')); };
// Clicks a button inside the (stand-in) calendar iframe.
const press = async (page, id) => { const f = page.frames().find(fr => fr.url().includes('/widget/booking/')); await f.evaluate((i) => document.getElementById(i).click(), id); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// No request interception anywhere: Playwright's routing drops beacons sent
// while the page navigates, which real browsers deliver. The calendar iframe and
// facebook.com are served by a local HTTPS stand-in (host-resolver-rules).
async function newCtx(browser, { apptId = 'apptTEST0001', calId = CAL, blockPixel = false, gpc = false } = {}) {
  await fetch('https://127.0.0.1:8793/_reset');
  const ctx = await (blockPixel ? brBlocked : browser).newContext({ viewport: { width: 1280, height: 900 }, ignoreHTTPSErrors: true });
  const pixel = []; const api = [];
  if (gpc) await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true }));
  await ctx.addInitScript(({ a, c }) => { window.APPT = a; window.CAL = c; }, { a: apptId, c: calId });
  ctx.on('request', (r) => { if (r.url().startsWith(SITE + '/api/')) api.push({ url: r.url().replace(SITE, ''), body: r.postData() }); });
  const timer = setInterval(async () => { try { const h = await j('https://127.0.0.1:8793/_hits'); pixel.length = 0; pixel.push(...h); } catch {} }, 150);
  const close = ctx.close.bind(ctx); ctx.close = async () => { clearInterval(timer); await close(); };
  return { ctx, pixel, api };
}

const MAP = 'MAP api.leadconnectorhq.com:443 127.0.0.1:8793, MAP www.facebook.com:443 127.0.0.1:8793, MAP fast.wistia.com 0.0.0.0, MAP fast.wistia.net 0.0.0.0';
const launch = (extra = '') => chromium.launch({ channel: 'chrome', headless: false, args: ['--disable-blink-features=AutomationControlled', '--ignore-certificate-errors', '--host-resolver-rules=' + MAP + extra] });
const br = await launch();
const brBlocked = await launch(', MAP connect.facebook.net 0.0.0.0');

// 1. PageView dedup (browser + server share event ID), fbclid → fbc
await reset();
{
  const { ctx, pixel, api } = await newCtx(br);
  const p = await ctx.newPage();
  await p.goto(SITE + '/?utm_source=facebook&utm_campaign=test&fbclid=IwAR_testclick_123456', { waitUntil: 'load' });
  await sleep(4000);
  const pv = pixel.filter(e => e.ev === 'PageView');
  const g = (await graphEvents()).filter(e => e.body.data[0].event_name === 'PageView');
  const cookies = Object.fromEntries((await ctx.cookies()).map(c => [c.name, c.value]));
  check('PageView fired once by Pixel', pv.length === 1, JSON.stringify(pv));
  check('PageView sent once to CAPI', g.length === 1);
  const sd = g[0]?.body.data[0];
  check('PageView event IDs match (browser = server)', pv[0] && sd && pv[0].eid === sd.event_id, `${pv[0]?.eid} vs ${sd?.event_id}`);
  check('_fbc built from fbclid in Meta format', /^fb\.1\.\d{13}\.IwAR_testclick_123456$/.test(cookies._fbc || ''), cookies._fbc);
  check('CAPI PageView carries fbp, fbc, IP, UA, external_id', !!(sd?.user_data.fbp && sd.user_data.fbc === cookies._fbc && sd.user_data.client_ip_address && sd.user_data.client_user_agent && sd.user_data.external_id?.length), JSON.stringify(sd?.user_data));
  check('external_id identical in Pixel and CAPI', pv[0]?.extId && sd?.user_data.external_id?.[0] === pv[0].extId, `${pv[0]?.extId} vs ${sd?.user_data.external_id?.[0]}`);
  check('test_event_code passed through', g[0]?.body.test_event_code === 'TEST12345');
  // reload = a new legitimate page view with a new ID
  await p.reload({ waitUntil: 'load' }); await sleep(3500);
  const pv2 = pixel.filter(e => e.ev === 'PageView');
  const g2 = (await graphEvents()).filter(e => e.body.data[0].event_name === 'PageView');
  check('Reload = 1 new PageView each side, new ID', pv2.length === 2 && g2.length === 2 && pv2[0].eid !== pv2[1].eid);
  // replayed beacon is ignored server-side
  const replay = await fetch(SITE + '/api/ev/page', { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json' }, body: JSON.stringify({ event_id: pv2[1].eid }) }).then(r => r.json());
  check('Replayed PageView beacon is deduplicated by the server', replay.status === 'duplicate');
  await ctx.close();
}

// 2. Booking → Schedule (browser) + webhook → Schedule (server), same ID; refresh adds nothing
await reset();
{
  const { ctx, pixel, api } = await newCtx(br);
  const p = await ctx.newPage();
  await p.goto(SITE + '/?utm_source=facebook&utm_medium=paid&utm_campaign=jan&fbclid=IwAR_bookclick_98765', { waitUntil: 'load' });
  await sleep(3000);
  const frame = p.frameLocator('#qualify iframe');
  await press(p, 'pick');
  await sleep(800);
  check('Selecting a time fires no Schedule', pixel.filter(e => e.ev === 'Schedule').length === 0 && !api.some(a => a.url.includes('booking')));
  await Promise.all([p.waitForURL('**/pre-call-info', { timeout: 15000 }), press(p, 'book')]);
  await p.waitForLoadState('load'); await sleep(3500);
  const sched = pixel.filter(e => e.ev === 'Schedule');
  console.log('   pixel Schedule hits:', JSON.stringify(sched));
  check('Exactly one browser Schedule, ID schedule_<appointmentId>', sched.length === 1 && sched[0].eid === 'schedule_apptTEST0001');
  const kvs = await kvDump();
  const ctxRec = JSON.parse(kvs['adx:sched:ctx:apptTEST0001'] || 'null');
  check('Booking context reached the server despite the redirect', !!ctxRec && ctxRec.consent === true);
  check('Booking context holds hashed PII only', ctxRec && !JSON.stringify(ctxRec).match(/jane|doe|example\.com|5552013344|san ?diego|50k/i), JSON.stringify(ctxRec?.user));
  check('No CAPI Schedule before the verified webhook', (await graphEvents()).filter(e => e.body.data[0].event_name === 'Schedule').length === 0);
  const attr = JSON.parse(kvs['adx:attr:apptTEST0001'] || 'null');
  check('Attribution stored internally with the appointment', attr?.first?.utm_campaign === 'jan' && attr?.first?.fbclid === 'IwAR_bookclick_98765' && attr?.first?.landing_page?.includes('utm_source'), JSON.stringify(attr));

  const created = new Date(Math.floor(Date.now() / 1000) * 1000 - 120000).toISOString();
  const hook = (body, key = 'wh-test-secret-123') => fetch(SITE + '/api/ghl/appointment?key=' + key, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }));
  const payload = (appt, cal = CAL, status = 'booked') => ({ contact_id: 'contactABC123', first_name: 'Jane', last_name: "O'Doe", email: 'jane.doe@example.com', phone: '+15552013344', city: 'San Diego', state: 'CA', postal_code: '92101', country: 'US', date_created: '2025-03-01T00:00:00Z',
    calendar: { id: cal, appointmentId: appt, startTime: '2027-01-05T18:00:00Z', status, appoinmentStatus: 'confirmed', date_created: created },
    customData: {}, 'Monthly Revenue (Approximate)': '$50k-100k' });
  const r1 = await hook(payload('apptTEST0001'));
  const gs = (await graphEvents()).filter(e => e.body.data[0].event_name === 'Schedule');
  const ev = gs[0]?.body.data[0];
  check('Webhook → one CAPI Schedule', r1.status === 200 && r1.body.status === 'sent' && gs.length === 1, JSON.stringify(r1));
  check('Browser and server Schedule IDs match', ev?.event_id === 'schedule_apptTEST0001' && sched[0]?.eid === ev.event_id);
  check('event_time = booking creation time (not appointment time)', ev?.event_time === Math.floor(Date.parse(created) / 1000), String(ev?.event_time));
  const ud = ev?.user_data || {};
  check('Hashes: email/phone/name/city/state/zip/country normalised per Meta', ud.em?.[0] === sha('jane.doe@example.com') && ud.ph?.[0] === sha('15552013344') && ud.fn?.[0] === sha('jane') && ud.ln?.[0] === sha('odoe') && ud.ct?.[0] === sha('sandiego') && ud.st?.[0] === sha('ca') && ud.zp?.[0] === sha('92101') && ud.country?.[0] === sha('us'), JSON.stringify(ud));
  check('Schedule carries fbp, fbc (from fbclid), IP, UA, 2 external IDs', !!(ud.fbp && /IwAR_bookclick_98765$/.test(ud.fbc || '') && ud.client_ip_address && ud.client_user_agent && ud.external_id?.length === 2));
  check('No form answers / raw PII in the Meta payload', !JSON.stringify(gs[0]?.body).match(/50k|revenue|jane|example\.com|san diego/i));
  check('action_source website + event_source_url is the booking page', ev?.action_source === 'website' && ev?.event_source_url?.startsWith(SITE + '/?'));

  const r2 = await hook(payload('apptTEST0001'));
  const r3 = await hook(payload('apptTEST0001', CAL, 'confirmed'));
  check('Duplicate / status-change webhooks add no Schedule', r2.body.status === 'duplicate' && r3.body.status === 'duplicate' && (await graphEvents()).filter(e => e.body.data[0].event_name === 'Schedule').length === 1);

  const before = pixel.filter(e => e.ev === 'Schedule').length;
  await p.reload({ waitUntil: 'load' }); await sleep(3000);
  check('Refreshing the confirmation page fires no extra Schedule', pixel.filter(e => e.ev === 'Schedule').length === before);
  // posting the same booking context again after sending is ignored
  const again = await fetch(SITE + '/api/ev/booking', { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json' }, body: JSON.stringify({ appointment_id: 'apptTEST0001', consent: true }) }).then(r => r.json());
  check('Replayed booking context sends nothing new', again.status === 'duplicate' && (await graphEvents()).filter(e => e.body.data[0].event_name === 'Schedule').length === 1, JSON.stringify(again));

  check('Wrong webhook secret rejected', (await hook(payload('apptX000001'), 'nope')).status === 401);
  check('Follow-up calendar bookings ignored', (await hook(payload('apptX000002', 'qybQcay1gUkbe4eP8jBX'))).body.status === 'ignored_calendar');
  check('Cancelled appointments ignored', (await hook(payload('apptX000003', CAL, 'cancelled'))).body.status === 'ignored_status');
  await ctx.close();
}

// 3. Abandoned booking → zero Schedule
await reset();
{
  const { ctx, pixel, api } = await newCtx(br, { apptId: 'apptABANDON1' });
  const p = await ctx.newPage();
  await p.goto(SITE + '/', { waitUntil: 'load' }); await sleep(2500);
  await press(p, 'pick'); await sleep(1500);
  await p.close();
  check('Abandoned booking: 0 Pixel Schedule, 0 booking posts, 0 CAPI Schedule', pixel.filter(e => e.ev === 'Schedule').length === 0 && !api.some(a => a.url.includes('booking')) && (await graphEvents()).filter(e => e.body.data[0].event_name === 'Schedule').length === 0);
  await ctx.close();
}

// 4. Pixel blocked by an ad blocker → server events still sent
await reset();
{
  const { ctx, pixel } = await newCtx(br, { apptId: 'apptBLOCKED1', blockPixel: true });
  const p = await ctx.newPage();
  await p.goto(SITE + '/?fbclid=IwAR_blocked_555555', { waitUntil: 'load' }); await sleep(3500);
  const pvs = (await graphEvents()).filter(e => e.body.data[0].event_name === 'PageView');
  check('Pixel blocked: CAPI PageView still sent (with fbc, no fbp)', pixel.length === 0 && pvs.length === 1 && /IwAR_blocked_555555$/.test(pvs[0].body.data[0].user_data.fbc || '') && !pvs[0].body.data[0].user_data.fbp);
  const frame = p.frameLocator('#qualify iframe');
  await Promise.all([p.waitForURL('**/pre-call-info'), press(p, 'book')]); await sleep(1500);
  const r = await fetch(SITE + '/api/ghl/appointment?key=wh-test-secret-123', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@b.co', calendar: { id: CAL, appointmentId: 'apptBLOCKED1', status: 'booked' } }) }).then(r => r.json());
  const s = (await graphEvents()).filter(e => e.body.data[0].event_name === 'Schedule');
  check('Pixel blocked: CAPI Schedule sent with browser context', r.status === 'sent' && s.length === 1 && s[0].body.data[0].event_id === 'schedule_apptBLOCKED1' && !!s[0].body.data[0].user_data.client_user_agent);
  await ctx.close();
}

// 5. All JS blocked (no browser context at all) → webhook still sends after the wait
await reset();
{
  const t0 = Date.now();
  const r = await fetch(SITE + '/api/ghl/appointment?key=wh-test-secret-123', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'nojs@example.com', phone: '5551234567', calendar: { id: CAL, appointmentId: 'apptNOJS0001', status: 'booked' } }) }).then(r => r.json());
  const s = (await graphEvents()).filter(e => e.body.data[0].event_name === 'Schedule');
  check('No browser context: webhook sends Schedule after waiting', r.status === 'sent' && r.withBrowserContext === false && s.length === 1 && Date.now() - t0 >= 2900 && s[0].body.data[0].user_data.ph?.[0] === sha('15551234567'));
}

// 6. Webhook arrives before the browser context → one event, with context
await reset();
{
  const hookP = fetch(SITE + '/api/ghl/appointment?key=wh-test-secret-123', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'race@example.com', calendar: { id: CAL, appointmentId: 'apptRACE0001', status: 'booked' } }) }).then(r => r.json());
  await sleep(1000);
  const c = await fetch(SITE + '/api/ev/booking', { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', 'user-agent': 'RaceUA/1.0' }, body: JSON.stringify({ appointment_id: 'apptRACE0001', calendar_id: CAL, consent: true, booked_at: Date.now(), fbp: 'fb.1.1798800000000.1234567890', event_source_url: SITE + '/' }) }).then(r => r.json());
  const h = await hookP;
  const s = (await graphEvents()).filter(e => e.body.data[0].event_name === 'Schedule');
  check('Webhook-first race: exactly one Schedule, with browser fbp/UA', s.length === 1 && s[0].body.data[0].user_data.fbp === 'fb.1.1798800000000.1234567890' && s[0].body.data[0].user_data.client_user_agent === 'RaceUA/1.0', JSON.stringify({ c, h, n: s.length }));
}

// 7. GPC (opt-out) → no Pixel, no CAPI
await reset();
{
  const { ctx, pixel, api } = await newCtx(br, { apptId: 'apptGPC00001', gpc: true });
  const p = await ctx.newPage();
  await p.goto(SITE + '/', { waitUntil: 'load' }); await sleep(3000);
  const frame = p.frameLocator('#qualify iframe');
  await Promise.all([p.waitForURL('**/pre-call-info'), press(p, 'book')]); await sleep(2000);
  const r = await fetch(SITE + '/api/ghl/appointment?key=wh-test-secret-123', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'gpc@example.com', calendar: { id: CAL, appointmentId: 'apptGPC00001', status: 'booked' } }) }).then(r => r.json());
  const cookies = (await ctx.cookies()).map(c => c.name);
  check('GPC: no Pixel requests, no PageView beacon, no Meta cookies', pixel.length === 0 && !api.some(a => a.url.includes('/page')) && !cookies.some(n => ['_fbp', '_fbc', '_adx_vid'].includes(n)), JSON.stringify(cookies));
  check('GPC: verified booking is not sent to Meta', r.status === 'opted_out' && (await graphEvents()).length === 0);
  await ctx.close();
}

// 8. Retries + failure handling
await reset();
{
  await fetch('http://127.0.0.1:8792/_fail?n=2&code=500');
  const r = await fetch(SITE + '/api/ghl/appointment?key=wh-test-secret-123', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'retry@example.com', calendar: { id: CAL, appointmentId: 'apptRETRY001', status: 'booked' } }) }).then(r => r.json());
  const all = (await graphEvents());
  check('Meta 5xx twice → retried, delivered on 3rd attempt', r.status === 'sent' && all.length === 3 && all.filter(e => !e.failed).length === 1);
  await reset();
  await fetch('http://127.0.0.1:8792/_fail?n=3&code=500');
  const f = await fetch(SITE + '/api/ghl/appointment?key=wh-test-secret-123', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'fail@example.com', calendar: { id: CAL, appointmentId: 'apptFAIL0001', status: 'booked' } }) });
  const kv1 = await kvDump();
  check('Persistent failure → 503 to GHL, not marked sent', f.status === 503 && !kv1['adx:sched:sent:apptFAIL0001'] && !!kv1['adx:sched:failed:apptFAIL0001']);
  const again = await fetch(SITE + '/api/ghl/appointment?key=wh-test-secret-123', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'fail@example.com', calendar: { id: CAL, appointmentId: 'apptFAIL0001', status: 'booked' } }) }).then(r => r.json());
  check('Webhook retry after failure delivers exactly once', again.status === 'sent' && (await graphEvents()).filter(e => !e.failed).length === 1);
}

// 9. Token never exposed
{
  const TOKEN = 'EAAtestSECRETtoken9876543210';
  const files = ['/', '/assets/js/adx.js', '/pre-call-info', '/client-results', '/follow-up-booking-call-page', '/privacy'];
  let leak = false;
  for (const f of files) if ((await (await fetch(SITE + f)).text()).includes(TOKEN)) leak = true;
  const apiLog = await j(SITE + '/_api_log');
  if (apiLog.some(r => r.body.includes(TOKEN) || r.body.includes('kv-test-token'))) leak = true;
  check(`Token absent from pages, script and all ${apiLog.length} API responses`, !leak);
}

await br.close(); await brBlocked.close();
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
