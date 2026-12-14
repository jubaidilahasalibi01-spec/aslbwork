/* =====================================================================
   api/tts.js — Suara Bili (pria natural, tegas, profesional) lewat Gemini TTS 3.8
   Pasang di repo Vercel yang sama dengan api/ai.js (aslbworks.vercel.app).
   Kunci: GEMINI_API_KEY (sama dengan api/ai.js).
   Opsional (Environment Variables di Vercel, tanpa edit kode):
     GEMINI_TTS_MODEL   model suara yang dicoba PERTAMA (bawaan: gemini-3.8-flash-lite-tts)
     GEMINI_TTS_VOICE   nama suara (bawaan: Orus = pria, tegas). Pria lain: Alnilam (tegas),
                        Charon / Rasalgethi (informatif), Iapetus (jernih), Algenib (berat)
     ALLOWED_ORIGINS    sama dengan api/ai.js
   Cek cepat setelah deploy: buka https://aslbworks.vercel.app/api/tts di browser.
   Muncul {"error":"method"} = file sudah aktif. Muncul 404 = file belum ter-deploy.
   ===================================================================== */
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

/* pembatas sederhana per IP (rem tambahan; rem utama tetap kuota gratis Google) */
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const a = (hits.get(ip) || []).filter((t) => now - t < 86400000);
  if (a.length >= 150) return true; // maks. 150 potongan suara per IP per hari
  if (a.filter((t) => now - t < 60000).length >= 12) return true; // maks. 12 per menit
  a.push(now);
  hits.set(ip, a);
  if (hits.size > 500) hits.clear();
  return false;
}

/* satu kali panggilan ke Gemini TTS 3.8 (Interactions API). Teks dibacakan apa adanya. */
async function synth(model, key, text) {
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
    if (!r.ok) return { status: r.status };
    const j = await r.json();
    let data = '';
    const steps = Array.isArray(j && j.steps) ? j.steps : [];
    for (const st of steps) {
      if (st && st.type === 'model_output' && Array.isArray(st.content)) {
        for (const c of st.content) if (c && c.type === 'audio' && c.data) data = c.data;
      }
    }
    if (!data && j && j.output_audio && j.output_audio.data) data = j.output_audio.data;
    if (!data) return { status: 502 };
    return { data };
  } catch (e) {
    return { status: 504 };
  } finally {
    clearTimeout(tm);
  }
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
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  if (!okOrigin) return res.status(403).json({ error: 'origin' });

  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!key) return res.status(500).json({ error: 'config' });

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';
  if (limited(ip)) return res.status(429).json({ error: 'ratelimit' });

  let b = req.body;
  if (typeof b === 'string') {
    try { b = JSON.parse(b); } catch (e) { b = {}; }
  }
  const text = String((b && b.text) || '').trim().slice(0, 400);
  if (!text) return res.status(400).json({ error: 'empty' });

  let last = 0;
  let lastModel = '';
  for (const model of MODELS) {
    const out = await synth(model, key, text);
    if (out.data) return res.status(200).json({ audio: toPcmBase64(out.data), rate: 24000, model });
    last = out.status;
    lastModel = model;
    /* model tidak ada / ditolak / kuota habis -> coba model berikutnya; selain itu berhenti */
    if (![400, 403, 404, 429].includes(last)) break;
  }
  if (last === 429) return res.status(429).json({ error: 'quota', model: lastModel });
  return res.status(502).json({ error: 'upstream', status: last, model: lastModel });
};
