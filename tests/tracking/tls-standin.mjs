// HTTPS stand-in for api.leadconnectorhq.com (fake booking widget) and
// www.facebook.com (captures Pixel hits) on :8793. Chrome is pointed here with
// --host-resolver-rules, so the test needs no request interception.
import https from 'node:https'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const DIR = path.join(os.tmpdir(), 'adx-tracking-tls');
fs.mkdirSync(DIR, { recursive: true });
if (!fs.existsSync(path.join(DIR, 'key.pem'))) execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(DIR, 'key.pem'), '-out', path.join(DIR, 'cert.pem'), '-days', '30', '-subj', '/CN=adx-test', '-addext', 'subjectAltName=DNS:api.leadconnectorhq.com,DNS:www.facebook.com'], { stdio: 'ignore' });
const SITE='http://localhost:8790', CAL='XDfbRsdGvqIMZ6dmHaIG';
const hits = [];
https.createServer({ key: fs.readFileSync(path.join(DIR, 'key.pem')), cert: fs.readFileSync(path.join(DIR, 'cert.pem')) }, (req, res) => {
  const host = req.headers.host || ''; const u = new URL(req.url, 'https://' + host);
  if (u.pathname === '/_hits') { res.setHeader('content-type','application/json'); return res.end(JSON.stringify(hits)); }
  if (u.pathname === '/_reset') { hits.length = 0; return res.end('{}'); }
  if (host.startsWith('www.facebook.com')) { let b=''; req.on('data',c=>b+=c); req.on('end',()=>{ const q = u.searchParams, pb = new URLSearchParams(b); const ev = q.get('ev')||pb.get('ev'); if (ev) hits.push({ ev, eid: q.get('eid')||pb.get('eid'), page: new URL(q.get('dl')||pb.get('dl')||'http://x/').pathname, extId: q.get('ud[external_id]')||pb.get('ud[external_id]') }); res.end(''); }); return; }
  if (host.startsWith('api.leadconnectorhq.com') && u.pathname.startsWith('/widget/booking/')) {
    const id = u.searchParams.get('appt') || 'apptTLS00001';
    res.setHeader('content-type', 'text/html');
    return res.end(`<!doctype html><button id="pick">pick</button><button id="book">book</button><script>
document.getElementById('book').onclick = function () {
  var contact = { id: 'contactABC123', email: ' Jane.Doe@Example.com ', phone: '+1 (555) 201-3344', first_name: 'Jane', last_name: "O'Doe",
    city: 'San Diego', state: 'California', postal_code: '92101-1234', country: 'US', 'Monthly Revenue (Approximate)': '$50k-100k',
    appointment: { id: window.APPT || 'apptTLS00001', calendar_id: window.CAL || '${CAL}', start_time: 'Mon, Jan 5, 2027 10:00 AM' } };
  parent.postMessage(['set-sticky-contacts', '_ud', JSON.stringify(contact), 'loc123', 'fp123'], '*');
  parent.postMessage(['msgsndr-booking-complete', { fingerprint: 'fp123', calendarId: window.CAL || '${CAL}' }], '*');
  (window.top || window).location.href = '${SITE}/pre-call-info';
};
</script>`);
  }
  res.statusCode = 404; res.end();
}).listen(8793, () => console.log('tls ready'));
