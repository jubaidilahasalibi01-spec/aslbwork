'use strict';
/*
  /api/auth  -  kode 6 digit lewat email (daftar, masuk, lupa kata sandi)
  TANPA modul tambahan: tidak perlu mengubah package.json.
  Env (Vercel > Settings > Environment Variables):
    FIREBASE_SERVICE_ACCOUNT  isi file JSON service account (atau versi base64-nya)
    GMAIL_USER                alamat Gmail pengirim
    GMAIL_APP_PASSWORD        "Sandi aplikasi" Gmail (16 huruf)
    CODE_SECRET               teks acak panjang (min. 16 karakter)
  Opsional: FIREBASE_API_KEY, FIREBASE_DB_URL, ALLOWED_ORIGINS, AUTH_REFERER, MAIL_FROM_NAME
  Cek cepat: buka  https://DOMAIN-ANDA/api/auth  di browser -> harus muncul {"ok":true,...}
*/
const crypto = require('crypto');
const https = require('https');
const tls = require('tls');

const WEB_API_KEY = process.env.FIREBASE_API_KEY || 'AIzaSyCd3OEcXD5MCjEGfbVxwX3SagmMbFF-fc0';
const DB_URL = (process.env.FIREBASE_DB_URL || 'https://aslb-189b4-default-rtdb.asia-southeast1.firebasedatabase.app').replace(/\/+$/, '');
const REFERER = process.env.AUTH_REFERER || 'https://asworks.web.app/';
const ORIGINS = (process.env.ALLOWED_ORIGINS ||
  'https://asworks.web.app,https://aslb-189b4.web.app,https://aslb-189b4.firebaseapp.com,https://aslbworks.vercel.app,https://aslbwork.vercel.app')
  .split(',').map(function (s) { return s.trim(); }).filter(Boolean);

const TTL = 10 * 60 * 1000;
const COOL = 60 * 1000;
const SEND_WIN = 60 * 60 * 1000;
const MAX_SENDS = 5;
const MAX_TRIES = 5;
const PURPOSES = ['reg', 'login', 'rst'];
const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function HttpErr(status, message, extra) { const e = new Error(message); e.http = status; e.extra = extra || {}; return e; }

/* ---------- HTTP kecil ---------- */
function request(method, url, headers, body) {
  return new Promise(function (resolve, reject) {
    const u = new URL(url);
    const payload = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const h = Object.assign({}, headers || {});
    if (payload != null) {
      if (!h['Content-Type']) h['Content-Type'] = 'application/json';
      h['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = https.request({ method: method, hostname: u.hostname, path: u.pathname + u.search, headers: h, timeout: 15000 }, function (r) {
      let buf = '';
      r.setEncoding('utf8');
      r.on('data', function (c) { buf += c; });
      r.on('end', function () { let j = null; try { j = JSON.parse(buf); } catch (e) {} resolve({ status: r.statusCode, json: j, text: buf }); });
    });
    req.on('timeout', function () { req.destroy(new Error('timeout')); });
    req.on('error', reject);
    if (payload != null) req.write(payload);
    req.end();
  });
}

/* ---------- Service account (tanpa firebase-admin) ---------- */
let SA = null;
function sa() {
  if (SA) return SA;
  let raw = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT belum diisi');
  if (raw[0] !== '{') { try { raw = Buffer.from(raw, 'base64').toString('utf8').trim(); } catch (e) {} }
  let o = null;
  try { o = JSON.parse(raw); } catch (e) {
    /* JSON yang ditempel dengan baris baru asli di dalam private_key */
    const pk = raw.match(/"private_key"\s*:\s*"([\s\S]*?)"\s*[,}]/);
    const ce = raw.match(/"client_email"\s*:\s*"([^"]+)"/);
    const pi = raw.match(/"project_id"\s*:\s*"([^"]+)"/);
    if (pk && ce && pi) o = { private_key: pk[1].replace(/\r?\n/g, '\\n'), client_email: ce[1], project_id: pi[1] };
  }
  if (!o) throw new Error('FIREBASE_SERVICE_ACCOUNT: isi tidak bisa dibaca (harus seluruh isi file JSON)');
  if (!o.private_key || !o.client_email || !o.project_id) throw new Error('FIREBASE_SERVICE_ACCOUNT: tidak lengkap');
  o.private_key = String(o.private_key).replace(/\\n/g, '\n');
  SA = o; return SA;
}
function b64u(x) { return Buffer.from(x).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'); }
function signJwt(payload) {
  const h = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const p = b64u(JSON.stringify(payload));
  const s = crypto.createSign('RSA-SHA256').update(h + '.' + p).sign(sa().private_key);
  return h + '.' + p + '.' + b64u(s);
}
let TOK = { t: '', exp: 0 };
async function accessToken() {
  if (TOK.t && TOK.exp > Date.now() + 60000) return TOK.t;
  const now = Math.floor(Date.now() / 1000);
  const jwt = signJwt({
    iss: sa().client_email,
    scope: 'https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600
  });
  const r = await request('POST', 'https://oauth2.googleapis.com/token', { 'Content-Type': 'application/x-www-form-urlencoded' },
    'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + encodeURIComponent(jwt));
  if (r.status !== 200 || !r.json || !r.json.access_token) throw new Error('OAuth service account gagal: ' + (r.text || r.status).slice(0, 200));
  TOK = { t: r.json.access_token, exp: Date.now() + (r.json.expires_in || 3000) * 1000 };
  return TOK.t;
}
async function idt(path, body) {
  const t = await accessToken();
  const r = await request('POST', 'https://identitytoolkit.googleapis.com/v1/projects/' + encodeURIComponent(sa().project_id) + '/' + path,
    { Authorization: 'Bearer ' + t }, body);
  return r;
}
async function userByEmail(email) {
  const r = await idt('accounts:lookup', { email: [email] });
  if (r.status !== 200) throw new Error('lookup gagal: ' + (r.text || r.status).slice(0, 200));
  const u = r.json && r.json.users && r.json.users[0];
  return u ? { uid: u.localId, email: u.email, emailVerified: !!u.emailVerified, disabled: !!u.disabled } : null;
}
async function createUser(o) {
  const r = await idt('accounts', o);
  if (r.status !== 200 || !r.json || !r.json.localId) {
    if (/EMAIL_EXISTS/.test(r.text || '')) throw HttpErr(409, 'Email ini sudah terdaftar. Silakan masuk, atau atur ulang kata sandi.');
    throw new Error('createUser gagal: ' + (r.text || r.status).slice(0, 200));
  }
  return { uid: r.json.localId };
}
async function updateUser(uid, o) {
  const r = await idt('accounts:update', Object.assign({ localId: uid }, o));
  if (r.status !== 200) throw new Error('updateUser gagal: ' + (r.text || r.status).slice(0, 200));
}
function customToken(uid) {
  const now = Math.floor(Date.now() / 1000);
  return signJwt({
    iss: sa().client_email, sub: sa().client_email,
    aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    iat: now, exp: now + 3000, uid: uid
  });
}

/* ---------- Database (REST) untuk menyimpan kode ---------- */
async function dbCall(method, path, body) {
  const t = await accessToken();
  const r = await request(method, DB_URL + '/' + path + '.json?access_token=' + encodeURIComponent(t), {}, body === undefined ? null : body);
  if (r.status < 200 || r.status > 299) throw new Error('database gagal (' + r.status + '): ' + (r.text || '').slice(0, 160));
  return r.json;
}
const otpGet = function (uid) { return dbCall('GET', 'otp/' + uid); };
const otpSet = function (uid, v) { return dbCall('PUT', 'otp/' + uid, v); };
const otpUpd = function (uid, v) { return dbCall('PATCH', 'otp/' + uid, v); };
const otpDel = function (uid) { return dbCall('DELETE', 'otp/' + uid); };

/* ---------- Email lewat Gmail SMTP (tanpa nodemailer) ---------- */
function wrap64(s) { return Buffer.from(s, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'); }
function encName(s) { return /^[\x20-\x7e]*$/.test(s) ? '"' + s.replace(/["\\]/g, '') + '"' : '=?UTF-8?B?' + Buffer.from(s, 'utf8').toString('base64') + '?='; }
function buildMessage(o) {
  const b = 'b' + crypto.randomBytes(12).toString('hex');
  const dom = (o.from.split('@')[1] || 'gmail.com');
  return [
    'From: ' + encName(o.name) + ' <' + o.from + '>',
    'To: <' + o.to + '>',
    'Reply-To: <' + o.from + '>',
    'Subject: ' + o.subject,
    'Date: ' + new Date().toUTCString(),
    'Message-ID: <' + crypto.randomBytes(12).toString('hex') + '@' + dom + '>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="' + b + '"',
    '',
    '--' + b,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap64(o.text),
    '--' + b,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap64(o.html),
    '--' + b + '--',
    ''
  ].join('\r\n');
}
function smtpSend(o) {
  return new Promise(function (resolve, reject) {
    const sock = tls.connect({ host: 'smtp.gmail.com', port: 465, servername: 'smtp.gmail.com' });
    const msg = buildMessage(o);
    let buf = '', step = 0, done = false;
    const fin = function (e) { if (done) return; done = true; try { sock.destroy(); } catch (x) {} e ? reject(e) : resolve(); };
    const send = function (l) { sock.write(l + '\r\n'); };
    const plan = [
      ['220', function () { send('EHLO vercel.app'); }],
      ['250', function () { send('AUTH PLAIN ' + Buffer.from('\0' + o.from + '\0' + o.pass).toString('base64')); }],
      ['235', function () { if (o.dry) { send('QUIT'); fin(); } else send('MAIL FROM:<' + o.from + '>'); }],
      ['250', function () { send('RCPT TO:<' + o.to + '>'); }],
      ['250', function () { send('DATA'); }],
      ['354', function () { sock.write(msg + '\r\n.\r\n'); }],
      ['250', function () { send('QUIT'); fin(); }]
    ];
    sock.setTimeout(20000, function () { fin(new Error('SMTP timeout')); });
    sock.on('error', fin);
    sock.on('data', function (d) {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) > -1) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (/^\d{3}-/.test(line)) continue;
        const st = plan[step]; if (!st) return;
        if (line.slice(0, 3) !== st[0]) return fin(new Error('SMTP: ' + line.slice(0, 160)));
        step++; st[1]();
      }
    });
  });
}
async function mail(to, code, purpose) {
  const user = process.env.GMAIL_USER, pass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
  if (!user || !pass) throw new Error('GMAIL_USER / GMAIL_APP_PASSWORD belum diisi');
  const site = (process.env.MAIL_FROM_NAME || 'Portofolio Jubaidilah Asalibi').replace(/[<>\r\n]/g, '');
  const what = { reg: 'pendaftaran', login: 'masuk', rst: 'atur ulang kata sandi' }[purpose] || 'konfirmasi';
  const text = 'Kode ' + what + ' Anda di ' + site + ' adalah ' + code + '.\n\nKode ini berlaku 10 menit. Jangan berikan kode ini kepada siapa pun.\nJika Anda tidak merasa memintanya, abaikan saja email ini.\n\n' + site;
  const html = '<p style="font-family:Arial,sans-serif;font-size:15px;color:#222">Kode ' + what + ' Anda di ' + site + ':</p>' +
    '<p style="font-family:Arial,sans-serif;font-size:30px;font-weight:bold;letter-spacing:6px;color:#111">' + code + '</p>' +
    '<p style="font-family:Arial,sans-serif;font-size:13px;color:#555">Berlaku 10 menit. Jangan berikan kode ini kepada siapa pun. Jika Anda tidak merasa memintanya, abaikan saja email ini.</p>';
  await smtpSend({ from: user, pass: pass, to: to, name: site, subject: code + ' adalah kode ' + what + ' Anda', text: text, html: html });
}

/* ---------- logika kode ---------- */
function secret() {
  const s = process.env.CODE_SECRET || '';
  if (s.length < 16) throw new Error('CODE_SECRET belum diisi (minimal 16 karakter)');
  return s;
}
function hash(uid, purpose, code) { return crypto.createHash('sha256').update(secret() + ':' + uid + ':' + purpose + ':' + code).digest('hex'); }

async function sendCode(uid, email, purpose) {
  const r = (await otpGet(uid)) || {};
  const now = Date.now();
  if (r.last && now - r.last < COOL) return { wait: Math.ceil((COOL - (now - r.last)) / 1000) };
  let w = r.w || 0, n = r.n || 0;
  if (!w || now - w > SEND_WIN) { w = now; n = 0; }
  if (n >= MAX_SENDS) return { limited: true };
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await otpSet(uid, { h: hash(uid, purpose, code), p: purpose, exp: now + TTL, t: 0, last: now, w: w, n: n + 1 });
  try { await mail(email, code, purpose); }
  catch (e) { try { await otpUpd(uid, { last: 0 }); } catch (x) {} throw e; }
  return { sent: true };
}
async function consume(uid, code) {
  const r = await otpGet(uid);
  if (!r || !r.h || !r.exp || r.exp < Date.now() || (r.t || 0) >= MAX_TRIES) return null;
  const a = Buffer.from(hash(uid, r.p, code)), b = Buffer.from(String(r.h));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { await otpUpd(uid, { t: (r.t || 0) + 1 }); return null; }
  await otpDel(uid);
  return r;
}
function sendResult(res, r) {
  if (r.wait) return res.status(429).json({ error: 'Tunggu ' + r.wait + ' detik sebelum meminta kode lagi.', wait: r.wait });
  if (r.limited) return res.status(429).json({ error: 'Terlalu banyak permintaan kode. Coba lagi dalam 1 jam.' });
  return res.status(200).json({ ok: true, cool: COOL / 1000 });
}

/* cek email+kata sandi lewat Firebase; mengembalikan uid atau null */
async function passwordUid(email, password) {
  const r = await request('POST', 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + encodeURIComponent(WEB_API_KEY),
    { Referer: REFERER }, { email: email, password: password, returnSecureToken: false });
  if (r.status === 200 && r.json && r.json.localId) return r.json.localId;
  const m = String((r.json && r.json.error && r.json.error.message) || '');
  if (/INVALID_PASSWORD|EMAIL_NOT_FOUND|INVALID_LOGIN_CREDENTIALS|INVALID_EMAIL|MISSING_PASSWORD/.test(m)) return null;
  if (/TOO_MANY_ATTEMPTS/.test(m)) throw HttpErr(429, 'Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.');
  if (/USER_DISABLED/.test(m)) throw HttpErr(403, 'Akun ini dinonaktifkan.');
  throw new Error('signInWithPassword: ' + (m || r.status));
}

/* ---------- util ---------- */
function cors(req, res) {
  const o = req.headers && req.headers.origin;
  if (o && ORIGINS.indexOf(o) > -1) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  res.setHeader('Cache-Control', 'no-store');
  return !o || ORIGINS.indexOf(o) > -1;
}
function bodyOf(req) {
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  return b && typeof b === 'object' ? b : {};
}
function str(v, max) { return String(v == null ? '' : v).trim().slice(0, max); }
function normEmail(v) { const e = str(v, 120).toLowerCase(); if (!RE_EMAIL.test(e)) throw HttpErr(400, 'Format email tidak valid.'); return e; }
function checkPw(pw) {
  pw = String(pw || '');
  if (pw.length < 8 || pw.length > 100 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw HttpErr(400, 'Kata sandi minimal 8 karakter, berisi huruf dan angka.');
  return pw;
}

let LAST_TEST = 0;
async function selfTest() {
  const out = {};
  const run = async function (k, fn) { try { await fn(); out[k] = 'OK'; } catch (e) { out[k] = 'GAGAL: ' + String(e && e.message || e).slice(0, 220); } };
  await run('1_service_account', async function () { sa(); });
  await run('2_token_google', async function () { await accessToken(); });
  await run('3_akun_firebase', async function () { await userByEmail('tes-diagnosa@example.com'); });
  await run('4_database', async function () { await otpGet('tes-diagnosa'); });
  await run('5_code_secret', async function () { secret(); });
  await run('6_login_gmail', async function () {
    const user = process.env.GMAIL_USER, pass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
    if (!user || !pass) throw new Error('GMAIL_USER / GMAIL_APP_PASSWORD belum diisi');
    await smtpSend({ from: user, pass: pass, to: user, name: 'x', subject: 'x', text: 'x', html: 'x', dry: true });
  });
  return out;
}

module.exports = async function handler(req, res) {
  const originOk = cors(req, res);
  try {
    if (req.method === 'OPTIONS') { res.status(originOk ? 204 : 403).end(); return; }
    if (req.method === 'GET' && req.query && req.query.test) {
      if (Date.now() - LAST_TEST < 15000) { res.status(429).json({ error: 'Tunggu 15 detik lalu buka lagi.' }); return; }
      LAST_TEST = Date.now();
      res.status(200).json({ service: 'auth-test', hasil: await selfTest() });
      return;
    }
    if (req.method === 'GET') {
      res.status(200).json({ ok: true, service: 'auth', v: 3, env: {
        FIREBASE_SERVICE_ACCOUNT: !!process.env.FIREBASE_SERVICE_ACCOUNT,
        GMAIL_USER: !!process.env.GMAIL_USER,
        GMAIL_APP_PASSWORD: !!process.env.GMAIL_APP_PASSWORD,
        CODE_SECRET: (process.env.CODE_SECRET || '').length >= 16
      } });
      return;
    }
    if (req.method !== 'POST') { res.status(405).json({ error: 'Metode tidak didukung.' }); return; }
    if (!originOk) { res.status(403).json({ error: 'Asal permintaan tidak diizinkan.' }); return; }

    const b = bodyOf(req);
    const a = str(b.a, 12);

    if (a === 'reg') {
      const name = str(b.name, 60);
      if (name.length < 2) throw HttpErr(400, 'Isi nama atau perusahaan Anda (minimal 2 huruf).');
      const email = normEmail(b.email), pw = checkPw(b.password);
      let u = await userByEmail(email);
      if (u && u.emailVerified) throw HttpErr(409, 'Email ini sudah terdaftar. Silakan masuk, atau atur ulang kata sandi.');
      if (u && u.disabled) throw HttpErr(403, 'Akun ini dinonaktifkan.');
      if (u) await updateUser(u.uid, { password: pw, displayName: name });
      else u = await createUser({ email: email, password: pw, displayName: name, emailVerified: false });
      return sendResult(res, await sendCode(u.uid, email, 'reg'));
    }

    if (a === 'login') {
      const email = normEmail(b.email), pw = String(b.password || '').slice(0, 100);
      if (!pw) throw HttpErr(400, 'Isi kata sandi.');
      const uid = await passwordUid(email, pw);
      if (!uid) throw HttpErr(401, 'Email atau kata sandi salah.');
      return sendResult(res, await sendCode(uid, email, 'login'));
    }

    if (a === 'rst') {
      const email = normEmail(b.email);
      const u = await userByEmail(email);
      /* Email tidak terdaftar / akun nonaktif / kena batas kirim -> tetap balas "ok" (agar email orang tidak bisa ditebak).
         Tapi kalau pengiriman email GAGAL (mis. sandi aplikasi Gmail salah), jangan pura-pura berhasil: biarkan error naik
         supaya pengguna melihat pesan gagal dan kamu bisa cek /api/auth?test=1 */
      if (u && !u.disabled) { await sendCode(u.uid, email, 'rst'); }
      return res.status(200).json({ ok: true, cool: COOL / 1000 });
    }

    if (a === 'resend') {
      const email = normEmail(b.email);
      const u = await userByEmail(email);
      if (!u || u.disabled) return res.status(200).json({ ok: true, cool: COOL / 1000 });
      const rec = await otpGet(u.uid);
      if (!rec || PURPOSES.indexOf(rec.p) < 0) return res.status(200).json({ ok: true, cool: COOL / 1000 });
      return sendResult(res, await sendCode(u.uid, email, rec.p));
    }

    if (a === 'cfm') {
      const email = normEmail(b.email), code = str(b.code, 6);
      if (!/^\d{6}$/.test(code)) throw HttpErr(400, 'Kode harus 6 digit angka.');
      const bad = HttpErr(400, 'Kode salah atau sudah kedaluwarsa.');
      const u = await userByEmail(email);
      if (!u || u.disabled) throw bad;
      const peek = await otpGet(u.uid);
      let pw = '';
      if (peek && peek.p === 'rst') pw = checkPw(b.password);
      const rec = await consume(u.uid, code);
      if (!rec) throw bad;
      if (rec.p === 'rst') {
        await updateUser(u.uid, { password: pw, emailVerified: true, validSince: String(Math.floor(Date.now() / 1000)) });
      } else if (!u.emailVerified) {
        await updateUser(u.uid, { emailVerified: true });
      }
      return res.status(200).json({ ok: true, token: customToken(u.uid), p: rec.p });
    }

    throw HttpErr(400, 'Permintaan tidak dikenal.');
  } catch (e) {
    if (e && e.http) { res.status(e.http).json(Object.assign({ error: e.message }, e.extra || {})); return; }
    console.error('auth error:', e && e.message ? e.message : e);
    res.status(500).json({ error: 'Server kode belum siap atau sedang bermasalah.', detail: String(e && e.message ? e.message : e).slice(0, 200) });
  }
};
