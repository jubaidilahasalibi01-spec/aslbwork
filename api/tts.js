/* =====================================================================
   api/tts.js — Suara Bili (pria natural, tegas, profesional) lewat Gemini TTS 3.8
   Pasang di repo Vercel yang sama dengan api/ai.js (aslbworks.vercel.app).
   Kunci: GEMINI_API_KEY (sama dengan api/ai.js).
   Opsional (Environment Variables di Vercel, tanpa edit kode):
     GEMINI_TTS_MODEL   model suara yang dicoba PERTAMA (bawaan: gemini-3.8-flash-lite-tts)
     GEMINI_TTS_VOICE   nama suara (bawaan: Orus = pria, tegas). Pria lain: Alnilam (tegas),
                        Charon / Rasalgethi (informatif), Iapetus (jernih), Algenib (berat)
     ALLOWED_ORIGINS    sama dengan api/ai.js
     UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN  sama dengan api/ai.js (pembatas permanen, lihat lib/limiter.js)
   PENTING: pembuatan suara bisa makan 5-12 detik. Kalau fungsi Vercel dibatasi 10 detik,
   Gemini tetap sukses (tercatat 200 di AI Studio) tetapi jawabannya tak sempat sampai ke
   browser. Naikkan batasnya lewat vercel.json:
     {"functions":{"api/*.js":{"maxDuration":40}}}
   Cek cepat setelah deploy: buka https://aslbworks.vercel.app/api/tts di browser.
   Muncul {"error":"method"} = file sudah aktif. Muncul 404 = file belum ter-deploy.
   ===================================================================== */
const { createLimiter } = require('../lib/limiter');

const VOICE = process.env.GEMINI_TTS_VOICE || 'Orus';
const STYLE = 'firm, confident and professional, at a steady natural pace';
const MODELS = (process.env.GEMINI_TTS_MODEL ? [process.env.GEMINI_TTS_MODEL] : [])
  .concat(['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'])
  .filter((v, i, a) => a.indexOf(v) === i);

const DEFAULT_ORIGINS = [
  'https://asworks.web.app',
  'https://asworks.firebaseapp.com',
  'https://aslbwork.vercel.app',
  'https://aslbworks.vercel.app'
];

/* pengaman di server: batas per IP + TOTAL semua pengunjung per hari (permanen lewat Upstash; lihat lib/limiter.js).
   Saat total harian terpakai >=60% jatah per-IP dipangkas jadi 20, >=85% jadi 12 (batas harian di bili.js = 25). */
const limiter = createLimiter({
  name: 'tts',
  perMinute: 20, /* potongan suara per IP per menit */
  perDay: 80, /* potongan suara per IP per hari (dikecilkan supaya pengunjung lain tetap kebagian suara Gemini) */
  globalPerDay: 1500, /* TOTAL potongan suara semua pengunjung per hari */
  tight: [[0.6, 20], [0.85, 12]]
});

/* satu kali panggilan ke Gemini TTS 3.8 (Interactions API). Teks dibacakan apa adanya. */
async function synthInteractions(model, key, text) {
  const ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), 9000);
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        model,
        input: [{
          type: 'user_input',
          content: [{
            type: 'text',
            text,
            annotations: [{ type: 'speech_metadata', style: STYLE }]
          }]
        }],
        response_format: { type: 'audio', mime_type: 'audio/l16', sample_rate: 24000 },
        generation_config: { speech_config: [{ voice: VOICE }] }
      }),
      signal: ac.signal
    });
    if (!r.ok) {
      const errText = await r.text().catch(() => '');
      return { status: r.status, detail: errText.slice(0, 120), daily: /PerDay|per day|daily/i.test(errText) };
    }
    const j = await r.json();
    let data = '';
    const steps = Array.isArray(j && j.steps) ? j.steps : [];
    for (const st of steps) {
      if (st && st.type === 'model_output' && Array.isArray(st.content)) {
        for (const c of st.content) if (c && c.type === 'audio' && c.data) data = c.data;
      }
    }
    if (!data && j && j.output_audio && j.output_audio.data) data = j.output_audio.data;
    if (!data && j && Array.isArray(j.outputs)) {
      for (const o of j.outputs) if (o && o.type === 'audio' && o.data) data = o.data;
    }
    if (!data) data = findAudio(j, 0);
    if (!data) {
      const shape = steps.map((st) => [st && st.type, Array.isArray(st && st.content) ? st.content.map((c) => c && c.type) : null]);
      return { status: 502, detail: ('tanpa audio; kunci=' + Object.keys(j || {}).join(',') + ' steps=' + JSON.stringify(shape)).slice(0, 160) };
    }
    return { data };
  } catch (e) {
    return { status: 504 };
  } finally {
    clearTimeout(tm);
  }
}

/* cara STANDAR Gemini TTS (generateContent). Dicoba kalau Interactions API ditolak / tidak mengembalikan audio.
   variant 0: format dokumentasi Gemini 3.8 (voiceConfig.voice + speechMetadata)
   variant 1: format lama Developer API (prebuiltVoiceConfig.voiceName, tanpa metadata) */
async function synthGenerate(model, key, text, variant) {
  const ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), 15000);
  try {
    const part = variant === 0 ? { text, speechMetadata: { style: STYLE } } : { text };
    const voiceConfig = variant === 0 ? { voice: VOICE } : { prebuiltVoiceConfig: { voiceName: VOICE } };
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [part] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig } }
      }),
      signal: ac.signal
    });
    if (!r.ok) {
      const errText = await r.text().catch(() => '');
      return { status: r.status, detail: ('gen' + variant + ' ' + errText.replace(/\s+/g, ' ')).slice(0, 120), daily: /PerDay|per day|daily/i.test(errText) };
    }
    const j = await r.json();
    let data = '';
    let mime = '';
    const cand = j && Array.isArray(j.candidates) ? j.candidates : [];
    for (const c of cand) {
      const ps = (c && c.content && c.content.parts) || [];
      for (const p of ps) {
        const d = p && (p.inlineData || p.inline_data);
        if (d && d.data) { data = d.data; mime = d.mimeType || d.mime_type || ''; }
      }
    }
    if (!data) data = findAudio(j, 0);
    if (!data) return { status: 502, detail: ('gen' + variant + ' tanpa audio; kunci=' + Object.keys(j || {}).join(',')).slice(0, 120) };
    const m = /rate=(\d{4,6})/i.exec(mime);
    return { data, rate: m ? +m[1] : 24000 };
  } catch (e) {
    return { status: 504, detail: 'gen' + variant + ' waktu habis' };
  } finally {
    clearTimeout(tm);
  }
}

/* urutan percobaan: Interactions -> generateContent (2 format). Berhenti di kuota (429) / gangguan server.
   PERBAIKAN: cara yang terakhir BERHASIL diingat (WIN) dan dicoba PERTAMA pada permintaan berikutnya, sehingga
   jawaban tidak lagi menunggu 2 cara yang gagal lebih dulu (itu yang membuat suara Gemini tercatat 200 di AI Studio
   tetapi terlambat dan ditinggalkan browser). Anggaran waktu total dijaga di bawah batas browser (bili.js: 45 dtk). */
let WIN = -1;
async function synth(model, key, text, t0) {
  const tries = [
    () => synthInteractions(model, key, text),
    () => synthGenerate(model, key, text, 0),
    () => synthGenerate(model, key, text, 1)
  ];
  const order = [0, 1, 2];
  if (WIN > 0) { order.splice(order.indexOf(WIN), 1); order.unshift(WIN); }
  else if (WIN === 0) { /* Interactions terbukti jalan: tetap pertama */ }
  let out = { status: 502 };
  for (const i of order) {
    if (Date.now() - t0 > 30000) break; /* sisakan waktu di bawah batas fungsi Vercel */
    out = await tries[i]();
    if (out.data) { WIN = i; return out; }
    if (![400, 403, 404, 405, 501, 502].includes(out.status)) break;
  }
  return out;
}

/* cari audio di mana pun posisinya di respons (tidak bergantung pada nama field 'type') */
function findAudio(o, depth) {
  if (!o || typeof o !== 'object' || depth > 7) return '';
  if (typeof o.data === 'string' && o.data.length > 2000) return o.data;
  for (const k of Object.keys(o)) {
    const v = findAudio(o[k], depth + 1);
    if (v) return v;
  }
  return '';
}

/* kalau yang kembali berupa WAV, buang header-nya: bili.js menerima PCM 16-bit 24 kHz mono */
function toPcmBase64(b64) {
  let buf = Buffer.from(b64, 'base64');
  if (buf.length > 44 && buf.slice(0, 4).toString('latin1') === 'RIFF') {
    const i = buf.indexOf('data', 12, 'latin1');
    if (i > 0) buf = buf.slice(i + 8);
  }
  return buf.toString('base64');
}

module.exports = async (req, res) => {
  const origin = req.headers.origin || '';
  const allowed = (process.env.ALLOWED_ORIGINS || DEFAULT_ORIGINS.join(','))
    .split(',').map((x) => x.trim()).filter(Boolean);
  const okOrigin = allowed.includes(origin);
  if (okOrigin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method === 'GET' && req.query && req.query.ping !== undefined) {
    /* cek cepat tanpa memakai kuota: buka https://aslbworks.vercel.app/api/tts?ping=1 */
    return res.status(200).json({ ok: true, voice: VOICE, models: MODELS, key: !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY), way: WIN });
  }
  if (req.method === 'GET' && req.query && req.query.test !== undefined) {
    /* TES NYATA: https://aslbworks.vercel.app/api/tts?test=1 — memanggil Gemini sekali (memakai 1 jatah) dan melaporkan hasilnya */
    const now = Date.now();
    if (now - (global.__ttsTestAt || 0) < 30000) return res.status(429).json({ error: 'tunggu 30 detik lalu coba lagi' });
    global.__ttsTestAt = now;
    const k = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!k) return res.status(500).json({ ok: false, error: 'GEMINI_API_KEY belum terpasang di Vercel' });
    const t1 = Date.now();
    const tries = [];
    for (const model of MODELS) {
      const out = await synth(model, k, 'Halo, ini tes suara Bili.', t1);
      tries.push({ model, ok: !!out.data, status: out.status || 200, detail: out.detail || '', ms: Date.now() - t1 });
      if (out.data) break;
    }
    return res.status(200).json({ ok: tries.some((x) => x.ok), cara: WIN, ms: Date.now() - t1, tries });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  if (!okOrigin) return res.status(403).json({ error: 'origin' });

  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!key) return res.status(500).json({ error: 'config' });

  let b = req.body;
  if (typeof b === 'string') {
    try { b = JSON.parse(b); } catch (e) { b = {}; }
  }
  const text = String((b && b.text) || '').trim().slice(0, 400);
  if (!text) return res.status(400).json({ error: 'empty' });

  const g = await limiter.check(req);
  if (!g.ok) {
    /* 'quota_day' / 'ratelimit_day' memuat kata "day": bili.js lalu mematikan suara Gemini sampai jam reset;
       'ratelimit' = jeda singkat */
    if (g.reason === 'quota') return res.status(429).json({ error: 'quota_day' });
    return res.status(429).json({ error: g.scope === 'day' ? 'ratelimit_day' : 'ratelimit', scope: g.scope });
  }

  let last = 0;
  let lastModel = '';
  let lastDetail = '';
  let lastDaily = false;
  const t0 = Date.now();
  for (const model of MODELS) {
    const out = await synth(model, key, text, t0);
    if (out.data) return res.status(200).json({ audio: toPcmBase64(out.data), rate: out.rate || 24000, model, ms: Date.now() - t0 });
    last = out.status;
    lastModel = model;
    lastDetail = out.detail || '';
    lastDaily = !!out.daily;
    /* model tidak ada / ditolak / kuota habis -> coba model berikutnya; selain itu berhenti */
    if (![400, 403, 404, 429].includes(last) || Date.now() - t0 > 26000) break;
  }
  if (last === 429) {
    if (lastDaily) limiter.quotaOff(); /* jatah harian Google habis: berhenti menembak Gemini sampai reset */
    else limiter.quotaCool();
    return res.status(429).json({ error: lastDaily ? 'quota_day' : 'quota', model: lastModel });
  }
  limiter.refund(g.ticket); /* gangguan, bukan kuota: jatah dikembalikan */
  return res.status(502).json({ error: 'upstream', status: last, model: lastModel, detail: lastDetail });
};
