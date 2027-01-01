// Server-side settings, read from environment variables at call time.
// Nothing in this folder is served to browsers: Vercel treats files under
// api/_lib as private modules, not endpoints.

const env = () => process.env;

const list = (value) =>
  String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export const config = {
  pixelId: () => env().META_PIXEL_ID || '1842327630137173',
  // Latest Graph API version at the time of writing (v27.0, Nov 2026).
  // Override with META_GRAPH_API_VERSION when Meta ships a newer one.
  graphVersion: () => env().META_GRAPH_API_VERSION || 'v27.0',
  // Only overridden by the local test harness.
  graphBaseUrl: () => env().META_GRAPH_BASE_URL || 'https://graph.facebook.com',
  accessToken: () => env().META_CAPI_ACCESS_TOKEN || '',
  testEventCode: () => env().META_TEST_EVENT_CODE || '',

  siteUrl: () => (env().SITE_URL || 'https://viral.adamaxstudios.com').replace(/\/+$/, ''),

  // GoHighLevel calendars whose bookings count as a Schedule (booked sales call).
  // Default: "Adamax Viral Clinic Growth Audit" (the calendar on the landing page).
  scheduleCalendarIds: () => list(env().META_SCHEDULE_CALENDAR_IDS || 'XDfbRsdGvqIMZ6dmHaIG'),

  webhookSecret: () => env().GHL_WEBHOOK_SECRET || '',

  // How long the booking webhook waits for the browser's booking context
  // (fbp, fbc, IP, user agent) before sending without it.
  contextWaitMs: () => {
    const n = Number(env().SCHEDULE_CONTEXT_WAIT_MS);
    return Number.isFinite(n) && n >= 0 ? Math.min(n, 20000) : 8000;
  },

  // Extra hosts allowed to post browser events (comma separated). The site
  // host, this deployment's Vercel URLs and localhost are always allowed.
  extraAllowedHosts: () => list(env().TRACKING_ALLOWED_HOSTS),
  vercelHosts: () => list([env().VERCEL_URL, env().VERCEL_BRANCH_URL, env().VERCEL_PROJECT_PRODUCTION_URL].join(',')),
};
