/* =====================================================================
   api/tts.js — Suara Bili (pria natural, tegas, profesional) lewat Gemini TTS
   Pasang di repo Vercel yang sama dengan api/ai.js (aslbworks.vercel.app).
   Kunci: pakai variabel lingkungan yang sama dengan api/ai.js (GEMINI_API_KEY).
   Ganti suara: ubah VOICE di bawah. Pilihan pria: Orus (tegas), Alnilam (tegas),
   Charon (informatif), Rasalgethi (informatif), Iapetus (jernih).
   ===================================================================== */
const MODEL = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts'; // bisa diganti lewat Vercel tanpa edit kode
const VOICE = 'Orus';

/* sama dengan api/ai.js: ALLOWED_ORIGINS (opsional) atau daftar bawaan ini */
const DEFAULT_ORIGINS = [
  'https://asworks.web.app',
  'https://asworks.firebaseapp.com',
  'https://aslbwork.vercel.app',
  'https://aslbworks.vercel.app'
];

/* pembatas sederhana per IP (cukup untuk menahan penyalahgunaan ringan) */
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
  const en = String((b && b.lang) || '').toLowerCase().startsWith('en');
  if (!text) return res.status(400).json({ error: 'empty' });

  const style = en
    ? 'Say this in a natural adult male voice: firm, confident, professional, at a steady presenter-like pace, never robotic:'
    : 'Ucapkan dengan suara pria dewasa yang natural, tegas, percaya diri, dan profesional, tempo stabil seperti presenter, tidak terdengar seperti robot:';

  const ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), 20000);
  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${style}\n${text}` }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } }
          }
        }),
        signal: ac.signal
      }
    );
    if (r.status === 429) return res.status(429).json({ error: 'quota' });
    if (!r.ok) return res.status(502).json({ error: 'upstream' });
    const j = await r.json();
    const part = j && j.candidates && j.candidates[0] && j.candidates[0].content &&
      j.candidates[0].content.parts && j.candidates[0].content.parts[0] &&
      j.candidates[0].content.parts[0].inlineData;
    if (!part || !part.data) return res.status(502).json({ error: 'noaudio' });
    const m = /rate=(\d+)/.exec(part.mimeType || '');
    return res.status(200).json({ audio: part.data, rate: m ? +m[1] : 24000 });
  } catch (e) {
    return res.status(504).json({ error: 'timeout' });
  } finally {
    clearTimeout(tm);
  }
};
