/*
 * Adamax Studios — Meta Pixel + Conversions API (browser side).
 * Loaded once per page from every page's <head>. See TRACKING.md.
 *
 *  - Official Meta Pixel base code, initialised once.
 *  - PageView: fired by the Pixel with a unique event ID; the same ID is sent
 *    to /api/ev/page so the server copy is deduplicated against it.
 *  - Schedule: only when the GoHighLevel calendar on this page reports a
 *    completed booking for a calendar listed in data-schedule-calendars.
 *    Event ID = "schedule_" + the GHL appointment ID, shared with the server
 *    event sent by the GHL appointment webhook.
 *  - Attribution (UTMs, fbclid, landing page, referrer) is kept first-party
 *    and sent with the booking to our server; it is never sent to Meta.
 *  - Global Privacy Control (or window.ADX_TRACKING_CONSENT = false) turns
 *    all Meta tracking off, browser and server.
 */
(function () {
  'use strict';
  if (window.__adxTracking) return;
  window.__adxTracking = true;

  var PIXEL_ID = '1842327630137173';
  var API = '/api/ev/';
  var GHL_ORIGIN = /^https:\/\/([a-z0-9-]+\.)*(leadconnectorhq\.com|msgsndr\.com)$/;
  var script = document.currentScript;
  var SCHEDULE_CALENDARS = String((script && script.getAttribute('data-schedule-calendars')) || '')
    .split(',').map(function (s) { return s.trim(); }).filter(Boolean);

  /* ── storage helpers ── */
  var ls = {
    get: function (k) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  function getCookie(name) {
    var m = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/[.$?*|{}()[\]\\/+^]/g, '\\$&') + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }
  function setCookie(name, value, days) {
    var host = location.hostname;
    var domain = /(^|\.)adamaxstudios\.com$/.test(host) ? '; domain=.adamaxstudios.com' : '';
    document.cookie = name + '=' + encodeURIComponent(value) + '; max-age=' + days * 86400 + '; path=/' + domain +
      '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
  }
  function randomHex(bytes) {
    var a = new Uint8Array(bytes);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function post(path, body) {
    var data = JSON.stringify(body);
    // sendBeacon queues the request immediately and delivers it even if the
    // page navigates away (the calendar redirects right after a booking);
    // a keepalive fetch called mid-redirect can be dropped before it starts.
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(API + path, new Blob([data], { type: 'application/json' }))) return;
    } catch (e) {}
    try {
      fetch(API + path, { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: data })
        .catch(function () {});
    } catch (e) {}
  }

  var consent = navigator.globalPrivacyControl !== true && window.ADX_TRACKING_CONSENT !== false;
  var params = new URLSearchParams(location.search);

  /* ── first-party attribution (internal only) ── */
  var ATTR_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid'];
  function captureAttribution() {
    var touch = {}, tagged = false;
    ATTR_KEYS.forEach(function (k) { var v = params.get(k); if (v) { touch[k] = v.slice(0, 300); tagged = true; } });
    var ref = document.referrer || '';
    var external = ref && ref.indexOf(location.origin) !== 0;
    touch.landing_page = (location.origin + location.pathname + location.search).slice(0, 1000);
    touch.referrer = external ? ref.slice(0, 1000) : '';
    touch.ts = Date.now();
    if (!ls.get('adx_attr_first')) ls.set('adx_attr_first', touch);
    if (tagged || external || !ls.get('adx_attr_last')) ls.set('adx_attr_last', touch);
  }

  /* ── click + browser IDs ── */
  var fbclid = params.get('fbclid');
  if (consent && fbclid && /^[A-Za-z0-9_\-.]{10,500}$/.test(fbclid)) {
    // Meta's fbc format: fb.<subdomain index>.<creation time ms>.<fbclid>. Built
    // only from a real fbclid, and kept if it already holds this click.
    var fbc = getCookie('_fbc');
    if (!fbc || fbc.split('.').slice(3).join('.') !== fbclid) setCookie('_fbc', 'fb.1.' + Date.now() + '.' + fbclid, 90);
  }
  // First-party visitor ID used as external_id. 64 hex chars, so the Pixel and
  // the server both pass it through as-is and Meta sees the same value.
  var visitorId = consent ? getCookie('_adx_vid') : '';
  if (consent && !/^[a-f0-9]{64}$/.test(visitorId)) { visitorId = randomHex(32); setCookie('_adx_vid', visitorId, 365); }

  if (consent) {
    captureAttribution();

    /* ── Meta Pixel base code (official) ── */
    !function (f, b, e, v, n, t, s) {
      if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
      if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0';
      n.queue = []; t = b.createElement(e); t.async = !0;
      t.src = v; s = b.getElementsByTagName(e)[0];
      s.parentNode.insertBefore(t, s);
    }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
    window.fbq('init', PIXEL_ID, { external_id: visitorId });

    /* ── PageView: Pixel + server, one shared event ID ── */
    var pageViewId = 'pv.' + randomHex(16);
    window.fbq('track', 'PageView', {}, { eventID: pageViewId });
    var pageViewSent = false;
    var sendPageView = function () {
      if (pageViewSent) return;
      pageViewSent = true;
      post('page', {
        event_id: pageViewId,
        event_source_url: location.href,
        referrer: document.referrer,
        fbp: getCookie('_fbp'),
        fbc: getCookie('_fbc'),
        external_id: visitorId
      });
    };
    // Wait briefly for the Pixel to set _fbp; send regardless if it is blocked.
    var waitStart = Date.now();
    (function waitForFbp() {
      if (getCookie('_fbp') || Date.now() - waitStart > 2500) return sendPageView();
      setTimeout(waitForFbp, 250);
    })();
    window.addEventListener('pagehide', sendPageView);
  }

  /* ── GoHighLevel booking detection ──
     On submit the calendar iframe posts ["set-sticky-contacts", "_ud", <json>]
     with the contact and the created appointment (appointment.id), then
     ["msgsndr-booking-complete", {calendarId}] once the booking is confirmed.
     Opening the calendar, picking a time or abandoning posts neither. */
  if (!SCHEDULE_CALENDARS.length) return;
  var lastBooking = null;

  function pickContact(o) {
    var s = function (v) { return v == null ? '' : String(v).slice(0, 200); };
    return {
      contact_id: s(o.contact_id || o.contactId || o.id),
      email: s(o.email),
      phone: s(o.phone),
      first_name: s(o.first_name || o.firstName),
      last_name: s(o.last_name || o.lastName),
      city: s(o.city),
      state: s(o.state),
      postal_code: s(o.postal_code || o.postalCode),
      country: s(o.country)
    };
  }

  function onBookingComplete(calendarId, tries) {
    if (SCHEDULE_CALENDARS.indexOf(calendarId) === -1) return;
    if (!lastBooking || Date.now() - lastBooking.ts > 10 * 60 * 1000) {
      // The appointment message normally arrives first; allow a moment.
      if (tries < 15) setTimeout(function () { onBookingComplete(calendarId, tries + 1); }, 100);
      return;
    }
    var id = lastBooking.id;
    var doneKey = 'adx_schedule_done_' + id;
    if (ls.get(doneKey)) return;
    ls.set(doneKey, Date.now());

    if (!consent) {
      post('booking', { appointment_id: id, calendar_id: calendarId, consent: false });
      return;
    }
    // The calendar redirects the page right after this, so the booking details
    // go to our server first (as a beacon, which survives the redirect), then the Pixel.
    // If the Pixel request is lost in the redirect, the server event (sent once
    // the GHL webhook verifies the booking) still records it exactly once.
    post('booking', {
      appointment_id: id,
      calendar_id: calendarId,
      consent: true,
      booked_at: Date.now(),
      event_source_url: location.href,
      fbp: getCookie('_fbp'),
      fbc: getCookie('_fbc'),
      external_id: visitorId,
      contact: lastBooking.contact,
      attribution: { first: ls.get('adx_attr_first'), last: ls.get('adx_attr_last') }
    });
    window.fbq('track', 'Schedule', {}, { eventID: 'schedule_' + id });
  }

  window.addEventListener('message', function (e) {
    if (!GHL_ORIGIN.test(e.origin)) return;
    var d = e.data;
    if (!d || typeof d.length !== 'number' || typeof d[0] !== 'string') return;
    if (d[0] === 'set-sticky-contacts' && d[1] === '_ud' && typeof d[2] === 'string') {
      try {
        var o = JSON.parse(d[2]);
        var appt = o && o.appointment;
        var apptId = appt && (appt.id || appt._id);
        if (apptId && /^[A-Za-z0-9_-]{6,64}$/.test(String(apptId))) {
          lastBooking = { id: String(apptId), contact: pickContact(o), ts: Date.now() };
        }
      } catch (err) {}
    } else if (d[0] === 'msgsndr-booking-complete') {
      onBookingComplete(String((d[1] && d[1].calendarId) || ''), 0);
    }
  });
})();
