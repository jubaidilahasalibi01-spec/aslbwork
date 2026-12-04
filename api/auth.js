'use strict';
/*
  /api/auth  -  kode 6 digit lewat email (daftar, masuk, lupa kata sandi)
  Gratis: berjalan di Vercel + mengirim email lewat Gmail Anda (nodemailer).
  Env yang dibutuhkan (Vercel > Settings > Environment Variables):
    FIREBASE_SERVICE_ACCOUNT  isi file JSON service account (atau versi base64-nya)
    GMAIL_USER                alamat Gmail pengirim
    GMAIL_APP_PASSWORD        "App password" Gmail (16 huruf)
    CODE_SECRET               teks acak panjang (rahasia)
  Opsional: FIREBASE_API_KEY, FIREBASE_DB_URL, ALLOWED_ORIGINS, AUTH_REFERER, MAIL_FROM_NAME
*/
const crypto = require('crypto');
const https = require('https');
const admin = require('firebase-admin');
const nodemailer = require('nodemailer');

const WEB_API_KEY = process.env.FIREBASE_API_KEY || 'AIzaSyCd3OEcXD5MCjEGfbVxwX3SagmMbFF-fc0';
const DB_URL = process.env.FIREBASE_DB_URL || 'https://aslb-189b4-default-rtdb.asia-southeast1.firebasedatabase.app';
const REFERER = process.env.AUTH_REFERER || 'https://asworks.web.app/';
const ORIGINS = (process.env.ALLOWED_ORIGINS ||
  'https://asworks.web.app,https://aslb-189b4.web.app,https://aslb-189b4.firebaseapp.com,https://aslbworks.vercel.app,https://aslbwork.vercel.app')
  .split(',').map(function (s) { return s.trim(); }).filter(Boolean);

const TTL = 10 * 60 * 1000;      // kode berlaku 10 menit
const COOL = 60 * 1000;          // jeda kirim ulang 60 detik
const SEND_WIN = 60 * 60 * 1000; // jendela batas kirim
const MAX_SENDS = 5;             // maksimal 5 kode per jam per akun
const MAX_TRIES = 5;             // salah 5x, kode hangus
const PURPOSES = ['reg', 'login', 'rst'];
const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function HttpErr(status, message, extra) {
  const e = new Error(message); e.http = status; e.extra = extra || {}; return e;
}

function init() {
  if (admin.apps.length) return;
  let raw = process.env.FIREBASE_SERVICE_ACCOUNT || '';
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT belum diisi');
  raw = raw.trim();
  if (raw[0] !== '{') raw = Buffer.from(raw, 'base64').toString('utf8');
  const sa = JSON.parse(raw);
  if (sa.private_key) sa.private_key = String(sa.private_key).replace(/\\n/g, '\n');
  admin.initializeApp({ credential: admin.credential.cert(sa), databaseURL: DB_URL });
}

function secret() {
  const s = process.env.CODE_SECRET || '';
  if (s.length < 16) throw new Error('CODE_SECRET belum diisi (minimal 16 karakter)');
  return s;
}
function hash(uid, purpose, code) {
  return crypto.createHash('sha256').update(secret() + ':' + uid + ':' + purpose + ':' + code).digest('hex');
}
function otpRef(uid) { return admin.database().ref('otp/' + uid); }

function cors(req, res) {
  const o = req.headers.origin;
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
function normEmail(v) {
  const e = str(v, 120).toLowerCase();
  if (!RE_EMAIL.test(e)) throw HttpErr(400, 'Format email tidak valid.');
  return e;
}
function checkPw(pw) {
  pw = String(pw || '');
  if (pw.length < 8 || pw.length > 100 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw))
    throw HttpErr(400, 'Kata sandi minimal 8 karakter, berisi huruf dan angka.');
  return pw;
}

async function userByEmail(email) {
  try { return await admin.auth().getUserByEmail(email); }
  catch (e) { if (e && e.code === 'auth/user-not-found') return null; throw e; }
}

function postJson(url, headers, data) {
  return new Promise(function (resolve, reject) {
    const u = new URL(url);
    const payload = JSON.stringify(data);
    const req = https.request({
      method: 'POST', hostname: u.hostname, path: u.pathname + u.search,
      headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }, headers),
      timeout: 15000
    }, function (r) {
      let buf = '';
      r.on('data', function (c) { buf += c; });
      r.on('end', function () { let j = {}; try { j = JSON.parse(buf); } catch (e) {} resolve({ status: r.statusCode, json: j }); });
    });
    req.on('timeout', function () { req.destroy(new Error('timeout')); });
    req.on('error', reject);
    req.write(payload); req.end();
  });
}

/* cek email+kata sandi lewat Firebase; mengembalikan uid atau null */
async function passwordUid(email, password) {
  const r = await postJson('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + encodeURIComponent(WEB_API_KEY),
    { Referer: REFERER }, { email: email, password: password, returnSecureToken: false });
  if (r.status === 200 && r.json && r.json.localId) return r.json.localId;
  const m = String((r.json && r.json.error && r.json.error.message) || '');
  if (/INVALID_PASSWORD|EMAIL_NOT_FOUND|INVALID_LOGIN_CREDENTIALS|INVALID_EMAIL|MISSING_PASSWORD/.test(m)) return null;
  if (/TOO_MANY_ATTEMPTS/.test(m)) throw HttpErr(429, 'Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.');
  if (/USER_DISABLED/.test(m)) throw HttpErr(403, 'Akun ini dinonaktifkan.');
  throw new Error('REST signInWithPassword: ' + (m || r.status));
}

async function mail(to, code, purpose) {
  const user = process.env.GMAIL_USER, pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) throw new Error('GMAIL_USER / GMAIL_APP_PASSWORD belum diisi');
  const tr = nodemailer.createTransport({ service: 'gmail', auth: { user: user, pass: pass } });
  const site = (process.env.MAIL_FROM_NAME || 'Portofolio Jubaidilah Asalibi').replace(/["<>\r\n]/g, '');
  const what = { reg: 'pendaftaran', login: 'masuk', rst: 'atur ulang kata sandi' }[purpose] || 'konfirmasi';
  const text = 'Kode ' + what + ' Anda di ' + site + ' adalah ' + code + '.\n\n' +
    'Kode ini berlaku 10 menit. Jangan berikan kode ini kepada siapa pun.\n' +
    'Jika Anda tidak merasa memintanya, abaikan saja email ini.\n\n' + site;
  const html = '<p style="font-family:Arial,sans-serif;font-size:15px;color:#222">Kode ' + what + ' Anda di ' + site + ':</p>' +
    '<p style="font-family:Arial,sans-serif;font-size:30px;font-weight:bold;letter-spacing:6px;color:#111">' + code + '</p>' +
    '<p style="font-family:Arial,sans-serif;font-size:13px;color:#555">Berlaku 10 menit. Jangan berikan kode ini kepada siapa pun. Jika Anda tidak merasa memintanya, abaikan saja email ini.</p>';
  await tr.sendMail({
    from: '"' + site + '" <' + user + '>',
    replyTo: user,
    to: to,
    subject: code + ' adalah kode ' + what + ' Anda',
    text: text,
    html: html
  });
}

async function sendCode(uid, email, purpose) {
  const ref = otpRef(uid);
  const r = (await ref.once('value')).val() || {};
  const now = Date.now();
  if (r.last && now - r.last < COOL) return { wait: Math.ceil((COOL - (now - r.last)) / 1000) };
  let w = r.w || 0, n = r.n || 0;
  if (!w || now - w > SEND_WIN) { w = now; n = 0; }
  if (n >= MAX_SENDS) return { limited: true };
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await ref.set({ h: hash(uid, purpose, code), p: purpose, exp: now + TTL, t: 0, last: now, w: w, n: n + 1 });
  try { await mail(email, code, purpose); }
  catch (e) { try { await ref.update({ last: 0 }); } catch (x) {} throw e; }
  return { sent: true };
}

function sendResult(res, r) {
  if (r.wait) return res.status(429).json({ error: 'Tunggu ' + r.wait + ' detik sebelum meminta kode lagi.', wait: r.wait });
  if (r.limited) return res.status(429).json({ error: 'Terlalu banyak permintaan kode. Coba lagi dalam 1 jam.' });
  return res.status(200).json({ ok: true, cool: COOL / 1000 });
}

async function consume(uid, code) {
  const ref = otpRef(uid);
  const r = (await ref.once('value')).val();
  if (!r || !r.h || !r.exp || r.exp < Date.now() || (r.t || 0) >= MAX_TRIES) return null;
  const h = hash(uid, r.p, code);
  const a = Buffer.from(h), b = Buffer.from(String(r.h));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { await ref.update({ t: (r.t || 0) + 1 }); return null; }
  await ref.remove();
  return r;
}

module.exports = async function handler(req, res) {
  const originOk = cors(req, res);
  if (req.method === 'OPTIONS') { res.status(originOk ? 204 : 403).end(); return; }
  if (req.method === 'GET') {
    res.status(200).json({ ok: true, service: 'auth', env: {
      FIREBASE_SERVICE_ACCOUNT: !!process.env.FIREBASE_SERVICE_ACCOUNT,
      GMAIL_USER: !!process.env.GMAIL_USER,
      GMAIL_APP_PASSWORD: !!process.env.GMAIL_APP_PASSWORD,
      CODE_SECRET: (process.env.CODE_SECRET || '').length >= 16
    } });
    return;
  }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Metode tidak didukung.' }); return; }
  if (!originOk) { res.status(403).json({ error: 'Asal permintaan tidak diizinkan.' }); return; }
  try {
    init();
    const b = bodyOf(req);
    const a = str(b.a, 12);

    if (a === 'reg') {
      const name = str(b.name, 60);
      if (name.length < 2) throw HttpErr(400, 'Isi nama atau perusahaan Anda (minimal 2 huruf).');
      const email = normEmail(b.email), pw = checkPw(b.password);
      let u = await userByEmail(email);
      if (u && u.emailVerified) throw HttpErr(409, 'Email ini sudah terdaftar. Silakan masuk, atau atur ulang kata sandi.');
      if (u && u.disabled) throw HttpErr(403, 'Akun ini dinonaktifkan.');
      if (u) u = await admin.auth().updateUser(u.uid, { password: pw, displayName: name });
      else u = await admin.auth().createUser({ email: email, password: pw, displayName: name, emailVerified: false });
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
      if (u && !u.disabled) { try { await sendCode(u.uid, email, 'rst'); } catch (e) { console.error('rst send', e && e.message); } }
      return res.status(200).json({ ok: true, cool: COOL / 1000 });   // selalu sama: tidak membocorkan email terdaftar
    }

    if (a === 'resend') {
      const email = normEmail(b.email);
      const u = await userByEmail(email);
      if (!u || u.disabled) return res.status(200).json({ ok: true, cool: COOL / 1000 });
      const rec = (await otpRef(u.uid).once('value')).val();
      if (!rec || PURPOSES.indexOf(rec.p) < 0) return res.status(200).json({ ok: true, cool: COOL / 1000 });
      return sendResult(res, await sendCode(u.uid, email, rec.p));
    }

    if (a === 'cfm') {
      const email = normEmail(b.email), code = str(b.code, 6);
      if (!/^\d{6}$/.test(code)) throw HttpErr(400, 'Kode harus 6 digit angka.');
      const bad = HttpErr(400, 'Kode salah atau sudah kedaluwarsa.');
      const u = await userByEmail(email);
      if (!u || u.disabled) throw bad;
      const peek = (await otpRef(u.uid).once('value')).val();
      let pw = '';
      if (peek && peek.p === 'rst') pw = checkPw(b.password);
      const rec = await consume(u.uid, code);
      if (!rec) throw bad;
      if (rec.p === 'rst') {
        await admin.auth().updateUser(u.uid, { password: pw, emailVerified: true });
        await admin.auth().revokeRefreshTokens(u.uid);
      } else if (!u.emailVerified) {
        await admin.auth().updateUser(u.uid, { emailVerified: true });
      }
      const token = await admin.auth().createCustomToken(u.uid);
      return res.status(200).json({ ok: true, token: token, p: rec.p });
    }

    throw HttpErr(400, 'Permintaan tidak dikenal.');
  } catch (e) {
    if (e && e.http) { res.status(e.http).json(Object.assign({ error: e.message }, e.extra || {})); return; }
    console.error('auth error:', e && e.message ? e.message : e);
    res.status(500).json({ error: 'Server kode sedang bermasalah. Coba lagi sebentar lagi.' });
  }
};
