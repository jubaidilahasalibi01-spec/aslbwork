/* Vercel serverless: /api/push — mengirim notifikasi FCM. Rahasia hanya di Environment Variables Vercel. */
const admin = require('firebase-admin');
const crypto = require('crypto');

const OWNER = 'jubaidilahasalibi01@gmail.com';
const ORIGINS = (process.env.PUSH_ORIGINS ||
  'https://asworks.web.app,https://asworks.firebaseapp.com,https://aswdesk.web.app,https://aswdesk.firebaseapp.com').split(',');
const PUB_URL = process.env.PUBLIC_URL || 'https://asworks.web.app/';
const ADM_URL = process.env.ADMIN_URL || 'https://aswdesk.web.app/';
const TOK = /^[A-Za-z0-9_:\-]{50,4096}$/;
const UID = /^[A-Za-z0-9_\-]{6,128}$/;

function readSA() {
  let raw = String(process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  let o;
  try { o = JSON.parse(raw); }
  catch (e) { o = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')); }
  if (o && typeof o.private_key === "string") o.private_key = o.private_key.split("\\n").join("\n");
  return o;
}
function init() {
  if (admin.apps.length) return;
  admin.initializeApp({
    credential: admin.credential.cert(readSA()),
    databaseURL: process.env.FIREBASE_DATABASE_URL || 'https://aslb-189b4-default-rtdb.asia-southeast1.firebasedatabase.app'
  });
}
function cors(req, res) {
  const o = req.headers.origin;
  if (o && ORIGINS.indexOf(o) >= 0) { res.setHeader('Access-Control-Allow-Origin', o); res.setHeader('Vary', 'Origin'); }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}
async function who(idToken) {
  if (!idToken || typeof idToken !== 'string') return null;
  try { return await admin.auth().verifyIdToken(idToken); } catch (e) { return null; }
}
const isOwner = d => !!d && String(d.email || '').toLowerCase() === OWNER && d.email_verified === true;
const hk = t => crypto.createHash('sha1').update(t).digest('hex');
const db = () => admin.database();

async function projTitles() {
  const v = (await db().ref('profile/projects').once('value')).val() || [];
  const arr = Array.isArray(v) ? v : Object.values(v);
  return arr.map(x => x && (x.t || x.title || x.name)).filter(Boolean).map(s => String(s).slice(0, 120));
}
async function sendTo(tokens, data, path) {
  tokens = Array.from(new Set(tokens)).filter(t => TOK.test(t));
  if (!tokens.length) return 0;
  const r = await admin.messaging().sendEachForMulticast({
    tokens, data, webpush: { headers: { Urgency: 'high', TTL: '86400' } }
  });
  const bad = [];
  r.responses.forEach((x, i) => {
    const c = x.error && x.error.code;
    if (!x.success && (c === 'messaging/registration-token-not-registered' || c === 'messaging/invalid-registration-token')) bad.push(tokens[i]);
  });
  await Promise.all(bad.map(t => db().ref(path + '/' + hk(t)).remove()));
  return r.successCount;
}
async function tokensAt(path) {
  const v = (await db().ref(path).once('value')).val() || {};
  return Object.values(v).map(x => x && x.t).filter(Boolean);
}
async function lastMsg(uid) {
  const s = await db().ref('chats/' + uid + '/msgs').orderByChild('ts').limitToLast(1).once('value');
  let m = null; s.forEach(c => { m = c.val(); });
  return m;
}
async function throttle(key, ms) {
  const ref = db().ref('pushMeta/last/' + key);
  const last = (await ref.once('value')).val() || 0;
  if (Date.now() - last < ms) return false;
  await ref.set(Date.now());
  return true;
}

module.exports = async (req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST saja' });
  try {
    init();
    let b = req.body || {};
    if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
    const dec = await who(b.idToken);

    /* ---- daftar perangkat ---- */
    if (b.a === 'register') {
      const token = b.token;
      if (!TOK.test(String(token || ''))) return res.status(400).json({ error: 'token tidak valid' });
      const rec = { t: token, ts: Date.now() };
      if (b.role === 'owner') {
        if (!isOwner(dec)) return res.status(403).json({ error: 'bukan pemilik' });
        await db().ref('pushTokens/owner/' + hk(token)).set(rec);
        /* patokan awal daftar proyek, supaya proyek lama tidak dianggap baru */
        const bl = db().ref('pushMeta/projTitles');
        if (!Array.isArray((await bl.once('value')).val())) await bl.set((await projTitles()).slice(-300));
      } else {
        await admin.messaging().subscribeToTopic([token], 'visitors');
        if (dec && dec.uid && UID.test(dec.uid)) await db().ref('pushTokens/users/' + dec.uid + '/' + hk(token)).set(rec);
      }
      return res.json({ ok: true });
    }

    /* ---- kirim notifikasi ---- */
    if (b.a === 'notify') {
      if (!dec) return res.status(401).json({ error: 'perlu login' });

      if (b.kind === 'project') {
        if (!isOwner(dec)) return res.status(403).json({ error: 'bukan pemilik' });
        const now = await projTitles();
        const ref = db().ref('pushMeta/projTitles');
        const prev = (await ref.once('value')).val();
        if (!Array.isArray(prev)) { await ref.set(now.slice(-300)); return res.json({ ok: true, sent: 0, baseline: true }); }
        const fresh = now.filter(t => prev.indexOf(t) < 0);
        if (!fresh.length) return res.json({ ok: true, sent: 0 });
        await ref.set(prev.concat(fresh).slice(-300));
        await admin.messaging().send({
          topic: 'visitors',
          data: {
            title: 'Proyek baru ditambahkan',
            body: fresh.length === 1
              ? 'Pemilik web menambahkan proyek baru: ' + fresh[0] + '. Lihat yuk, kalau tertarik bisa langsung beli.'
              : 'Pemilik web menambahkan ' + fresh.length + ' proyek baru. Lihat yuk, kalau tertarik bisa langsung beli.',
            url: PUB_URL, tag: 'proj'
          },
          webpush: { headers: { Urgency: 'high', TTL: '86400' } }
        });
        return res.json({ ok: true, sent: 'topic', fresh: fresh.length });
      }

      if (b.kind === 'msg') { /* pengunjung -> pemilik */
        if (!dec.uid || dec.email_verified !== true) return res.status(403).json({ error: 'email belum terverifikasi' });
        const m = await lastMsg(dec.uid);
        if (!m || m.from !== 'visitor' || Date.now() - (m.ts || 0) > 60000) return res.json({ ok: true, sent: 0 });
        if (!(await throttle('v_' + dec.uid, 15000))) return res.json({ ok: true, sent: 0, throttled: true });
        const nm = (await db().ref('chats/' + dec.uid + '/meta/name').once('value')).val() || 'Pengunjung';
        const n = await sendTo(await tokensAt('pushTokens/owner'), {
          title: 'Pesan baru dari ' + String(nm).slice(0, 60),
          body: String(m.text || '').slice(0, 90), url: ADM_URL, tag: 'msg-' + dec.uid
        }, 'pushTokens/owner');
        return res.json({ ok: true, sent: n });
      }

      if (b.kind === 'reply') { /* pemilik -> pengunjung */
        if (!isOwner(dec)) return res.status(403).json({ error: 'bukan pemilik' });
        const uid = String(b.uid || '');
        if (!UID.test(uid)) return res.status(400).json({ error: 'uid tidak valid' });
        const m = await lastMsg(uid);
        if (!m || m.from === 'visitor' || Date.now() - (m.ts || 0) > 60000) return res.json({ ok: true, sent: 0 });
        if (!(await throttle('o_' + uid, 5000))) return res.json({ ok: true, sent: 0, throttled: true });
        const n = await sendTo(await tokensAt('pushTokens/users/' + uid), {
          title: 'Pesan baru', body: 'Anda mendapat balasan dari pemilik web. Ketuk untuk membaca.',
          url: PUB_URL, tag: 'reply'
        }, 'pushTokens/users/' + uid);
        return res.json({ ok: true, sent: n });
      }
    }
    return res.status(400).json({ error: 'permintaan tidak dikenal' });
  } catch (e) {
    return res.status(500).json({ error: 'server', detail: String(e && e.message || e).slice(0, 160) });
  }
};
