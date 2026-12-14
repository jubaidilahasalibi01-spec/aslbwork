/* =====================================================================
   lib/limiter.js — PEMBATAS PINTAR untuk api/ai.js dan api/tts.js (dipakai bersama)
   ---------------------------------------------------------------------
   Tujuan: kuota gratis Gemini tidak cepat habis dan TIDAK PERNAH sampai ditagih.

   Cara kerja (urutan pemeriksaan, dari yang paling murah):
   1. Saklar kuota  : kalau Gemini sudah bilang jatah HARIAN habis, semua permintaan langsung ditolak
                      sampai tengah malam Pasifik (jam reset Google) — Gemini tidak ditembak lagi.
   2. Jeda singkat  : kalau Gemini bilang jatah per-menit penuh, server rehat ~20 detik.
   3. Per menit     : batas per IP per menit (di memori; murah, menahan serangan beruntun).
   4. Per hari      : batas per IP per hari, tersimpan PERMANEN di Upstash Redis (tidak hilang saat
                      server Vercel restart) dan dihitung bersama oleh semua instance.
   5. Total harian  : batas TOTAL semua pengunjung per hari.
   6. Bagi rata     : makin dekat total harian ke batas, jatah per-IP otomatis MENGECIL
                      (>=60% terpakai: jatah dipangkas; >=85%: dipangkas lagi), jadi satu orang
                      rakus tidak bisa menghabiskan jatah orang lain.
   7. Pengembalian  : kalau Gemini gagal karena gangguan (bukan kuota), jatah dikembalikan.
   8. Cadangan      : kalau Upstash tidak terjangkau / jatah gratisnya habis, otomatis pindah ke
                      pembatas memori (tetap aman, hanya tidak permanen).

   Privasi: IP tidak disimpan mentah — hanya sidik (hash) acak.
   Hemat: tiap permintaan yang lolos hanya memakai 4 perintah Redis; yang ditolak umumnya 0
   (diingat di memori). Jatah gratis Upstash 500.000 perintah/bulan, jauh di atas kebutuhan.

   Environment Variables (Vercel):
     UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN   (atau KV_REST_API_URL / KV_REST_API_TOKEN
                                                          kalau database dibuat lewat Vercel Marketplace)
     LIMIT_SALT        (opsional) kata acak untuk mengacak sidik IP
     AI_PER_MINUTE, AI_PER_DAY, AI_GLOBAL_PER_DAY        (opsional) ubah batas api/ai.js tanpa edit kode
     TTS_PER_MINUTE, TTS_PER_DAY, TTS_GLOBAL_PER_DAY     (opsional) ubah batas api/tts.js tanpa edit kode
   ===================================================================== */
'use strict';
const crypto = require('crypto');

const R_URL = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').replace(/\/+$/, '');
const R_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
const SALT = process.env.LIMIT_SALT || 'bili';
const DAY_TTL = 90000; // detik (25 jam; nama kunci sudah memuat tanggal, jadi aman)

/* "hari" = tanggal di zona Pasifik, sama dengan jam reset kuota Google & hitungan di bili.js */
function dayKey(now) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now);
  } catch (e) {
    return String(Math.floor(now / 86400000));
  }
}

/* IP asli pengunjung. Di Vercel header ini diisi oleh Vercel sendiri, tidak bisa dipalsukan pengunjung. */
function clientIp(req) {
  const h = (req && req.headers) || {};
  const v = h['x-vercel-forwarded-for'] || h['x-real-ip'] || h['x-forwarded-for'] || '';
  const ip = String(v).split(',')[0].trim() || (req && req.socket && req.socket.remoteAddress) || 'x';
  return crypto.createHash('sha256').update(SALT + '|' + ip).digest('hex').slice(0, 20);
}

function envInt(name, def) {
  const n = parseInt(process.env[name], 10);
  return Number.isFinite(n) && n > 0 ? n : def;
}

/* kirim beberapa perintah Redis sekaligus (1 kali jaringan) lewat REST Upstash */
async function redis(cmds) {
  const ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), 1800);
  try {
    const r = await fetch(R_URL + '/pipeline', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + R_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmds),
      signal: ac.signal
    });
    if (!r.ok) throw new Error('redis ' + r.status);
    const j = await r.json();
    if (!Array.isArray(j)) throw new Error('redis shape');
    return j.map((x) => {
      if (x && x.error) throw new Error(String(x.error));
      return x ? x.result : null;
    });
  } finally {
    clearTimeout(tm);
  }
}

let lastWarn = 0;
function warn(e) {
  const now = Date.now();
  if (now - lastWarn < 60000) return;
  lastWarn = now;
  console.warn('[limiter] Redis tidak terjangkau, memakai pembatas memori sementara:', e && e.message);
}

/*  cfg = { name:'ai'|'tts', perMinute, perDay, globalPerDay, tight:[[rasio, jatahPerIP], ...] }
    tight: saat total harian mencapai rasio itu, jatah per-IP dipangkas jadi sebesar jatahPerIP.  */
function createLimiter(cfg) {
  const name = cfg.name;
  const NAME = name.toUpperCase();
  const perMinute = envInt(NAME + '_PER_MINUTE', cfg.perMinute);
  const perDay = envInt(NAME + '_PER_DAY', cfg.perDay);
  const globalCap = envInt(NAME + '_GLOBAL_PER_DAY', cfg.globalPerDay);
  const tight = cfg.tight || [];

  const mem = new Map(); // pembatas memori (menit + cadangan)
  function hit(key, max, ttlMs) {
    const now = Date.now();
    if (mem.size > 5000) for (const [k, v] of mem) if (v.exp < now) mem.delete(k);
    let e = mem.get(key);
    if (!e || e.exp < now) e = { n: 0, exp: now + ttlMs };
    if (e.n >= max) return true;
    e.n++;
    mem.set(key, e);
    return false;
  }
  function unhit(key) {
    const e = mem.get(key);
    if (e && e.n > 0) e.n--;
  }

  /* ingatan singkat di memori supaya permintaan yang pasti ditolak tidak memakan perintah Redis */
  const st = { day: '', off: false, full: false, blocked: new Set(), coolUntil: 0 };

  function capFor(g) {
    let cap = perDay;
    for (const t of tight) if (g >= globalCap * t[0]) cap = Math.min(cap, t[1]);
    return cap;
  }
  const deny = (scope, reason) => ({ ok: false, scope, reason });

  async function check(req) {
    const now = Date.now();
    const day = dayKey(now);
    if (st.day !== day) {
      st.day = day;
      st.off = false;
      st.full = false;
      st.blocked = new Set();
    }
    if (st.coolUntil > now) return deny('minute', 'cool');
    if (st.off) return deny('day', 'quota');
    if (st.full) return deny('day', 'global');

    const ip = clientIp(req);
    if (st.blocked.has(ip)) return deny('day', 'ip');
    if (hit('m:' + ip + ':' + Math.floor(now / 60000), perMinute, 70000)) return deny('minute', 'minute');

    if (R_URL && R_TOKEN) {
      try {
        const ik = 'bili:' + name + ':i:' + day + ':' + ip;
        const gk = 'bili:' + name + ':g:' + day;
        const ok = 'bili:' + name + ':off:' + day;
        const res = await redis([['GET', ok], ['INCR', ik], ['EXPIRE', ik, DAY_TTL], ['INCR', gk]]);
        const off = res[0], n = Number(res[1]), g = Number(res[3]);
        if (off) { st.off = true; return deny('day', 'quota'); }
        if (g > globalCap) { st.full = true; return deny('day', 'global'); }
        if (n > capFor(g)) {
          st.blocked.add(ip);
          redis([['DECR', gk]]).catch(() => {}); // jatah yang ditolak tidak boleh menguras jatah bersama
          return deny('day', 'ip');
        }
        return { ok: true, ticket: { via: 'redis', ik, gk } };
      } catch (e) {
        warn(e); // lanjut ke pembatas memori di bawah
      }
    }

    const dk = 'd:' + ip + ':' + day, gk2 = 'g:' + day;
    if (hit(dk, perDay, DAY_TTL * 1000)) { st.blocked.add(ip); return deny('day', 'ip'); }
    if (hit(gk2, globalCap, DAY_TTL * 1000)) { unhit(dk); st.full = true; return deny('day', 'global'); }
    return { ok: true, ticket: { via: 'mem', dk, gk: gk2 } };
  }

  /* Gemini gagal karena gangguan (bukan kuota): kembalikan jatahnya */
  function refund(t) {
    if (!t) return;
    if (t.via === 'redis') redis([['DECR', t.ik], ['DECR', t.gk]]).catch(() => {});
    else { unhit(t.dk); unhit(t.gk); }
  }
  /* Gemini bilang jatah HARIAN habis: stop menembak Gemini sampai reset (berlaku untuk semua instance) */
  function quotaOff() {
    st.off = true;
    if (R_URL && R_TOKEN) redis([['SET', 'bili:' + name + ':off:' + (st.day || dayKey(Date.now())), '1', 'EX', DAY_TTL]]).catch(() => {});
  }
  /* Gemini bilang jatah PER-MENIT penuh: rehat sebentar */
  function quotaCool(sec) {
    st.coolUntil = Date.now() + (sec || 20) * 1000;
  }

  return { check, refund, quotaOff, quotaCool, config: { perMinute, perDay, globalCap } };
}

module.exports = { createLimiter, dayKey };
