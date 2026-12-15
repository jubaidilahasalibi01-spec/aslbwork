/* =====================================================================
   BILI AI — file TERPISAH (bili.js)
   ---------------------------------------------------------------------
   - Dipasang di index.html cukup dengan 1 baris:  <script src="bili.js" defer></script>
   - Tombol AI ada di KANAN-BAWAH dan HANYA muncul di halaman Beranda (Home).
   - Punya mode suara ala Gemini Live (tombol gelombang) + dikte (tombol mikrofon).
   - Ada batas pemakaian per jam / per hari supaya kuota gratis tidak habis.
   - Mau matikan AI? Hapus baris <script src="bili.js"> di index.html. Selesai.
   ===================================================================== */
(function(){
'use strict';
if(window.__bili)return;window.__bili=1;
if(typeof MODE!=='undefined'&&MODE!=='public')return;

/* ============ PENGATURAN (yang boleh kamu ubah) ============ */
var BILI_API='https://aslbworks.vercel.app/api/ai'; /* alamat fungsi AI di Vercel (file api/ai.js). Ganti kalau domain Vercel-mu berbeda */
var LS_KEY='bili_chat_v1',LS_QUOTA='bili_quota_until',LS_AI='bili_ai_ts',LS_DAY='bili_ai_day';
var LS_TTS='bili_tts_ts',LS_TTSDAY='bili_tts_day',LS_TTSOFF='bili_tts_off',LS_COOL='bili_ai_cool';
var MAX_KEEP=80;          /* jumlah pesan yang disimpan */
var MAX_LEN=300;          /* panjang maksimal satu pertanyaan */
var AI_PER_HOUR=8;        /* batas tanya AI per jam (per pengunjung) */
var AI_PER_DAY=20;        /* batas tanya AI per hari (per pengunjung) */
var TTS_PER_HOUR=30;      /* batas pemakaian suara Gemini per jam (per pengunjung; tiap potongan kalimat dihitung 1) */
var TTS_PER_DAY=80;       /* batas pemakaian suara Gemini per hari (per pengunjung) */
var AI_ENABLED=true;      /* false = AI Gemini dimatikan total (jawaban cepat tetap jalan) — saklar darurat */
var AUTO_READ=false;      /* false = jawaban hasil KETIK tidak dibacakan otomatis. Suara hanya di mode suara (tombol gelombang) dan saat ikon speaker di bawah jawaban diketuk */
var TTS_MAX_CHARS=380;    /* panjang maksimal teks yang dibacakan per jawaban (1 permintaan Gemini). Server membatasi 400 */
var PREFETCH=true;        /* true = suara jawaban disiapkan di latar belakang begitu jawaban muncul, jadi saat speaker diketuk langsung berbunyi (memakai jatah Gemini tiap jawaban). false = baru dibuat saat diketuk */
var CLOUD_ONLY=false;     /* false = Gemini selalu dicoba PERTAMA; hanya kalau jatah/gangguan Gemini, dipakai suara pria bawaan browser sebagai cadangan, lalu otomatis kembali ke Gemini begitu jatahnya pulih. true = hanya Gemini */
var CLOUD_VOICE=true;     /* false = suara jawaban pakai suara bawaan browser saja (tanpa Gemini TTS) */
var LIVE_IDLE_MS=45000;   /* mode suara: kalau pengunjung tidak bicara selama 45 detik, ditutup otomatis + Bili menjelaskan lewat teks */
var LIVE_MAX_TURNS=6;     /* batas giliran bicara dalam satu sesi mode suara */
var TAGLINE='Web • TJKT'; /* label di jawaban "Siapa Salibi" (sama seperti di asworks.web.app) */
var BILI_LOOK='https://aslbworks.vercel.app/api/look'; /* Gemini melihat FOTO utama beranda untuk pertanyaan soal penampilan pemilik (file api/look.js di Vercel) */
var TTS_API='https://aslbworks.vercel.app/api/tts'; /* suara pria natural (Gemini TTS) — file api/tts.js di Vercel */

/* ============ UTIL ============ */
function $(r,s){return r.querySelector(s)}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function fmt(t){
  t=String(t||'').replace(/^\s*#+\s*/gm,'').replace(/^\s*[*-]\s+/gm,'• ');
  return esc(t).replace(/\*\*([^*\n]+)\*\*/g,'<b>$1</b>').replace(/\n/g,'<br>')}
function uid(){return Date.now().toString(36)+Math.random().toString(36).slice(2,7)}
function lsGet(k){try{return localStorage.getItem(k)}catch(e){return null}}
function lsSet(k,v){try{localStorage.setItem(k,v)}catch(e){}}
function lsDel(k){try{localStorage.removeItem(k)}catch(e){}}
function dd(){return(typeof D!=='undefined'&&D)?D:{}}
function priceOf(v){
  var s=String(v==null?'':v).replace(/[^\d.,]/g,'');if(!s)return 0;
  var lc=s.lastIndexOf(','),ld=s.lastIndexOf('.');
  if(lc>-1&&ld>-1){var dec=Math.max(lc,ld);s=s.slice(0,dec).replace(/[.,]/g,'')+'.'+s.slice(dec+1)}
  else if(lc>-1||ld>-1){var p=Math.max(lc,ld);s=(s.length-p-1===3)?s.replace(/[.,]/g,''):s.slice(0,p).replace(/[.,]/g,'')+'.'+s.slice(p+1)}
  var n=parseFloat(s);return isFinite(n)&&n>0?n:0}
function usd(n){return 'US$ '+n.toLocaleString('en-US',{maximumFractionDigits:2})}

/* ============ JAM RESET KUOTA GEMINI (tengah malam Pasifik -> WIB) ============ */
function resetInfo(){
  try{
    var now=new Date();
    var f=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',hourCycle:'h23',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric'});
    var p={};f.formatToParts(now).forEach(function(x){p[x.type]=+x.value});
    var laAsUtc=Date.UTC(p.year,p.month-1,p.day,p.hour%24,p.minute,p.second);
    var off=laAsUtc-Math.floor(now.getTime()/1000)*1000;
    var next=Date.UTC(p.year,p.month-1,p.day+1,0,0,0)-off;
    var t=new Date(next);
    var wib=new Intl.DateTimeFormat('id-ID',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(t).replace(':','.');
    var dk=new Intl.DateTimeFormat('en-CA');
    var word=dk.format(t)===dk.format(now)?'hari ini':'besok';
    return{ts:next,wib:wib,word:word,tz:tzTag(t)}
  }catch(e){return{ts:Date.now()+6*3600e3,wib:hhmm(Date.now()+6*3600e3),word:'hari ini',tz:tzTag()}}}

/* ============ STATE ============ */
var S={msgs:[],open:false,busy:false,user:null,sync:'off',last:0,threads:[],tid:null};
var WELCOME={i:'welcome',r:'b',t:'Halo! Aku **Bili** 👋 assistant di portofolio Salibi.\nTanya aja soal harga proyek, keahlian, CV, cara beli lewat PayPal, atau apa pun soal web ini. Mau ngobrol langsung? Tekan tombol gelombang 🎙️ di bawah.',ts:1,s:'f'};

function cleanMsg(m){
  if(!m||typeof m.t!=='string'||!m.t)return null;
  return{i:String(m.i||uid()).slice(0,40),r:m.r==='u'?'u':'b',t:m.t.slice(0,1500),ts:+m.ts||Date.now(),s:String(m.s||'').slice(0,2),fb:(m.fb==='u'||m.fb==='d')?m.fb:''}}
function normList(a){
  var seen={},out=[];
  (a||[]).forEach(function(x){var c=cleanMsg(x);if(c&&!seen[c.i]){seen[c.i]=1;out.push(c)}});
  out.sort(function(a,b){return a.ts-b.ts});
  return out.slice(-MAX_KEEP)}
function titleOf(ms){var u=(ms||[]).filter(function(m){return m.r==='u'})[0];return u?String(u.t).replace(/\s+/g,' ').slice(0,42):'Percakapan baru'}
function curT(){for(var i=0;i<S.threads.length;i++)if(S.threads[i].id===S.tid)return S.threads[i];return null}
function syncT(){var t=curT();if(!t)return;t.msgs=S.msgs.filter(function(m){return m.s!=='e'}).slice(-MAX_KEEP);t.title=titleOf(t.msgs);t.ts=Date.now()}
function cleanThread(t){if(!t||!Array.isArray(t.msgs))return null;var ms=normList(t.msgs);if(!ms.some(function(m){return m.r==='u'}))return null;return{id:String(t.id||uid()).slice(0,40),title:String(t.title||titleOf(ms)).slice(0,60),ts:+t.ts||ms[ms.length-1].ts,msgs:ms}}
function packThreads(){var a=S.threads.slice().sort(function(x,y){return y.ts-x.ts}).slice(0,30).map(function(t){return{id:t.id,title:t.title,ts:t.ts,msgs:t.msgs.filter(function(m){return m.s!=='e'}).slice(-40).map(cleanMsg).filter(Boolean)}});
  while(a.length>1&&JSON.stringify(a).length>800000)a.pop();return a}
function saveLocal(){if(S.user)syncT();lsSet(LS_KEY,JSON.stringify({v:1,msgs:S.msgs}))}
function loadLocal(){try{var o=JSON.parse(lsGet(LS_KEY)||'null');return normList(o&&o.msgs)}catch(e){return[]}}

/* ============ KONTEKS UNTUK AI (dari data web yang sedang tampil) ============ */
/* bagian lain di data web (mis. Riwayat) ikut terbaca otomatis tanpa perlu diubah di sini; kunci sensitif/gambar/tautan dilewati */
function extraCtx(d){
  var used={name:1,bio:1,status:1,school:1,major:1,grade:1,location:1,focus:1,email:1,skills:1,langs:1,awards:1,projects:1},
      bad=/pass|secret|token|key|auth|uid|hash|salt|api|paypal|client|admin|photo|foto|img|image|avatar|video|audio|file|url|src|base64|cred|session|cookie/i,
      out=[],tot=0;
  try{Object.keys(d).forEach(function(k){
    if(used[k]||bad.test(k)||k.charAt(0)==='_'||tot>1400)return;
    var v=d[k],s='';
    if(typeof v==='string'||typeof v==='number')s=String(v);
    else if(Array.isArray(v))s=v.slice(0,12).map(function(x){
      if(x==null)return'';
      if(typeof x!=='object')return String(x);
      return Object.keys(x).filter(function(y){return !bad.test(y)&&(typeof x[y]==='string'||typeof x[y]==='number')}).slice(0,5).map(function(y){return String(x[y]).slice(0,90)}).join(' | ')}).filter(Boolean).join('; ');
    s=s.replace(/\s+/g,' ').trim();
    if(!s||s.length>2500||/^(data:|blob:|https?:)/i.test(s))return;
    s=s.slice(0,380);out.push('- '+k+': '+s);tot+=s.length+k.length})}catch(e){}
  return out}
function buildCtx(){
  var d=dd(),L=[],pj=(d.projects||[]);
  L.push('DATA PORTOFOLIO TERBARU — dibaca langsung dari web saat pertanyaan ini dikirim. Jika berbeda dengan jawaban Bili sebelumnya di percakapan ini, selalu pakai data di bawah ini.');
  L.push('Pemilik: '+(d.name||'Jubaidilah Asalibi')+' (dipanggil Salibi). '+TAGLINE);
  if(d.bio)L.push('Bio: '+d.bio);
  if(d.status)L.push('Status: '+d.status);
  if(d.school)L.push('Sekolah: '+d.school+' | Jurusan: '+(d.major||'')+' | '+(d.grade||''));
  if(d.location)L.push('Lokasi: '+d.location);
  if(d.focus)L.push('Fokus: '+d.focus);
  if(d.email)L.push('Email: '+d.email);
  if(d.skills&&d.skills.length)L.push('Keahlian: '+d.skills.join(', '));
  if(d.langs&&d.langs.length)L.push('Bahasa: '+d.langs.join(', '));
  if(d.awards&&d.awards.length)L.push('Penghargaan: '+d.awards.slice(0,10).map(function(a){return a.t}).join('; '));
  if(pj.length){L.push('Proyek:');pj.slice(0,15).forEach(function(p){
    var pr=priceOf(p.price);
    L.push('- '+(p.t||'?')+' | '+(p.cat||'')+' | '+(pr?usd(pr):'harga belum dipasang')+' | '+String(p.d||'').slice(0,110))})}
  extraCtx(d).forEach(function(x){L.push(x)});
  L.push('Fitur web: menu ☰ kiri atas (Beranda, Profil, Riwayat, Keahlian, Proyek, Penghargaan, Kontak & Kirim Pesan, Bahasa, Unduh CV); tombol suara di kanan atas (Suara Lingkungan "Malam Misterius", Volume, Suara Klik); tombol Tur di beranda; beli proyek lewat PayPal dengan harga US$ (wajib masuk dulu dengan Google atau email); chat pribadi ke Salibi (hanya pengirim dan Salibi yang bisa membaca); bahasa Indonesia/English.');
  return L.join('\n').slice(0,6000)}

/* ============ LAPIS 1: JAWABAN CEPAT (GRATIS, tanpa AI) ============ */
function norm(s){return' '+String(s||'').toLowerCase().replace(/[^a-z0-9\u00c0-\u024f\s]/g,' ').replace(/\s+/g,' ').trim()+' '}
function listProj(withPrice){
  var pj=(dd().projects||[]).filter(function(p){return p&&p.t});
  return withPrice?pj.filter(function(p){return priceOf(p.price)>0}):pj}

var INTENTS=[
{id:'hi',kw:[['halo',3],['hai',3],['hay',3],['hello',3],['hi',3],['assalamualaikum',3],['selamat pagi',3],['selamat siang',3],['selamat sore',3],['selamat malam',3],['permisi',2]],
 a:function(){return 'Halo juga! 👋 Aku Bili. Mau tanya apa? Kamu bisa klik tombol di bawah atau ketik langsung.'}},
{id:'bili',kw:[['siapa kamu',4],['kamu siapa',4],['nama kamu',4],['namamu',4],['siapa bili',4],['bili itu',4],['kamu ai',3],['kamu robot',3],['kamu manusia',3]],
 a:function(){return 'Aku **Bili**, assistant di web portofolio ini 🤖\nSoal web ini kujawab langsung dari isi web (gratis & cepat). Kalau pertanyaanmu di luar web ini, aku tanyakan ke Google Gemini, lalu kusampaikan lagi ke kamu dengan jelas. Aku juga bisa diajak ngobrol pakai suara: tekan tombol gelombang 🎙️ di kolom tulis, lalu bicara langsung denganku. Ikon speaker di atas untuk menyalakan/mematikan suara jawabanku 🔊'}},
{id:'who',kw:[['siapa salibi',5],['siapa jubaidilah',5],['siapa pemilik',4],['siapa pemilik web',5],['siapa dia',3],['tentang salibi',4],['profil',3],['perkenalan',3],['kenalan',3],['pemilik',2],['salibi',2],['jubaidilah',2],['asalibi',2]],
 a:function(){var d=dd(),o=[];
  o.push('**'+(d.name||'Jubaidilah Asalibi')+'** (Salibi) — '+TAGLINE);
  if(d.bio)o.push(d.bio);
  if(d.school)o.push('🎓 '+d.school+(d.major?' • '+d.major:'')+(d.grade?' • '+d.grade:''));
  if(d.location)o.push('📍 '+d.location);
  if(d.status)o.push('✅ '+d.status);
  return o.join('\n')}},
{id:'skill',kw:[['keahlian',4],['skill',4],['skills',4],['bisa apa',4],['kemampuan',4],['bisa bikin',3],['bisa buat',3],['teknologi',3],['bahasa pemrograman',4],['stack',3],['menguasai',3],['jago',2]],
 a:function(){var d=dd(),s=(d.skills||[]);
  return 'Keahlian Salibi:\n'+(s.length?s.map(function(x){return '• '+x}).join('\n'):'• HTML, CSS, JavaScript, Tailwind CSS')+(d.focus?'\n\nFokus: '+d.focus:'')+'\n\nDetailnya ada di menu ☰ → **Keahlian**.'}},
{id:'proj',kw:[['proyek',3],['project',3],['karya',3],['portofolio',3],['portfolio',3],['hasil kerja',3],['contoh',2],['website apa',3],['bikin apa',3]],
 a:function(){var pj=listProj(false);
  if(!pj.length)return 'Daftar proyek ada di menu ☰ → **Proyek**. Kalau masih kosong, berarti Salibi belum memasang proyek publik — kamu bisa tanya langsung lewat **Kontak & Kirim Pesan**.';
  return 'Beberapa proyek Salibi:\n'+pj.slice(0,6).map(function(p){return '• **'+p.t+'**'+(p.d?' — '+String(p.d).slice(0,70):'')}).join('\n')+(pj.length>6?'\n…dan '+(pj.length-6)+' lainnya.':'')+'\n\nLihat gambar, video & harganya di menu ☰ → **Proyek**.'}},
{id:'price',kw:[['harga',5],['berapa',3],['biaya',4],['tarif',4],['price',4],['bayar berapa',4],['murah',2],['mahal',2],['budget',3],['jasa bikin',3],['pesan website',3]],
 a:function(){var pr=listProj(true);
  if(pr.length)return 'Harga proyek (dalam US$):\n'+pr.slice(0,8).map(function(p){return '• **'+p.t+'** — '+usd(priceOf(p.price))}).join('\n')+(pr.length>8?'\n…dan '+(pr.length-8)+' lainnya.':'')+'\n\nDi menu ☰ → **Proyek** ada perkiraan dalam rupiah. Mau beli? Ketik "cara beli".';
  return 'Harga tiap proyek tertera di menu ☰ → **Proyek** (dalam US$, ada perkiraan rupiahnya). Kalau belum ada harganya atau kamu mau pesan custom, kirim pesan pribadi lewat **Kontak & Kirim Pesan** ya.'}},
{id:'buy',kw:[['cara beli',5],['beli',4],['membeli',4],['paypal',5],['pembayaran',4],['bayar',3],['checkout',4],['order',3],['pesan proyek',4],['payment',3],['transaksi',3]],
 a:function(){return 'Cara beli (aman lewat **PayPal**):\n1. Buka menu ☰ → **Proyek**\n2. Pilih proyek, tekan tombol **Beli**\n3. Masuk dulu (Google atau daftar email) — akunmu terhubung ke emailmu sendiri\n4. Selesaikan pembayaran lewat PayPal\n\nHarga dalam US$. Ragu sebelum beli? Kirim pesan pribadi ke Salibi dulu.'}},
{id:'cv',kw:[['cv',5],['resume',4],['curriculum',4],['riwayat hidup',4],['unduh cv',5],['download cv',5],['daftar riwayat',4]],
 a:function(){return 'Buka menu ☰ lalu pilih **Unduh CV**. CV dibuat otomatis dari data profil di web ini, jadi selalu mengikuti isi terbaru. Bisa dicetak atau disimpan sebagai PDF dari perangkatmu.'}},
{id:'sound',kw:[['suara',4],['lingkungan',4],['musik',3],['audio',3],['sound',3],['volume',3],['backsound',3],['malam misterius',5],['embun',3],['klik',3],['bunyi',3],['mute',3],['bising',2]],
 a:function(){return 'Ketuk tombol suara di **pojok kanan atas** → panel **Pengaturan Suara**:\n• **Suara Lingkungan** (Malam Misterius) — nyalakan/matikan\n• **Volume** — geser sesuai selera\n• **Suara Klik** — bunyi saat layar disentuh\n\nKalau tidak terdengar, cek volume HP dan mode senyap.'}},
{id:'contact',kw:[['kontak',5],['hubungi',5],['kirim pesan',5],['email',4],['wa',2],['whatsapp',4],['nomor',3],['telepon',3],['telpon',3],['instagram',3],['github',3],['linkedin',3],['chat pribadi',4],['pesan pribadi',4],['alamat',2],['lokasi',3],['domisili',3],['tinggal',2]],
 a:function(){var d=dd(),o=['Cara menghubungi Salibi:'];
  if(d.email)o.push('✉️ '+d.email);
  var wa=String(d.wa||'').replace(/\D/g,'');if(wa)o.push('💬 WhatsApp: +'+wa);
  if(d.instagram)o.push('📸 Instagram: '+d.instagram);
  if(d.github)o.push('💻 GitHub: '+d.github);
  if(d.linkedin)o.push('🔗 LinkedIn: '+d.linkedin);
  if(d.location)o.push('📍 '+d.location);
  o.push('\nPaling enak: menu ☰ → **Kontak & Kirim Pesan** (chat pribadi, hanya kamu & Salibi yang bisa baca; perlu masuk dengan akun yang emailnya sudah terverifikasi).');
  return o.join('\n')}},
{id:'intern',kw:[['magang',5],['pkl',5],['lowongan',4],['rekrut',4],['hire',4],['freelance',4],['kerja sama',4],['kerjasama',4],['status',2],['tersedia',3],['available',3],['lamaran',3]],
 a:function(){var d=dd();return 'Status Salibi saat ini: **'+(d.status||'Siap Magang / PKL')+'** ✅\nFokus: '+(d.focus||'Pengembangan Web & Aplikasi')+'.\nUntuk lamaran, undangan, atau kerja sama, kirim pesan lewat ☰ → **Kontak & Kirim Pesan**'+(d.email?' atau email ke '+d.email:'')+'.'}},
{id:'edu',kw:[['sekolah',4],['pendidikan',4],['jurusan',4],['kelas',3],['smk',4],['kuliah',3],['education',3]],
 a:function(){var d=dd();return '🎓 '+(d.school||'SMK Bina Informatika')+'\nJurusan: '+(d.major||'Teknik Jaringan Komputer & Telkom')+'\n'+(d.grade||'')+'\n\nRiwayat lengkap ada di menu ☰ → **Riwayat**.'}},
{id:'lang',kw:[['bahasa inggris',4],['english',4],['ganti bahasa',5],['bahasa indonesia',3],['translate',3],['terjemah',3],['language',3]],
 a:function(){return 'Ganti bahasa lewat menu ☰ → **Bahasa** (Indonesia / English). Aku sendiri bisa jawab dalam bahasa Inggris juga kalau kamu nanya pakai English 😉'}},
{id:'tour',kw:[['tur',4],['tour',4],['panduan',4],['tutorial',4],['cara pakai',4],['cara menggunakan',4],['fitur',3],['narasi',3],['keliling',3],['petunjuk',3]],
 a:function(){return 'Di beranda ada tombol **Tur** — narasi bersuara yang memandu kamu mengenal web ini dari awal sampai akhir (halaman utama, profil, proyek, chat, dan cara beli). Cocok kalau kamu baru pertama kali mampir 😄'}},
{id:'login',kw:[['login',5],['masuk',3],['daftar',4],['akun',4],['sign in',4],['sign up',4],['google',3],['logout',4],['keluar',3],['simpan chat',4],['riwayat chat',4]],
 a:function(){return 'Klik tombol **Masuk** di panel ini (atau saat mau beli / kirim pesan) lalu pilih **Lanjut dengan Google** atau daftar dengan email.\nSetelah masuk, obrolan kita **tersimpan di akunmu** — ganti HP pun chat tidak hilang. Kalau belum masuk, chat tetap tersimpan di browser ini.'}},
{id:'thanks',kw:[['makasih',4],['terima kasih',4],['terimakasih',4],['thanks',4],['thank you',4],['thx',3],['tengkyu',4]],
 a:function(){return 'Sama-sama! 😊 Kalau ada yang mau ditanyakan lagi, aku di sini.'}},
{id:'ack',kw:[['mantap',3],['oke',3],['ok',3],['sip',3],['siap',3],['keren',3],['nice',3],['wow',3],['wah',3],['good',3]],
 a:function(){return 'Siap 👍 Lanjut, mau bahas apa?'}},
{id:'bye',kw:[['dadah',4],['bye',4],['sampai jumpa',4],['sampai ketemu',4],['pamit',3]],
 a:function(){return 'Sampai jumpa! Semoga web ini membantu 👋'}}
];
var CONFUSE=['maksudnya','maksud','bingung','ga ngerti','gak ngerti','nggak ngerti','tidak paham','ngga paham','gimana','bagaimana','kenapa','mengapa','apa itu','apa artinya','jelaskan','jelasin','kok '];
var GENERIC_RX=/ (apa itu|apa sih|apa arti|apa maksud|artinya|jelaskan|jelasin|cara membuat|cara bikin|contoh kode|python|java|php|coding|ngoding|resep|sejarah|presiden|cuaca|berita|matematika|rumus|hitung|terjemahkan|lagu|film|tiktok|youtube|game|bola|saham|kripto|bitcoin|pelajaran|tugas sekolah|galau|curhat|capek|sedih) /;
var SELF_RX=/ (web ini|website ini|situs ini|portofolio ini|salibi|jubaidilah|asalibi|bili|kamu|disini|di sini) /;
var SMALLW=null;
function onlySmall(n){
  if(!SMALLW){SMALLW={};['hi','thanks','bye','ack'].forEach(function(id){INTENTS.forEach(function(it){if(it.id===id)it.kw.forEach(function(k){k[0].split(' ').forEach(function(w){SMALLW[w]=1})})})});
    'ya yaa yah yaaa kak kakak bili deh nih dong sih banget sekali banyak bang bro sis juga atas bantuannya bantuan nya gan min'.split(' ').forEach(function(w){SMALLW[w]=1})}
  return n.trim().split(' ').every(function(w){return SMALLW[w]})}
function lastWasAI(){var r=S.msgs.filter(function(m){return m.r==='b'&&m.i!=='welcome'});r=r[r.length-1];return !!r&&r.s==='a'}
function faq(q){
  var n=norm(q);if(n.length>180)return null;
  var best=null,bs=0;
  INTENTS.forEach(function(it){var s=0;
    it.kw.forEach(function(k){var w=' '+k[0];
      /* kata pendek (<=3 huruf) harus pas, kata panjang boleh berimbuhan: harga -> harganya */
      var hit=k[0].length<=3?n.indexOf(w+' ')>-1:n.indexOf(w)>-1;
      if(hit)s+=k[1]});
    if(s>bs){bs=s;best=it}});
  if(!best||bs<3)return null;
  var words=n.trim().split(' ').length;
  if(best.id==='thanks'||best.id==='hi'||best.id==='bye'||best.id==='ack'){
    /* sapaan/terima kasih hanya kalau SEMUA kata di pesan adalah sapaan/basa-basi; ada kata lain -> AI */
    if(words>5||String(q).indexOf('?')>-1||!onlySmall(n))return null}
  else{
    /* topik web hanya dijawab cepat kalau cocoknya kuat atau pesannya pendek; selebihnya biar AI yang memilah */
    if(!(bs>=5||words<=5))return null;
    if(words>9&&bs<8)return null;
    if(GENERIC_RX.test(n)&&!SELF_RX.test(n))return null;
    if(lastWasAI()&&bs<5)return null}
  var conf=CONFUSE.some(function(c){return n.indexOf(' '+c)>-1});
  if(conf&&bs<5)return null;
  return best.a()}

/* ============ PINDAH HALAMAN OTOMATIS (Bili membawa pengunjung ke bagian web) ============ */
var NAV={
 home:{n:'Beranda',lab:['beranda','home'],ids:['home','beranda']},
 profil:{n:'Profil',lab:['profil','profile'],ids:['profile','profil','about','tentang']},
 riwayat:{n:'Riwayat',lab:['riwayat','history','timeline'],ids:['history','riwayat','timeline']},
 keahlian:{n:'Keahlian',lab:['keahlian','skill','skills'],ids:['skills','skill','keahlian']},
 proyek:{n:'Proyek',lab:['proyek','hasil proyek','projects','project'],ids:['projects','project','proyek','works','showcase']},
 penghargaan:{n:'Penghargaan',lab:['penghargaan','awards','award'],ids:['awards','award','penghargaan','achievements']},
 kontak:{n:'Kontak',lab:['kontak','contact','hubungi saya'],ids:['contact','kontak']},
 cv:{n:'Unduh CV',lab:['unduh cv','download cv','cv'],ids:[]},
 bahasa:{n:'Bahasa',lab:['en','id'],ids:[]},
 suara:{n:'Pengaturan Suara',lab:[],ids:[],rx:/suara|sound|audio|volume|musik|speaker/i},
 tur:{n:'Tur',lab:['tur','tour','mulai tur'],ids:[]},
 beli:{n:'Beli Proyek',lab:['beli proyek','buy project'],ids:[],fb:'proyek'},
 video:{n:'Tonton Video',lab:['tonton video','watch video'],ids:[],fb:'home'}
};
var NAVV=/ (ganti|ubah|switch|matikan|hidupkan|buka|bukakan|bukain|bawa|bawakan|antar|antarkan|anter|arahkan|arahin|pindah|pindahkan|menuju|tunjukkan|tunjukin|tampilkan|tampilin|lihat|liat|kunjungi|navigasi|gulir|scroll|nyalakan|nyalain|open|show|take me|go to|ke halaman|ke bagian|ke menu|di mana|dimana|letak|letaknya|mana) /;
var NAVT=[['cv',/ (cv|resume|riwayat hidup) /],['bahasa',/ (ganti bahasa|ubah bahasa|bahasa inggris|english|bahasa indonesia) /],['suara',/ (pengaturan suara|suara lingkungan|suara klik|malam misterius|volume) /],['tur',/ (tur|tour|panduan) /],['beli',/ (beli|paypal|checkout|pembayaran) /],['video',/ (video) /],['kontak',/ (kontak|hubungi|kirim pesan|pesan pribadi|chat pribadi) /],['penghargaan',/ (penghargaan|prestasi|award|awards) /],['keahlian',/ (keahlian|skill|skills) /],['riwayat',/ (riwayat) /],['proyek',/ (proyek|project|projects|karya|portofolio|portfolio) /],['profil',/ (profil|profile|tentang saya) /],['home',/ (beranda|home|halaman utama) /]];
/* deteksi cepat tanpa AI: ada kata kerja "bawa/buka/lihat..." + nama bagian, pesan pendek */
function navLocal(text){
  var n=norm(text);if(n.trim().split(' ').length>10||!NAVV.test(n))return '';
  if(GENERIC_RX.test(n)&&!SELF_RX.test(n))return '';
  for(var i=0;i<NAVT.length;i++){
    if(NAVT[i][1].test(n)){
      if(NAVT[i][0]==='riwayat'&&/ chat /.test(n))return '';
      return NAVT[i][0]}}
  return ''}
function navSay(id){return 'Siap, aku bawa kamu ke **'+NAV[id].n+'** 👌'}
function inBili(el){try{return host.contains(el)}catch(e){return false}}
function navLabel(el){return String(el.getAttribute('aria-label')||el.title||el.textContent||'').replace(/\s+/g,' ').trim().toLowerCase().replace(/^[☰≡\s]+/,'')}
function navVis(el){var r=el.getBoundingClientRect(),cs=null;try{cs=getComputedStyle(el)}catch(e){}return r.width>0&&r.height>0&&(!cs||(cs.visibility!=='hidden'&&cs.display!=='none'))}
function navFind(labels,rx){
  var list=document.querySelectorAll('a,button,[role="button"],[role="tab"],[role="menuitem"],li,[onclick],[data-page],[data-target],[data-section],[data-tab],[data-go]'),best=null,bs=-1;
  for(var i=0;i<list.length;i++){
    var el=list[i];if(inBili(el))continue;
    if(el.tagName==='LI'&&el.querySelector('a,button'))continue;
    var t=navLabel(el);if(t.length>40||(!t&&!rx))continue;
    var exact=labels.indexOf(t)>-1,hit=exact;
    if(!hit&&rx)hit=rx.test(t+' '+(el.id||'')+' '+(typeof el.className==='string'?el.className:''));
    if(!hit)continue;
    var sc=(navVis(el)?4:0)+((el.tagName==='A'||el.tagName==='BUTTON')?2:0)+(exact?1:0);
    if(sc>bs){bs=sc;best=el}}
  return best}
function goTo(id){
  var d=NAV[id];if(!d)return false;
  var el=navFind(d.lab,d.rx),i,sec;
  if(el){
    try{el.click()}catch(e){return false}
    /* kalau halaman berganti tanpa menggulir, bawa ke awal bagian yang kini tampil */
    setTimeout(function(){for(var k=0;k<d.ids.length;k++){var x=document.getElementById(d.ids[k]);if(x&&!inBili(x)&&navVis(x)){try{x.scrollIntoView({behavior:'smooth',block:'start'})}catch(e){}break}}},380);
    return true}
  for(i=0;i<d.ids.length;i++){sec=document.getElementById(d.ids[i]);
    if(sec&&!inBili(sec)){try{sec.scrollIntoView({behavior:'smooth',block:'start'});return true}catch(e){}}}
  if(id==='home'){try{window.scrollTo({top:0,behavior:'smooth'});return true}catch(e){}}
  if(d.fb)return goTo(d.fb);
  return false}
/* jalankan perpindahan: tutup panel Bili supaya halaman tujuan kelihatan jelas */
function navAfter(id){
  var d=NAV[id];if(!d)return;
  var ok=false;try{ok=goTo(id)}catch(e){}
  if(ok){
    closePanel();
    tip.textContent='Membuka '+d.n+' ✅';tip.classList.add('show');
    setTimeout(function(){tip.classList.remove('show');setTimeout(function(){tip.textContent='Tanya Bili ✨'},400)},3200)}
  else{
    var m='Aku belum menemukan tombol **'+d.n+'** di halaman ini 😅 Coba buka lewat menu ☰ → **'+d.n+'**.';
    if(L.on)liveStop(m);else{say(m,false)}}}

/* ============ PAHAM KONTEKS: tentang Salibi/web ini, atau di luar itu ============ */
var OWN_RX=/ (salibi|jubaidilah|asalibi|pemilik|pemiliknya|owner|orangnya|beliau) /;
var LOOK_RX=/(ganteng|tampan|cakep|jelek|manis|imut|rupawan|handsome|ugly|cute|good looking|tampang|wajah|muka|penampilan|foto profil|fotonya|foto dia|foto salibi|rambut|senyum|badan)/;
var PERS_RX=/(umur|usia|pacar|jomblo|nikah|hobi|sifat|orangnya|lahir|ulang tahun|agama|cita cita|impian|orang tua|keluarga|gaji|jam tidur|makanan favorit)/;
var OPIN_RX=/(keren|hebat|pintar|pinter|baik|ramah|sombong|galak|lucu|asik|seru|jenius|bodoh|cupu|sibuk)/;
var QSIGN_RX=/( ga | gak | nggak | ngga | enggak | apa | apakah | kah | banget )/;
function ownerRecent(){var r=S.msgs.slice(-5,-1);return r.some(function(m){return OWN_RX.test(norm(m.t))})}
function ownerTopic(text){
  var n=norm(text);if(n.length>220)return '';
  var own=OWN_RX.test(n)||(/ (dia|doi) /.test(n)&&ownerRecent());
  if(!own)return '';
  if(LOOK_RX.test(n))return 'look';
  if(PERS_RX.test(n)||(OPIN_RX.test(n)&&(QSIGN_RX.test(n)||String(text).indexOf('?')>-1)))return 'owner';
  return ''}
var PHOTO=null;
function photoSrc(){
  var d=dd(),ks=['photo','foto','avatar','profilePhoto','profileImg','img','image','pic','picture'],i,v;
  for(i=0;i<ks.length;i++){v=d[ks[i]];if(typeof v==='string'&&(/^data:image\//.test(v)||/^(https?:)?\/\//.test(v)||/\.(jpe?g|png|webp)(\?|$)/i.test(v)))return v}
  var home=document.getElementById('home');if(!home)return '';
  var best='',area=0;
  Array.prototype.forEach.call(home.querySelectorAll('img'),function(im){
    var u=im.currentSrc||im.src,r=im.getBoundingClientRect();if(!u||r.width<60||r.height<60)return;
    var a=(im.naturalWidth||r.width)*(im.naturalHeight||r.height);if(a>area){area=a;best=u}});
  if(best)return best;
  Array.prototype.forEach.call(home.querySelectorAll('*'),function(el){
    var bg='';try{bg=getComputedStyle(el).backgroundImage}catch(e){}
    var m=bg&&bg.match(/url\(["']?([^"')]+)["']?\)/);if(!m)return;
    var r=el.getBoundingClientRect(),a=r.width*r.height;if(r.width>=80&&r.height>=80&&a>area){area=a;best=m[1]}});
  return best}
function toJpegB64(src){return new Promise(function(res){
  var im=new Image();im.crossOrigin='anonymous';
  im.onload=function(){try{var w=im.naturalWidth,h=im.naturalHeight,m=Math.min(1,768/Math.max(w,h)),c=document.createElement('canvas');
    c.width=Math.max(1,Math.round(w*m));c.height=Math.max(1,Math.round(h*m));c.getContext('2d').drawImage(im,0,0,c.width,c.height);
    res(c.toDataURL('image/jpeg',.82).split(',')[1]||null)}catch(e){res(null)}};
  im.onerror=function(){res(null)};im.src=src})}
async function getOwnerPhoto(){
  if(PHOTO)return PHOTO;
  var src=photoSrc();if(!src)return null;
  var b=await toJpegB64(src),mime='image/jpeg';
  if(!b){try{var r=await fetch(src,{mode:'cors'}),bl=await r.blob();mime=bl.type||'image/jpeg';
    b=await new Promise(function(res){var f=new FileReader();f.onload=function(){res(String(f.result).split(',')[1]||null)};f.onerror=function(){res(null)};f.readAsDataURL(bl)})}catch(e){b=null}}
  if(!b||b.length>1800000||!/^image\/(jpeg|png|webp)$/.test(mime))return null;
  PHOTO={mime:mime,data:b};return PHOTO}
/* aturan umum untuk Gemini: bedakan pertanyaan soal Salibi/web ini dengan topik umum */
var SCOPE='ATURAN BILI: Kamu asisten portofolio Salibi. (1) Kalau pertanyaan menyangkut Salibi atau web ini (termasuk pendapat/penilaian tentang dia), jawab isinya berdasarkan data di bawah dan hanya yang ada; jangan mengarang, kalau datanya tidak ada katakan jujur dan arahkan ke Kontak & Kirim Pesan. (2) Kalau topiknya di luar itu, jawab sebagai asisten umum biasa. (3) Jangan menjawab "sama-sama" kecuali pengunjung benar-benar berterima kasih. (4) Kamu BISA bersuara: tombol speaker di bawah jawaban membacakan jawaban dengan suara Gemini, dan tombol gelombang di kolom tulis membuka mode suara; jangan pernah bilang kamu tidak punya suara, kalau suara tidak keluar sarankan cek volume HP atau coba lagi. (5) Jawab nyambung dengan pertanyaan, singkat (2-4 kalimat), ramah dan sopan, bahasa mengikuti penanya.';
var LOOK_HINT='PERTANYAAN INI TENTANG PENAMPILAN SALIBI (pemilik web). Foto utama beranda web terlampir; itu foto profil pemilik. Beri penilaian jujur yang hangat dan positif berdasarkan apa yang terlihat (mis. rapi, senyum, gaya), tanpa merendahkan dan tanpa menebak ras, agama, kesehatan atau usia pasti. Boleh sedikit bercanda, lalu kaitkan singkat dengan portofolionya.';
var NOPHOTO_HINT='PERTANYAAN INI TENTANG PENAMPILAN SALIBI, tetapi fotonya tidak bisa dibaca saat ini. Jangan berpura-pura melihatnya. Jawab sopan dan ringan, sebutkan bahwa foto lengkapnya ada di Beranda web, dan arahkan pengunjung melihat sendiri.';
var OWNER_HINT='PERTANYAAN INI TENTANG SALIBI (pemilik web). Jawab dari data profil di bawah saja; untuk hal pribadi yang tidak tercantum, katakan datanya tidak ditampilkan di web dan sarankan bertanya lewat Kontak & Kirim Pesan.';

/* ============ LAPIS 2: AI (lewat Vercel Function) + PEMBATAS ============ */
function aiReady(){return BILI_API&&BILI_API.indexOf('NAMAKAMU')===-1&&/^https:\/\//.test(BILI_API)}
function todayKey(){var d=new Date();return d.getFullYear()+'-'+(d.getMonth()+1)+'-'+d.getDate()}
function readHour(){var now=Date.now(),a=[];try{a=JSON.parse(lsGet(LS_AI)||'[]')}catch(e){}return a.filter(function(t){return now-t<3600e3})}
function readDay(){var o=null;try{o=JSON.parse(lsGet(LS_DAY)||'null')}catch(e){}return(o&&o.d===todayKey())?o.n:0}
function aiLeftToday(){return Math.max(0,AI_PER_DAY-readDay())}
function nextMidnight(){var d=new Date();return new Date(d.getFullYear(),d.getMonth(),d.getDate()+1,0,0,0).getTime()}
function aiLimit(){ /* '' = boleh, 'hour' / 'day' = kena batas */
  if(readDay()>=AI_PER_DAY)return'day';
  if(readHour().length>=AI_PER_HOUR)return'hour';
  return''}
function aiSpend(){var a=readHour();a.push(Date.now());lsSet(LS_AI,JSON.stringify(a));lsSet(LS_DAY,JSON.stringify({d:todayKey(),n:readDay()+1}));drawQuota()}
function quotaMsg(){var r=resetInfo();
  return 'Jatah gratis AI hari ini sudah habis 😴\nCoba lagi **'+r.word+' jam '+r.wib+' '+tzTag()+'** ya. Sementara itu aku masih bisa jawab soal harga, CV, cara beli, suara, dan kontak.'}
/* --- pemutus otomatis: kalau Gemini bilang penuh, berhenti memanggil sementara (makin lama kalau berulang), tidak menembak terus --- */
function brkGet(k){var o=null;try{o=JSON.parse(lsGet(k)||'null')}catch(e){}if(!o||typeof o!=='object')o={u:0,n:0,t:0};if(Date.now()-(o.t||0)>6*3600e3)o.n=0;return o}
function brkOn(k){return brkGet(k).u>Date.now()}
function brkTrip(k,base,cap){var o=brkGet(k),n=Math.min(6,(o.n||0)+1),u=Date.now()+Math.min(base*Math.pow(2,n-1),6*3600e3);if(cap&&u>cap)u=cap;lsSet(k,JSON.stringify({u:u,n:n,t:Date.now()}));return u}
function brkClear(k){var o=brkGet(k);if(o.u||o.n)lsSet(k,JSON.stringify({u:0,n:0,t:0}))}
function waitTxt(ms){return ms>=120000?Math.ceil(ms/60000)+' menit':Math.max(1,Math.ceil(ms/1000))+' detik'}
/* --- hitungan suara Gemini (TTS) per pengunjung --- */
function ttsHourN(){var now=Date.now(),a=[];try{a=JSON.parse(lsGet(LS_TTS)||'[]')}catch(e){}return a.filter(function(t){return now-t<3600e3})}
function ttsDayN(){var o=null;try{o=JSON.parse(lsGet(LS_TTSDAY)||'null')}catch(e){}return(o&&o.d===todayKey())?o.n:0}
function ttsAllowed(n){n=n||1;if(!CLOUD_VOICE)return false;if(brkOn(LS_TTSOFF))return false;return ttsHourN().length+n<=TTS_PER_HOUR&&ttsDayN()+n<=TTS_PER_DAY}
function ttsSpend(){var a=ttsHourN();a.push(Date.now());lsSet(LS_TTS,JSON.stringify(a));lsSet(LS_TTSDAY,JSON.stringify({d:todayKey(),n:ttsDayN()+1}));try{drawVo()}catch(e){}}
/* reset sekali: hitungan jatah & pemutus lama (dari masa suara belum terdengar) dibersihkan supaya Gemini dicoba lagi */
(function(){try{if(lsGet('bili_tts_fix1')!=='1'){lsSet(LS_TTSOFF,'');lsSet(LS_TTS,'[]');lsSet(LS_TTSDAY,'');lsSet('bili_tts_fix1','1')}}catch(e){}})();
function ttsTrip(code){var cap=resetInfo().ts,u=brkTrip(LS_TTSOFF,30000,cap);if(/day|daily|harian/i.test(String(code||''))){var o=brkGet(LS_TTSOFF);lsSet(LS_TTSOFF,JSON.stringify({u:cap,n:o.n,t:Date.now()}))}}
var warmAt=0;
function warmAI(){if(Date.now()-warmAt<240000)return;warmAt=Date.now();try{fetch(BILI_API,{method:'OPTIONS',mode:'cors',keepalive:true}).catch(function(){})}catch(e){}
  if(CLOUD_VOICE){try{fetch(TTS_API,{method:'OPTIONS',mode:'cors',keepalive:true}).catch(function(){})}catch(e){}}}
async function askAI(voice,opt){
  opt=opt||{};
  if(!AI_ENABLED)return{t:'Bagian Assistant-ku sedang dijeda sementara oleh Salibi 🔌 Pertanyaan soal harga, CV, cara beli, suara, dan kontak tetap bisa kujawab langsung.',e:1};
  var cd=brkGet(LS_COOL);if(cd.u>Date.now())return{t:'Lagi ramai nih 🚦 Tunggu sekitar '+waitTxt(cd.u-Date.now())+' lalu coba lagi ya.',e:1};
  var until=+lsGet(LS_QUOTA)||0;
  if(until>Date.now())return{t:quotaMsg(),e:1};
  if(!aiReady())return{t:'Bagian Assistant-ku belum disambungkan oleh Salibi 🔌 Tapi pertanyaan soal harga, CV, cara beli, suara, dan kontak tetap bisa kujawab. Untuk hal lain, kirim pesan lewat ☰ → **Kontak & Kirim Pesan**.',e:1};
  var lim=aiLimit();
  if(lim==='day')return{t:'Jatah tanya AI-mu hari ini sudah habis (maks. '+AI_PER_DAY+' per hari) 🙏 Aktif lagi **besok jam '+hhmm(nextMidnight())+' '+tzTag()+'**. Pertanyaan soal web ini (harga, CV, cara beli, kontak) tetap bisa kujawab langsung.',e:1};
  if(lim==='hour')return{t:'Jatah tanya AI jam ini habis (maks. '+AI_PER_HOUR+' per jam) 😅 Aktif lagi **jam '+hhmm(readHour()[0]+3600e3)+' '+tzTag()+'**. Pertanyaan soal web ini (harga, CV, cara beli, kontak) tetap bisa kujawab langsung.',e:1};
  var hist=S.msgs.filter(function(m){return m.s!=='e'&&m.i!=='welcome'}).slice(-6).map(function(m){return{role:m.r==='u'?'user':'model',text:m.t}});
  var ac=new AbortController(),tm=setTimeout(function(){ac.abort()},(opt.image||opt.userImage)?46000:36000);
  try{
    var post=async function(url,body){var rr=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:ac.signal});var jj={};try{jj=await rr.json()}catch(e){}return{r:rr,j:jj}};
    var web='Web: '+location.origin+'\n'+buildCtx()+localNowCtx();
    var base=SCOPE+'\n'+(opt.extra?opt.extra+'\n':'')+web; /* hanya untuk api/look (membaca foto) */
    var o1=opt.userImage?await post(BILI_API,{messages:hist,ctx:web,hint:opt.extra||'',voice:!!voice,image:opt.userImage}):opt.image?await post(BILI_LOOK,{messages:hist,ctx:base,voice:!!voice,image:opt.image}):await post(BILI_API,{messages:hist,ctx:web,hint:opt.extra||'',voice:!!voice});
    if(opt.image&&!(o1.r.ok&&o1.j.text)&&o1.r.status!==429){ /* api/look belum terpasang / gagal -> jawab tanpa foto, jujur */
      o1=await post(BILI_API,{messages:hist,ctx:web,hint:NOPHOTO_HINT,voice:!!voice})}
    var r=o1.r,j=o1.j;
    if(r.ok&&j.text){aiSpend();brkClear(LS_COOL);return{t:String(j.text).slice(0,1500),s:'a',go:(j.go&&NAV[j.go])?j.go:''}}
    var er=j.error||'';
    if(er==='quota_day'||(er==='ratelimit'&&j.scope==='day')){lsSet(LS_QUOTA,String(resetInfo().ts));return{t:quotaMsg(),e:1}}
    if(er==='quota_min'||er==='ratelimit'||er==='quota'){var u2=brkTrip(LS_COOL,60000,resetInfo().ts);return{t:'Lagi ramai nih 🚦 Tunggu sekitar '+waitTxt(u2-Date.now())+' lalu coba lagi ya.',e:1}}
    if(r.status===413||er==='toolong')return{t:'Gambarnya terlalu besar \ud83d\ude4f Coba foto lain yang lebih kecil.',e:1};
    if(er==='config'||er==='origin')return{t:'Bili AI sedang disetel ulang oleh Salibi 🔧 Coba lagi nanti ya.',e:1};
    var cd=String(j.code||('HTTP '+r.status)).slice(0,40);
    return{t:'Maaf, Bili belum bisa menjawab sekarang (kode: '+cd+'). Ini gangguan di sisi layanan Gemini, bukan internetmu \ud83d\ude4f Coba kirim ulang sebentar lagi.',e:1};
  }catch(e){return{t:'Maaf, koneksi terputus atau waktu tunggu habis. Mohon periksa koneksi internet, lalu coba kirim ulang.',e:1}}
  finally{clearTimeout(tm)}}

/* satu pintu jawaban: jawaban cepat (gratis) dulu, baru AI */
async function respond(text,o){
  o=o||{};
  if(o.image){var ri=await askAI(o.voice,{userImage:o.image,extra:IMG_HINT});return{t:ri.t,s:ri.e?'e':'a',e:ri.e,go:''}}
  var tp=ownerTopic(text);
  var gl=(o.forceAI||tp)?'':navLocal(text);
  if(gl){await delay(o.voice?30:200);return{t:navSay(gl),s:'f',go:gl}}
  var ans=(o.forceAI||tp)?null:faq(text);
  if(ans){await delay(o.voice?30:220);return{t:ans,s:'f'}}
  var opt={};
  if(tp==='look'){var ph=null;try{ph=await getOwnerPhoto()}catch(e){}if(ph){opt.image=ph;opt.extra=LOOK_HINT}else opt.extra=NOPHOTO_HINT}
  else if(tp==='owner')opt.extra=OWNER_HINT;
  var r=await askAI(o.voice,opt);
  return{t:r.t,s:r.e?'e':'a',e:r.e,go:r.go||''}}

/* ============ PENYIMPANAN AKUN (Firebase Auth + Firestore, paket gratis Spark) ============ */
var cloud={ref:null,uid:null,tmr:0,fsP:null,busy:false};
function loadFS(){
  if(window.firebase&&firebase.firestore)return Promise.resolve();
  if(cloud.fsP)return cloud.fsP;
  cloud.fsP=new Promise(function(res,rej){var s=document.createElement('script');
    s.src='https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-compat.js';
    s.onload=res;s.onerror=function(){cloud.fsP=null;rej(new Error('fs'))};document.head.appendChild(s)});
  return cloud.fsP}
function pushCloud(){
  if(!cloud.ref)return Promise.resolve();
  var pk={msgs:S.msgs.filter(function(m){return m.s!=='e'}).slice(-MAX_KEEP).map(cleanMsg).filter(Boolean),threads:packThreads()};
  var js=JSON.stringify(pk);
  while(js.length>280000&&pk.threads&&pk.threads.length>1){pk.threads.pop();js=JSON.stringify(pk)}
  var data={d:js,t:firebase.database.ServerValue.TIMESTAMP};
  setSync('saving');
  return cloud.ref.set(data).then(function(){setSync('ok')}).catch(function(e){console.warn('[Bili] simpan akun gagal',e&&e.code);setSync('err')})}
function schedulePush(){if(!cloud.ref)return;clearTimeout(cloud.tmr);cloud.tmr=setTimeout(pushCloud,1500)}
async function attach(u){
  if(cloud.uid===u.uid&&cloud.ref)return;
  try{
    setSync('saving');
    /* riwayat disimpan di akun pemilik masing-masing: Realtime Database, jalur pribadi biliHist/<uid> */
    var ref=BK.db.ref('biliHist/'+u.uid);
    var snap=await ref.once('value');
    var rd={};try{var sv=snap.val();if(sv&&typeof sv.d==='string')rd=JSON.parse(sv.d)||{}}catch(e){rd={}}
    var th=(Array.isArray(rd.threads)?rd.threads:[]).map(cleanThread).filter(Boolean);
    var legacy=normList(rd.msgs||[]);
    if(!th.length&&legacy.some(function(m){return m.r==='u'}))th=[cleanThread({id:'lama',msgs:legacy})];
    cloud.uid=u.uid;cloud.ref=ref;
    S.threads=th;
    var loc=S.msgs.filter(function(m){return m.s!=='e'});
    var dup=th.some(function(t){var ids={};t.msgs.forEach(function(m){ids[m.i]=1});return loc.every(function(m){return m.i==='welcome'||ids[m.i]})});
    if(loc.some(function(m){return m.r==='u'})&&!dup){var nt=cleanThread({id:uid(),msgs:loc});if(nt){S.threads.unshift(nt);S.tid=nt.id;S.msgs=nt.msgs.slice()}}
    else{S.tid=null;S.msgs=[WELCOME]}
    saveLocal();renderAll();drawDash();
    await pushCloud();
  }catch(e){console.warn('[Bili] sambung akun gagal',e&&e.code||e);cloud.ref=null;setSync('err')}}
function waitBK(cb,n){
  n=n||0;
  try{if(typeof BK!=='undefined'&&BK&&BK.auth){cb(BK.auth);return}}catch(e){}
  if(n<150)setTimeout(function(){waitBK(cb,n+1)},250)}
function onUser(u){
  if(u&&!u.isAnonymous&&u.email){
    S.user={uid:u.uid,email:u.email,name:u.displayName||u.email.split('@')[0]};
    drawAcc();drawDash();attach(u)
  }else{S.user=null;S.threads=[];S.tid=null;cloud.ref=null;cloud.uid=null;setSync('off');drawAcc();drawDash()}}
function openLogin(){
  try{if(window.pfAuth&&pfAuth.open){pfAuth.open({reason:'bili'});return}}catch(e){}
  say('Fitur masuk belum siap, muat ulang halaman lalu coba lagi ya.',true)}
async function doLogout(){
  try{clearTimeout(cloud.tmr);await pushCloud()}catch(e){}
  lsDel(LS_KEY);
  try{await BK.auth.signOut()}catch(e){}
  try{location.reload()}catch(e){}}

/* ============ TAMPILAN (Shadow DOM supaya CSS web tidak bentrok) ============ */
var host=document.createElement('div');host.id='biliHost';host.style.cssText='position:fixed;left:0;top:0;width:0;height:0;z-index:2147482000';document.body.appendChild(host);
var root=host.attachShadow({mode:'open'});
var CSS=`
:host{all:initial}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
.w{font-family:"Plus Jakarta Sans",system-ui,-apple-system,"Segoe UI",sans-serif;color:#eef4ff;--a:#4b8cff;--b:#7d7dee;--c:#5fd0ff;--i:#e8f0ff;--t2:#c6d3f2;--t3:#8fa0cf;--ln:rgba(120,160,255,.3)}
.hx{clip-path:polygon(50% 0,93% 25%,93% 75%,50% 100%,7% 75%,7% 25%)}
.fab{position:fixed;right:max(14px,env(safe-area-inset-right));bottom:max(18px,calc(env(safe-area-inset-bottom) + 12px));z-index:64;width:62px;height:62px;padding:0;border:0;background:none;cursor:pointer;display:none;filter:drop-shadow(0 8px 18px rgba(0,0,0,.5)) drop-shadow(0 0 14px rgba(75,140,255,.55));animation:flo 4.6s ease-in-out infinite;transition:opacity .25s,transform .25s}
.fab.on{display:block}.fab.hide{opacity:0;pointer-events:none;transform:scale(.6)}.fab:active{transform:scale(.94)}
.ring{position:absolute;inset:0;overflow:hidden;background:#060b1f}
.spin{position:absolute;left:-30%;top:-30%;width:160%;height:160%;background:conic-gradient(from 0deg,var(--a),transparent 28%,var(--c) 52%,#fff 74%,var(--a));animation:rot 5.5s linear infinite}
.core{position:absolute;inset:3px;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 30% 22%,#1f4aa8,#050a1c 72%)}
.core svg{width:56%;height:56%;overflow:visible}
.st1{animation:tw 2.8s ease-in-out infinite;transform-origin:12px 12px}.st2{animation:tw 2.8s ease-in-out .9s infinite;transform-origin:19px 5px}
.ai{position:absolute;left:50%;right:auto;transform:translateX(-50%);bottom:-11px;white-space:nowrap;font:800 8px/1 "Space Grotesk",system-ui,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#fff;padding:3px 7px;border-radius:8px;background:linear-gradient(135deg,var(--a),var(--b));border:1.5px solid #050a1c}
.pulse{position:absolute;inset:-6px;border-radius:50%;background:radial-gradient(circle,rgba(75,140,255,.38),transparent 68%);animation:pu 3.2s ease-out infinite;pointer-events:none;z-index:-1}
.tip{position:fixed;right:calc(max(14px,env(safe-area-inset-right)) + 72px);bottom:max(34px,calc(env(safe-area-inset-bottom) + 28px));z-index:64;padding:9px 14px;border-radius:14px;font-size:12.5px;font-weight:600;color:var(--i);background:rgba(6,11,32,.88);border:1px solid var(--ln);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);box-shadow:0 8px 24px -8px rgba(0,0,0,.6);opacity:0;transform:translateX(8px);pointer-events:none;transition:.35s;white-space:nowrap}
.tip.show{opacity:1;transform:none}
.scrim{display:none!important}
.panel{position:fixed;right:max(10px,env(safe-area-inset-right));bottom:max(10px,env(safe-area-inset-bottom));width:min(400px,calc(100vw - 20px));height:min(660px,calc(100vh - 70px));height:min(660px,calc(100dvh - 70px));z-index:66;display:none;flex-direction:row;overflow:hidden;border-radius:26px;border:1.5px solid var(--ln);background:linear-gradient(180deg,rgba(7,15,46,.97),rgba(4,9,28,.98));backdrop-filter:blur(18px) saturate(1.3);-webkit-backdrop-filter:blur(18px) saturate(1.3);box-shadow:inset 0 1px 0 rgba(255,255,255,.14),0 26px 64px -18px rgba(0,0,0,.8),0 0 40px rgba(75,140,255,.22)}
.panel.open{display:flex;animation:pop .3s cubic-bezier(.2,.9,.3,1.15)}
.main{position:relative;flex:1;min-width:0;display:flex;flex-direction:column;overflow:hidden}
.dash{position:absolute;left:0;top:0;bottom:0;width:min(284px,82%);z-index:9;display:none;flex-direction:column;background:linear-gradient(180deg,#071448,#040a26);border-right:1px solid var(--ln);transform:translateX(-104%);transition:transform .28s cubic-bezier(.2,.9,.3,1)}
.panel.lg .dash{display:flex}.panel.lg.dsh .dash{transform:none;box-shadow:12px 0 30px -10px rgba(0,0,0,.6)}
.dscrim{position:absolute;inset:0;z-index:8;background:rgba(2,5,16,.5);display:none}.panel.lg.dsh .dscrim{display:block}
.dh{padding:16px 14px 10px;border-bottom:1px solid rgba(120,160,255,.14)}.dh b{display:block;font:800 13px "Space Grotesk",system-ui,sans-serif;letter-spacing:.12em;color:#fff}.dh small{display:block;margin-top:4px;font-size:10.5px;color:var(--t3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dn{margin:12px 12px 6px;padding:11px 14px;border-radius:14px;border:1px dashed rgba(120,160,255,.6);background:rgba(75,140,255,.12);color:#fff;font:700 12.5px "Plus Jakarta Sans",system-ui,sans-serif;cursor:pointer;text-align:left}
.dl{flex:1;overflow-y:auto;padding:4px 8px 12px;scrollbar-width:thin;scrollbar-color:rgba(120,160,255,.3) transparent}
.dg{margin:12px 8px 4px;font:700 9.5px "Space Grotesk",system-ui,sans-serif;letter-spacing:.14em;color:var(--t3);text-transform:uppercase}
.dt{display:flex;align-items:center;gap:6px;padding:9px 10px;margin:2px 0;border-radius:12px;cursor:pointer;color:var(--t2);font-size:12.5px;line-height:1.3}
.dt span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dt:hover{background:rgba(255,255,255,.06)}.dt.cur{background:rgba(75,140,255,.2);color:#fff}
.dt button{flex:none;width:24px;height:24px;border:0;border-radius:8px;background:transparent;color:var(--t3);font-size:15px;line-height:1;cursor:pointer}.dt button:hover{background:rgba(239,68,68,.2);color:#ff9a9a}
.de{padding:18px 14px;font-size:11.5px;line-height:1.5;color:var(--t3);text-align:center}
.df{padding:10px 14px 14px;border-top:1px solid rgba(120,160,255,.14);font-size:10.5px;color:var(--t3)}
.panel:not(.lg) #bMenu{display:none}
.cov{position:relative;flex:none;padding:13px 12px 10px 14px;overflow:hidden;background:radial-gradient(120% 150% at 0% 0%,rgba(59,130,246,.42),transparent 58%),radial-gradient(90% 130% at 100% 100%,rgba(95,208,255,.22),transparent 62%),linear-gradient(180deg,#071448,#050b2a)}
.cov:after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:linear-gradient(90deg,transparent,#3b82f6 30%,#5fd0ff 70%,transparent);box-shadow:0 0 14px rgba(75,140,255,.85)}
.top{position:relative;display:flex;align-items:center;gap:10px}
.av{position:relative;width:48px;height:48px;flex:none}.lgr{position:absolute;inset:0;overflow:hidden;background:#060b1f;clip-path:polygon(50% 2%,91.5% 26%,91.5% 74%,50% 98%,8.5% 74%,8.5% 26%)}.lgo{position:absolute;inset:0;width:100%;height:100%;overflow:visible;display:block}
.ti{flex:1;min-width:0}
.ti b{display:flex;align-items:center;gap:7px;font:800 23px/1 "Space Grotesk",system-ui,sans-serif;letter-spacing:.03em;background:linear-gradient(135deg,#fff 0%,#a9c8ff 50%,#5fd0ff 100%);-webkit-background-clip:text;background-clip:text;color:transparent}
.ti b i{font-style:normal;font:800 10px/1 "Space Grotesk",system-ui,sans-serif;color:#fff;-webkit-text-fill-color:#fff;padding:3px 6px;border-radius:7px;background:linear-gradient(135deg,var(--a),var(--b));letter-spacing:.06em}
.ti small{display:block;margin-top:5px;font-size:11px;color:var(--t2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ib{position:relative;width:34px;height:34px;flex:none;border-radius:11px;border:1px solid var(--ln);background:rgba(255,255,255,.06);color:var(--i);cursor:pointer;display:flex;align-items:center;justify-content:center;transition:.2s}
.ib:hover{border-color:var(--a);background:rgba(75,140,255,.16)}
.ib svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.ib.vo .sl{display:none}.ib.vo.off .wv{display:none}.ib.vo.off .sl{display:block}.ib.vo.off{color:var(--t3)}
.sts{position:relative;display:flex;align-items:center;gap:8px;margin-top:10px;font-size:10.5px;color:var(--t2)}
.dot{width:7px;height:7px;border-radius:50%;background:#4ade80;box-shadow:0 0 8px #4ade80}
.wave{display:inline-flex;align-items:flex-end;gap:2px;height:13px;margin-left:auto}
.wave i{width:3px;height:3px;border-radius:2px;background:linear-gradient(#4b8cff,#5fd0ff);opacity:.55}
.sp .wave i{opacity:1;animation:wv .85s ease-in-out infinite}
.wave i:nth-child(2){animation-delay:.12s}.wave i:nth-child(3){animation-delay:.24s}.wave i:nth-child(4){animation-delay:.36s}.wave i:nth-child(5){animation-delay:.48s}
.acc{display:flex;align-items:center;gap:8px;padding:7px 14px;font-size:11px;color:var(--t2);background:rgba(75,140,255,.08);border-bottom:1px solid rgba(120,160,255,.14)}
.acc span{flex:1;min-width:0;line-height:1.35}.acc b{color:var(--i)}
.acc button{flex:none;padding:5px 11px;border-radius:9px;border:1px solid var(--ln);background:rgba(75,140,255,.16);color:var(--i);font:700 11px "Plus Jakarta Sans",system-ui,sans-serif;cursor:pointer}
.msgs{flex:1;overflow-y:auto;overscroll-behavior:contain;padding:14px 12px 6px;display:flex;flex-direction:column;gap:10px;-webkit-user-select:text;user-select:text;scrollbar-width:thin;scrollbar-color:rgba(120,160,255,.35) transparent}
.row{display:flex;flex-direction:column;max-width:88%}.row.u{align-self:flex-end;align-items:flex-end}.row.b{align-self:flex-start}
.bb{padding:10px 13px;border-radius:18px;font-size:13.5px;line-height:1.5;word-break:break-word;overflow-wrap:anywhere}
.row.b .bb{border-top-left-radius:6px;background:rgba(255,255,255,.07);border:1px solid rgba(120,160,255,.22)}
.row.u .bb{border-top-right-radius:6px;color:#fff;font-weight:600;background:linear-gradient(135deg,#3b82f6,#5b7cf0)}
.bb b{color:#fff}
.sr{display:flex;align-items:center;gap:8px;margin:3px 4px 0;font-size:9.5px;letter-spacing:.04em;color:var(--t3)}
.act{display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin:4px 2px 0}
.act button{padding:3px 8px;border-radius:999px;border:1px solid rgba(120,160,255,.26);background:rgba(255,255,255,.05);color:var(--t2);font:600 10px "Plus Jakarta Sans",system-ui,sans-serif;cursor:pointer;transition:.18s}
.act button:hover{border-color:var(--a);background:rgba(75,140,255,.18);color:#fff}
.act button.del:hover{border-color:rgba(239,68,68,.5);background:rgba(239,68,68,.18);color:#ff9a9a}
.edbox{width:100%;margin-top:4px;padding:8px;border-radius:14px;border:1px solid var(--a);background:rgba(6,13,38,.92)}
.edbox textarea{width:100%;resize:none;min-height:46px;max-height:110px;border:0;background:transparent;color:#fff;font:500 12.5px/1.4 "Plus Jakarta Sans",system-ui,sans-serif;outline:none}
.edact{display:flex;gap:6px;justify-content:flex-end;margin-top:6px}
.edact button{padding:4px 10px;border-radius:9px;border:1px solid var(--ln);background:rgba(255,255,255,.07);color:var(--i);font:700 11px "Plus Jakarta Sans",system-ui,sans-serif;cursor:pointer}
.edact button.ok{border:0;color:#fff;background:linear-gradient(135deg,#3b82f6,#5b7cf0)}
.toast{position:absolute;left:50%;bottom:84px;transform:translateX(-50%) translateY(8px);z-index:10;padding:6px 12px;border-radius:999px;border:1px solid var(--ln);background:rgba(7,15,46,.95);color:#fff;font-size:11px;font-weight:600;opacity:0;pointer-events:none;transition:.22s;white-space:nowrap}
.toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
.rp{padding:2px 8px;border-radius:999px;border:1px solid var(--ln);background:rgba(75,140,255,.1);color:var(--i);font:600 10px "Plus Jakarta Sans",system-ui,sans-serif;cursor:pointer}
.ia{display:flex;align-items:center;flex-wrap:wrap;margin:3px 0 0 -6px}
.ia button{width:34px;height:32px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--t3);display:flex;align-items:center;justify-content:center;cursor:pointer;transition:.18s}
.ia button svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
.ia button:hover{background:rgba(75,140,255,.16);color:#fff}
.ia button.on{color:var(--c)}
.ia button.on svg{fill:currentColor;fill-opacity:.28}
.ia button.dn svg{transform:scaleY(-1)}
.sp .ia button.spk.cur{color:var(--c);animation:icp 1.2s ease-in-out infinite}
@keyframes icp{50%{opacity:.45}}
.mr{display:none;gap:6px;margin:2px 2px 0}.mr.open{display:flex}
.mr button{padding:3px 10px;border-radius:999px;border:1px solid rgba(120,160,255,.26);background:rgba(255,255,255,.05);color:var(--t2);font:600 10px "Plus Jakarta Sans",system-ui,sans-serif;cursor:pointer;transition:.18s}
.mr button:hover{border-color:var(--a);background:rgba(75,140,255,.18);color:#fff}
.mr button.del:hover{border-color:rgba(239,68,68,.5);background:rgba(239,68,68,.18);color:#ff9a9a}
.mo{align-self:flex-start;margin:-4px 0 0 2px}.mo button{padding:6px 11px;border-radius:999px;border:1px dashed rgba(120,160,255,.6);background:transparent;color:var(--i);font:600 11px "Plus Jakarta Sans",system-ui,sans-serif;cursor:pointer}
.dots{display:inline-flex;gap:4px;padding:2px 0}.dots i{width:6px;height:6px;border-radius:50%;background:var(--a);animation:db 1.1s infinite}.dots i:nth-child(2){animation-delay:.15s}.dots i:nth-child(3){animation-delay:.3s}
.chips{display:flex;gap:6px;overflow-x:auto;padding:6px 12px 8px;scrollbar-width:none}.chips::-webkit-scrollbar{display:none}
.chips button{flex:none;padding:7px 12px;border-radius:999px;border:1px solid var(--ln);background:rgba(255,255,255,.06);color:var(--i);font:600 11.5px "Plus Jakarta Sans",system-ui,sans-serif;cursor:pointer;white-space:nowrap;transition:.2s}
.chips button:hover{border-color:var(--a);background:rgba(75,140,255,.16)}

/* ===== kotak tulis ala Gemini: teks di atas, tombol mic + gelombang di kanan bawah ===== */
.cp{margin:4px 10px 6px;padding:10px 10px 8px 14px;border-radius:26px;border:1px solid var(--ln);background:rgba(8,16,48,.85);box-shadow:inset 0 1px 0 rgba(255,255,255,.06)}
.cp:focus-within{border-color:var(--a);box-shadow:0 0 0 3px rgba(75,140,255,.2)}
.cp textarea{display:block;width:100%;resize:none;max-height:96px;min-height:24px;padding:2px 0 6px;border:0;background:transparent;color:#f4f8ff;font:500 14.5px/1.4 "Plus Jakarta Sans",system-ui,sans-serif;outline:none;-webkit-user-select:text;user-select:text}
.cp textarea::placeholder{color:var(--t3)}
.cr{display:flex;align-items:center;gap:8px}
.qt{flex:1;min-width:0;font-size:10.5px;color:var(--t3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qt.low{color:#fbbf6a}
.mic{width:42px;height:42px;flex:none;border:0;border-radius:50%;background:transparent;color:var(--i);cursor:pointer;display:flex;align-items:center;justify-content:center;transition:.2s}
.mic:hover{background:rgba(255,255,255,.08)}
.mic.rec{background:rgba(239,68,68,.22);color:#ff8a8a;animation:rc 1.1s ease-in-out infinite}
.mic svg,.live svg,.sd svg{width:21px;height:21px;fill:none;stroke:currentColor;stroke-width:2.1;stroke-linecap:round;stroke-linejoin:round}
.live,.sd{width:46px;height:46px;flex:none;border:0;border-radius:50%;cursor:pointer;color:#fff;background:linear-gradient(135deg,#3b82f6,#5fb4ff);display:flex;align-items:center;justify-content:center;box-shadow:0 6px 16px -6px rgba(75,140,255,.85);transition:.2s}
.live:active,.sd:active{transform:scale(.93)}
.sd{display:none}.sd:disabled{opacity:.45;cursor:default}
.cp.has .sd{display:flex}.cp.has .live{display:none}
.ft{padding:0 14px 10px;font-size:9.5px;line-height:1.4;color:var(--t3);text-align:center}

/* ===== MODE SUARA: bar suara ada DI DALAM panel Bili (tanpa papan baru). Kotak tulis berganti jadi bar suara, obrolan tetap terlihat di atasnya ===== */
.panel.lvon .chips,.panel.lvon .cp,.panel.lvon .ft{display:none}
.lv{position:relative;z-index:6;flex:none;display:none;flex-direction:column;color:var(--i)}
.lv.on{display:flex;animation:lvup .26s ease}
.lvh{flex:none;display:flex;align-items:center;justify-content:center;padding:6px 14px 2px}
.lvh .lvm{display:none}
.lvh em{font-style:normal;font:600 10.5px "Plus Jakarta Sans",system-ui,sans-serif;color:var(--t3);letter-spacing:.02em}
.lvc{flex:none;max-height:3.9em;overflow:hidden;padding:2px 20px 8px;text-align:center;font:500 13px/1.45 "Plus Jakarta Sans",system-ui,sans-serif;color:var(--t2);word-break:break-word}
.lvc:empty,.lv.speak .lvc{display:none}
.lvbar{position:relative;flex:none;margin:2px 10px calc(10px + env(safe-area-inset-bottom));height:56px;border-radius:28px;border:1px solid var(--ln);background:rgba(8,16,48,.9);display:flex;align-items:center;justify-content:space-between;padding:0 8px;box-shadow:inset 0 1px 0 rgba(255,255,255,.06);overflow:hidden}
.lvbar:after{content:"";position:absolute;left:-10%;right:-10%;bottom:-15px;height:24px;border-radius:50%;filter:blur(8px);background:linear-gradient(90deg,#2f5fc4,#4b8cff,#5fd0ff,#2f5fc4,#7d7dee,#2f5fc4);background-size:200% 100%;opacity:.55;animation:lvg 4s linear infinite;pointer-events:none}
.lv.listen .lvbar:after{animation-duration:2.6s}
.lv.think .lvbar:after{animation-duration:1s;height:30px}
.lv.speak .lvbar:after{animation:lvg 1.8s linear infinite,lvp .9s ease-in-out infinite}
.lvbar button,.lvbar .lvd{position:relative;z-index:1;width:38px;height:38px;flex:none;border:0;padding:0;border-radius:50%;background:transparent;color:var(--i);display:flex;align-items:center;justify-content:center}
.lvbar button{cursor:pointer;transition:.2s}.lvbar button:active{background:rgba(255,255,255,.1)}
.lvbar .lvd{opacity:.7}
.lvbar svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.lvs{position:relative;z-index:1;flex:1;min-width:0;padding:0 4px;font:500 13.5px "Plus Jakarta Sans",system-ui,sans-serif;color:var(--t2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:center}
.lv.listen #orb{background:rgba(75,140,255,.22);color:#a9ccff}
@keyframes lvg{to{background-position:200% 0}}
@keyframes lvp{0%,100%{transform:scaleY(.8)}50%{transform:scaleY(1.25)}}
@keyframes lvup{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.lvbar:after{animation:none!important}.lv.on{animation:none}}

.cf{position:absolute;inset:0;z-index:8;display:none;align-items:center;justify-content:center;padding:22px;background:rgba(2,5,16,.74);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px)}.cf.on{display:flex}
.cb{width:100%;padding:18px;border-radius:18px;border:1px solid var(--ln);background:rgba(8,13,38,.97);text-align:center}.cb p{margin:0 0 14px;font-size:13px;line-height:1.5;color:var(--i)}.cb div{display:flex;gap:8px;justify-content:center}
.cb button{padding:9px 18px;border-radius:12px;border:1px solid var(--ln);background:rgba(255,255,255,.07);color:var(--i);font:700 12.5px "Plus Jakarta Sans",system-ui,sans-serif;cursor:pointer}.cb button#cfY{color:#fff;border:0;background:linear-gradient(135deg,#3b82f6,#5b7cf0)}
@keyframes flo{0%,100%{transform:translateY(0)}50%{transform:translateY(-7px)}}
@keyframes rot{to{transform:rotate(360deg)}}@keyframes tw{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.55;transform:scale(.82)}}
@keyframes wv{0%,100%{height:3px}50%{height:13px}}
@keyframes pu{0%{transform:scale(.8);opacity:.9}100%{transform:scale(1.6);opacity:0}}
@keyframes pop{from{opacity:0;transform:translateY(16px) scale(.96)}to{opacity:1;transform:none}}
@keyframes db{0%,80%,100%{transform:translateY(0);opacity:.5}40%{transform:translateY(-4px);opacity:1}}
@keyframes rc{0%,100%{box-shadow:0 0 0 0 rgba(239,68,68,.5)}50%{box-shadow:0 0 0 9px rgba(239,68,68,0)}}
@keyframes orbL{0%,100%{transform:scale(1)}50%{transform:scale(1.07)}}
@keyframes orbT{to{transform:rotate(360deg) scale(.94)}}
@keyframes orbS{0%,100%{transform:scale(.97)}50%{transform:scale(1.13)}}
@keyframes ripple{0%{transform:scale(.9);opacity:.8}100%{transform:scale(1.55);opacity:0}}
@media (prefers-reduced-motion:reduce){.fab,.spin,.st1,.st2,.pulse,.dots i,.wave i,.orb,.orb:before,.orb:after,.mic.rec{animation:none!important}.panel.open,.lv.on{animation:none}}
/* ===== TOMBOL BILI: pinggir hexagon bercahaya lembut + gelembung sapaan "Tanya Bili 👋" ===== */
.fab{filter:none}
.fab .fh{position:absolute;inset:0;filter:drop-shadow(0 6px 14px rgba(0,0,0,.5)) drop-shadow(0 0 7px rgba(75,140,255,.3))}
.fab .spin{background:conic-gradient(from 0deg,#2d58b8 0deg,#4b8cff 70deg,#8db6ff 130deg,#4b8cff 190deg,#2d58b8 250deg,#2d58b8 360deg);animation:rot 10s linear infinite}
.fab .pulse{background:radial-gradient(circle,rgba(75,140,255,.2),transparent 68%)}
.fab .hi{position:absolute;right:4px;bottom:calc(100% + 9px);padding:11px 14px;border-radius:18px;font:500 13.5px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#fff;white-space:nowrap;background:rgba(104,112,140,.7);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);box-shadow:0 8px 22px -6px rgba(0,0,0,.45),inset 0 0 0 1px rgba(255,255,255,.14);opacity:0;transform:translateY(6px);transition:opacity .35s ease .4s,transform .35s ease .4s;pointer-events:none}
.fab .hi:after{content:"";position:absolute;right:20px;top:100%;width:15px;height:9px;background:inherit;clip-path:polygon(0 0,100% 0,72% 100%)}
.fab .hi.show{opacity:1;transform:none;pointer-events:auto}
@media (prefers-reduced-motion:reduce){.fab .spin{animation:none!important}.fab .hi{transition:none}}
/* ===== IKON TOPIK: lencana hexagon kaca (sama dengan logo Bili) berisi ikon garis, pengganti emoji ===== */
.chips button{display:inline-flex;align-items:center;gap:8px;padding:5px 13px 5px 6px}
.chips button:active{transform:scale(.97)}
.ci{position:relative;flex:none;width:25px;height:25px;display:grid;place-items:center}
.ci:before,.ci:after{content:"";position:absolute;clip-path:polygon(50% 0,93% 25%,93% 75%,50% 100%,7% 75%,7% 25%)}
.ci:before{inset:0;background:linear-gradient(150deg,rgba(150,200,255,.9),rgba(75,140,255,.28) 55%,rgba(125,125,238,.55))}
.ci:after{inset:1.2px;background:radial-gradient(circle at 30% 22%,#1d4299,#07123a 78%)}
.ci svg{position:relative;z-index:1;width:13px;height:13px;fill:none;stroke:var(--c);stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.chips button:hover .ci svg{stroke:#fff}
/* ===== lampiran gambar (tombol + dan kamera) ===== */
.att{display:none;align-items:center;gap:10px;margin:0 12px 6px;padding:6px 8px;border-radius:14px;border:1px solid var(--ln);background:rgba(255,255,255,.06)}
.att.on{display:flex}
.att img{width:42px;height:42px;object-fit:cover;border-radius:10px;flex:none}
.att span{flex:1;min-width:0;font-size:11.5px;line-height:1.35;color:var(--t2)}
.att button{flex:none;width:28px;height:28px;border:0;border-radius:50%;background:rgba(255,255,255,.08);color:var(--i);cursor:pointer;display:flex;align-items:center;justify-content:center}
.att button svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round}
.lvbar #bAtt.has,.lvbar #bCam.has{color:var(--c)}
/* ===== GELOMBANG SUARA di header: 11 batang warna-warni (biru, indigo, ungu, cyan) senada logo tas; bergerak hanya saat Bili bicara ===== */
.sts .wave{gap:2.5px;height:20px;align-items:center;padding:0 2px;filter:drop-shadow(0 0 5px rgba(95,160,255,.35))}
.sts .wave i{width:3px;height:4px;border-radius:3px;opacity:.5;background:linear-gradient(180deg,var(--w1,#5fd0ff),var(--w2,#4b8cff));animation:wvI 2.8s ease-in-out infinite;transform-origin:center}
.sts .wave i:nth-child(1){--w1:#5fd0ff;--w2:#4b8cff;--h:9px}
.sts .wave i:nth-child(2){--w1:#6fb8ff;--w2:#4b8cff;--h:14px}
.sts .wave i:nth-child(3){--w1:#8db6ff;--w2:#6a7cf5;--h:19px}
.sts .wave i:nth-child(4){--w1:#a9a6ff;--w2:#7d6cf0;--h:12px}
.sts .wave i:nth-child(5){--w1:#c2a3ff;--w2:#8b5cf6;--h:20px}
.sts .wave i:nth-child(6){--w1:#d2a8ff;--w2:#9a6bf5;--h:16px}
.sts .wave i:nth-child(7){--w1:#c2a3ff;--w2:#8b5cf6;--h:20px}
.sts .wave i:nth-child(8){--w1:#a9a6ff;--w2:#7d6cf0;--h:12px}
.sts .wave i:nth-child(9){--w1:#8db6ff;--w2:#6a7cf5;--h:19px}
.sts .wave i:nth-child(10){--w1:#6fb8ff;--w2:#4b8cff;--h:14px}
.sts .wave i:nth-child(11){--w1:#5fd0ff;--w2:#4b8cff;--h:9px}
.sts .wave i:nth-child(odd){animation-delay:.2s}.sts .wave i:nth-child(3n){animation-delay:.55s}.sts .wave i:nth-child(4n){animation-delay:1.1s}
.sp .sts .wave i{opacity:1;animation:wvS .9s ease-in-out infinite;box-shadow:0 0 6px rgba(125,140,255,.55)}
.sp .sts .wave i:nth-child(2n){animation-duration:.74s;animation-delay:.08s}.sp .sts .wave i:nth-child(3n){animation-duration:1.05s;animation-delay:.18s}
.sp .sts .wave i:nth-child(4n){animation-duration:.82s;animation-delay:.3s}.sp .sts .wave i:nth-child(5n){animation-duration:.95s;animation-delay:.12s}
@keyframes wvI{0%,100%{height:4px;opacity:.4}50%{height:6px;opacity:.7}}
@keyframes wvS{0%,100%{height:4px}50%{height:var(--h,16px)}}
@media (prefers-reduced-motion:reduce){.sts .wave i{animation:none!important}}
/* ===== PINGGIR LOGO TAS: gradasi biru-indigo-ungu-cyan senada garis menu ☰, kilau halus (tidak berlebihan) ===== */
.av .spin,.fab .spin{background:conic-gradient(from 0deg,#4b8cff 0deg,#7d7dee 70deg,#a78bfa 125deg,#5fd0ff 190deg,#6f9bff 250deg,#4b8cff 360deg);animation:rot 12s linear infinite;opacity:.95}
.av .lgr:after,.fab .lgr:after{content:"";position:absolute;inset:0;background:linear-gradient(135deg,rgba(255,255,255,.22) 0%,rgba(255,255,255,0) 34%,rgba(255,255,255,0) 66%,rgba(255,255,255,.12) 100%);pointer-events:none}
.av .lgo polygon:first-of-type,.fab .lgo polygon:first-of-type{transform:scale(.945);transform-origin:50px 50px}
.av{filter:drop-shadow(0 0 6px rgba(110,130,255,.38))}
@media (prefers-reduced-motion:reduce){.av .spin,.fab .spin{animation:none!important}}
/* ===== "Tanya Bili 👋": huruf muncul satu per satu (kiri ke kanan), lalu menutup lagi ke kiri ===== */
.fab .hi{overflow:visible}
.fab .hi .hs{visibility:hidden}
.fab .hi .ht{position:absolute;left:0;top:0;padding:inherit;white-space:nowrap}
.fab .hi .ht.ty:after{content:"";display:inline-block;width:1.5px;height:1.05em;margin-left:2px;vertical-align:-.15em;background:rgba(255,255,255,.85);animation:hcr .7s steps(1) infinite}
@keyframes hcr{50%{opacity:0}}
/* ===== pilihan bahasa bicara ID | EN (mode suara) ===== */
.lvh{justify-content:space-between;padding:4px 14px 4px 18px}
.lvl{flex:none;display:inline-flex;padding:2px;border-radius:999px;border:1px solid var(--ln);background:rgba(255,255,255,.05)}
.lvl button{border:0;background:transparent;color:var(--t3);font:700 10.5px/1 "Plus Jakarta Sans",system-ui,sans-serif;letter-spacing:.06em;padding:5px 11px;border-radius:999px;cursor:pointer;transition:.2s}
.lvl button.on{color:#fff;background:linear-gradient(135deg,#4b8cff,#7d6cf0);box-shadow:0 0 8px rgba(110,130,255,.45)}
/* ===== status suara kecil (Gemini / cadangan browser + jam aktif lagi) ===== */
.lvt{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
.lvt em{display:block}
.lvo{display:block;margin-top:3px;font:600 11px/1.35 "Plus Jakarta Sans",system-ui,sans-serif;color:#ffd48a;letter-spacing:.01em;white-space:normal;word-break:break-word}
.lvo.ok{color:#8fe3b0}
@media print{.w{display:none!important}}

/* ===== batch: garis biru header bergelembung pelan (warna sama dgn gelombang utama) ===== */
.cov:after{height:2px;background:linear-gradient(90deg,transparent,#5fd0ff 10%,#4b8cff 26%,#8db6ff 42%,#a9a6ff 58%,#c2a3ff 74%,#8b5cf6 90%,transparent);background-size:220% 100%;animation:covFlow 9s linear infinite;box-shadow:0 0 12px rgba(95,160,255,.8),0 0 20px rgba(139,92,246,.3)}
.cov:before{content:"";position:absolute;left:0;right:0;bottom:-6px;height:12px;pointer-events:none;z-index:1;background:radial-gradient(circle at 9% 50%,rgba(95,208,255,.9) 0 2.4px,transparent 3.6px),radial-gradient(circle at 24% 50%,rgba(141,182,255,.85) 0 1.8px,transparent 3px),radial-gradient(circle at 41% 50%,rgba(169,166,255,.9) 0 2.8px,transparent 4px),radial-gradient(circle at 58% 50%,rgba(194,163,255,.85) 0 2px,transparent 3.2px),radial-gradient(circle at 74% 50%,rgba(139,92,246,.9) 0 2.6px,transparent 3.8px),radial-gradient(circle at 90% 50%,rgba(95,208,255,.85) 0 2px,transparent 3.2px);animation:covBub 6s ease-in-out infinite}
.sp .cov:before{animation-duration:3.4s}
@keyframes covFlow{to{background-position:-220% 0}}
@keyframes covBub{0%,100%{transform:translateY(1px);opacity:.5}50%{transform:translateY(-3px);opacity:.95}}
@media (prefers-reduced-motion:reduce){.cov:before,.cov:after{animation:none!important}}
/* ===== batch: menu titik tiga muncul di SAMPING KIRI tombol ===== */
.row{position:relative}
.mr{display:none;position:absolute;z-index:7;flex-direction:column;gap:2px;width:176px;margin:0;padding:6px;border-radius:16px;background:linear-gradient(180deg,#0c2068,#071448);border:1px solid rgba(120,160,255,.38);box-shadow:0 14px 34px -8px rgba(0,0,0,.7),0 0 0 1px rgba(75,140,255,.12)}
.mr.open{display:flex;animation:mrIn .16s ease-out}
@keyframes mrIn{from{opacity:0;transform:translateX(10px) scale(.97)}to{opacity:1;transform:none}}
.mr button{display:block;width:100%;text-align:left;padding:10px 12px;border:0;border-radius:10px;background:transparent;color:#eaf1ff;font:600 12.5px "Plus Jakarta Sans",system-ui,sans-serif}
.mr button:hover{background:rgba(75,140,255,.2);color:#fff;border:0}
.mr button.del{color:#ff9aa8}.mr button.del:hover{background:rgba(239,68,68,.2);color:#ffd0d6;border:0}
/* ===== menu titik tiga: warna sampul Bili, tersusun rapi, muncul satu per satu, bisa digeser ===== */
.mr{width:184px;padding:8px 6px 6px;border-radius:18px;background:linear-gradient(165deg,#0d2a86 0%,#0a1a5c 55%,#14125e 100%);border:1px solid rgba(138,176,255,.5);box-shadow:0 16px 36px -8px rgba(0,0,0,.75),0 0 22px -6px rgba(95,208,255,.45);max-height:188px;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;scrollbar-width:thin;scrollbar-color:rgba(138,176,255,.5) transparent}
.mr:before{content:"";display:block;height:2px;margin:0 6px 6px;border-radius:2px;background:linear-gradient(90deg,#5fd0ff,#4b8cff,#7d7dee,#c77dff,#ff7ad9);background-size:200% 100%;animation:mrFlow 6s linear infinite}
@keyframes mrFlow{to{background-position:-200% 0}}
.mr::-webkit-scrollbar{width:4px}.mr::-webkit-scrollbar-thumb{background:rgba(138,176,255,.5);border-radius:4px}
.mr.open{animation:mrIn .22s ease-out}
.mr button{padding:11px 14px;font-size:13px;letter-spacing:.01em;border-radius:12px}
.mr button+button{border-top:1px solid rgba(138,176,255,.12)}
.mr.open button{opacity:0;animation:mrItem .3s ease-out forwards}
.mr.open button:nth-of-type(1){animation-delay:.04s}.mr.open button:nth-of-type(2){animation-delay:.12s}.mr.open button:nth-of-type(3){animation-delay:.20s}.mr.open button:nth-of-type(4){animation-delay:.28s}.mr.open button:nth-of-type(5){animation-delay:.36s}.mr.open button:nth-of-type(6){animation-delay:.44s}
@keyframes mrItem{from{opacity:0;transform:translateX(12px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.mr.open button{animation:none;opacity:1}.mr:before{animation:none}}
/* ===== header Bili: judul tidak menabrak tombol speaker ===== */
.cov .top{gap:7px}
.cov .top .ib{width:32px;height:32px;flex:none}
.ti{padding-right:4px}
.ti b{font-size:20px;gap:5px;min-width:0;overflow:hidden;white-space:nowrap}
.ti b i{flex:none;font-size:8.5px;padding:3px 5px;margin-left:1px}
/* tombol saran: bisa ditarik dengan mouse */
.chips{cursor:grab;-webkit-user-select:none;user-select:none;overscroll-behavior-x:contain;-webkit-overflow-scrolling:touch}
.chips.drag{cursor:grabbing}
.chips button{flex:none}
/* ===== batch: tombol keluar akun di dashboard (kiri bawah) ===== */
.dfo{margin-top:auto;padding:10px 12px 14px;border-top:1px solid rgba(120,160,255,.14)}
.dout{width:100%;display:flex;align-items:center;justify-content:center;gap:8px;padding:11px 14px;border-radius:14px;border:1px solid rgba(255,120,140,.45);background:rgba(255,90,120,.1);color:#ffb4c0;font:700 12.5px "Plus Jakarta Sans",system-ui,sans-serif;cursor:pointer;transition:.18s}
.dout:hover{background:rgba(255,90,120,.22);color:#fff}
.dout svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
`;
/* LOGO BILI: tas dalam segi enam (sama dengan logo di layar Masuk web). k = akhiran id supaya tiap salinan punya gradien sendiri */
function LOGO(k){
  var H='50,5.1 88.8,27.6 88.8,72.4 50,94.9 11.2,72.4 11.2,27.6',I='50,10.6 84,30.3 84,69.7 50,89.4 16,69.7 16,30.3';
  return '<span class="lgr" aria-hidden="true"><span class="spin"></span></span><svg class="lgo" viewBox="0 0 100 100" aria-hidden="true"><defs>'+
   '<linearGradient id="lb'+k+'" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="#8db6ff"/><stop offset=".55" stop-color="#7fa0fc"/><stop offset="1" stop-color="#8c86f2"/></linearGradient>'+
   '<linearGradient id="lf'+k+'" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a85d0"/><stop offset="1" stop-color="#4655b9"/></linearGradient>'+
   '<linearGradient id="lg'+k+'" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f1f2ff"/><stop offset=".14" stop-color="#d3d7f7"/><stop offset=".5" stop-color="#9299ca"/><stop offset=".84" stop-color="#6b69e0"/><stop offset="1" stop-color="#5a55e6"/></linearGradient>'+
   '<linearGradient id="lc'+k+'" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b3b9ff"/><stop offset="1" stop-color="#5d58ea"/></linearGradient>'+
   '</defs>'+
   '<polygon points="'+H+'" fill="url(#lf'+k+')" stroke="url(#lb'+k+')" stroke-width="1.3" stroke-opacity=".75" stroke-linejoin="round"/>'+
   '<polygon points="'+I+'" fill="none" stroke="#e6eeff" stroke-opacity=".78" stroke-width=".9" stroke-linejoin="round"/>'+
   '<path d="M17.6 36C19 26 30 16 48.6 10.8" fill="none" stroke="#f2f5ff" stroke-opacity=".85" stroke-width="2.2" stroke-linecap="round"/><circle cx="56.2" cy="9" r="1.3" fill="#fff" fill-opacity=".9"/>'+
   '<rect x="39.9" y="30.4" width="20.2" height="12" rx="4.6" fill="none" stroke="#cfd5ff" stroke-width="3.3"/>'+
   '<rect x="29.3" y="37.9" width="41.4" height="29.9" rx="5.6" fill="url(#lg'+k+')"/>'+
   '<path d="M33 43.2H67" stroke="#fff" stroke-opacity=".5" stroke-width=".9" stroke-linecap="round"/>'+
   '<rect x="45.2" y="47.4" width="9.6" height="7.2" rx="1.6" fill="url(#lc'+k+')" stroke="#dfe2ff" stroke-opacity=".8" stroke-width=".8"/>'+
   '</svg>'}
function STAR(){
  return '<svg viewBox="0 0 24 24" aria-hidden="true">'+
  '<path class="st1" d="M12 2.5C12.7 8 16 11.3 21.5 12 16 12.7 12.7 16 12 21.5 11.3 16 8 12.7 2.5 12 8 11.3 11.3 8 12 2.5Z" fill="var(--i,#e8f6ff)" style="filter:drop-shadow(0 0 3px var(--a,#4b8cff))"/>'+
  '<path class="st2" d="M19 1.8C19.3 3.8 20.2 4.7 22.2 5 20.2 5.3 19.3 6.2 19 8.2 18.7 6.2 17.8 5.3 15.8 5 17.8 4.7 18.7 3.8 19 1.8Z" fill="var(--c,#5fd0ff)"/></svg>'}
var IC_MIC='<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/></svg>';
var IC_WAVE='<svg viewBox="0 0 24 24"><path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4"/></svg>';
var IC_SEND='<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
var IC_X='<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
var HTML='<div class="w">'+
 '<button class="fab" id="fab" type="button" aria-label="Buka Bili Assistant"><span class="fh"><span class="pulse"></span>'+LOGO('f')+'</span><span class="hi" id="hi"><span class="hs">Tanya Bili 👋</span><span class="ht" id="ht" aria-hidden="true"></span></span></button>'+
 '<div class="tip" id="tip">Tanya Bili ✨</div>'+
 '<div class="scrim" id="scrim"></div>'+
 '<section class="panel" id="panel" role="dialog" aria-label="Bili Assistant">'+
  '<aside class="dash" id="dash"><div class="dh"><b>TOPIK SAYA</b><small id="dwho"></small></div><button class="dn" id="dNew" type="button">＋ Percakapan baru</button><div class="dl" id="dsl"></div><div class="df">Topik tersimpan rapi di akunmu dan bisa dibuka lagi kapan saja.</div><div class="dfo"><button class="dout" id="dOut" type="button"><svg viewBox="0 0 24 24"><path d="M9 4H5a1 1 0 00-1 1v14a1 1 0 001 1h4"/><path d="M16 8l4 4-4 4M20 12H9"/></svg>Keluar akun</button></div></aside>'+
  '<div class="dscrim" id="dscrim"></div>'+
  '<div class="main">'+
  '<div class="cov"><div class="top">'+
    '<button class="ib" id="bMenu" type="button" aria-label="Topik saya" title="Topik saya"><svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg></button>'+
    '<div class="av">'+LOGO('a')+'</div>'+
    '<div class="ti"><b>BILI <i>Assistant</i></b><small>Asisten portofolio Salibi</small></div>'+
    '<button class="ib vo" id="bVoice" type="button" aria-label="Suara Bili" title="Suara jawaban"><svg viewBox="0 0 24 24"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path class="wv" d="M15.5 8.5a5 5 0 010 7"/><path class="wv" d="M18.5 5.5a9 9 0 010 13"/><path class="sl" d="M3 3l18 18"/></svg></button>'+
    '<button class="ib" id="bTrash" type="button" aria-label="Hapus obrolan" title="Hapus obrolan"><svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6"/></svg></button>'+
    '<button class="ib" id="bClose" type="button" aria-label="Tutup" title="Tutup">'+IC_X+'</button>'+
   '</div>'+
   '<div class="sts"><span id="vst">Online</span><span class="wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span></div>'+
  '</div>'+
  '<div class="acc" id="acc"></div>'+
  '<div class="msgs" id="msgs" aria-live="polite"></div>'+
  '<div class="att" id="att"></div>'+
  '<input type="file" id="fAtt" accept="image/*,application/pdf" hidden><input type="file" id="fCam" accept="image/*" capture="environment" hidden>'+
  '<div class="chips" id="chips"></div>'+
  '<div class="cp" id="cp"><textarea id="ta" rows="1" maxlength="'+MAX_LEN+'" placeholder="Tanya Bili…" aria-label="Pesan untuk Bili"></textarea>'+
   '<div class="cr"><span class="qt" id="qt"></span>'+
    '<button class="mic" id="bMic" type="button" aria-label="Ketik dengan suara" title="Ketik dengan suara">'+IC_MIC+'</button>'+
    '<button class="live" id="bLive" type="button" aria-label="Mulai mode suara" title="Ngobrol pakai suara">'+IC_WAVE+'</button>'+
    '<button class="sd" id="sd" type="button" aria-label="Kirim">'+IC_SEND+'</button>'+
   '</div></div>'+
  '<div class="ft">Bili bisa keliru. Jangan kirim data sensitif (sandi, kartu, KTP). Pertanyaan di luar web ini dijawab lewat Google Gemini (paket gratis).</div>'+
  '<div class="lv" id="lv"><div class="lvh"><span class="lvm" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 9h14M5 15h14"/></svg></span><span class="lvt"><em id="lvLeft"></em><small class="lvo" id="lvVo"></small></span><span class="lvl" id="lvLang" role="group" aria-label="Bahasa bicara"><button type="button" data-rl="id-ID">ID</button><button type="button" data-rl="en-US">EN</button></span></div>'+
   '<div class="lvc" id="lvCap" aria-live="polite"></div>'+
   '<div class="lvbar"><button id="bAtt" type="button" aria-label="Lampirkan gambar" title="Lampirkan gambar dari galeri"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button><button id="bCam" type="button" aria-label="Ambil foto dengan kamera" title="Ambil foto dengan kamera"><svg viewBox="0 0 24 24"><rect x="3" y="6.5" width="12.5" height="11" rx="2.5"/><path d="M15.5 10.5l5-3v9l-5-3"/></svg></button><div class="lvs" id="lvSt">Menyiapkan…</div>'+
   '<button id="orb" type="button" aria-label="Ketuk untuk bicara" title="Ketuk untuk menyela dan bicara">'+IC_MIC+'</button>'+
   '<button class="end" id="lvEnd" type="button" aria-label="Akhiri mode suara" title="Akhiri">'+IC_X+'</button></div></div>'+
  '<div class="cf" id="cf"><div class="cb"><p id="cfT"></p><div><button type="button" id="cfN">Batal</button><button type="button" id="cfY">Ya</button></div></div></div><div class="toast" id="toast"></div>'+
  '</div>'+
 '</section>'+
'</div>';
root.innerHTML='<style>'+CSS+'</style>'+HTML;

var cf=$(root,'#cf');
function ask(msg,yes){$(root,'#cfT').textContent=msg;cf.classList.add('on');$(root,'#cfY').onclick=function(){cf.classList.remove('on');yes()};$(root,'#cfN').onclick=function(){cf.classList.remove('on')}}
var scrim=$(root,'#scrim'),dsl=$(root,'#dsl'),fab=$(root,'#fab'),tip=$(root,'#tip'),panel=$(root,'#panel'),msgsEl=$(root,'#msgs'),chipsEl=$(root,'#chips'),ta=$(root,'#ta'),sd=$(root,'#sd'),acc=$(root,'#acc'),cp=$(root,'#cp'),qt=$(root,'#qt'),bMic=$(root,'#bMic'),bLive=$(root,'#bLive');
var attEl=$(root,'#att'),fAtt=$(root,'#fAtt'),fCam=$(root,'#fCam'),bAtt=$(root,'#bAtt'),bCam=$(root,'#bCam');
var hi=$(root,'#hi'),lv=$(root,'#lv'),lvSt=$(root,'#lvSt'),lvCap=$(root,'#lvCap'),lvLeft=$(root,'#lvLeft'),lvLang=$(root,'#lvLang'),lvVo=$(root,'#lvVo');

var CI={
 tag:'<path d="M3.5 4.5v6.6a1.5 1.5 0 00.44 1.06l8.4 8.4a1.5 1.5 0 002.12 0l6.1-6.1a1.5 1.5 0 000-2.12l-8.4-8.4A1.5 1.5 0 0010.1 3.5H4.5a1 1 0 00-1 1z"/><circle cx="8" cy="8" r="1.3"/>',
 user:'<circle cx="12" cy="8.5" r="3.4"/><path d="M5.2 20c.6-3.7 3.4-5.6 6.8-5.6s6.2 1.9 6.8 5.6"/>',
 code:'<path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.4 5.5l-2.8 13"/>',
 bag:'<path d="M5.6 8h12.8l-1 12H6.6z"/><path d="M9 8V6.6a3 3 0 016 0V8"/>',
 doc:'<path d="M14 3H7.5A1.5 1.5 0 006 4.5v15A1.5 1.5 0 007.5 21h9a1.5 1.5 0 001.5-1.5V7z"/><path d="M14 3v4h4M12 11v5m0 0l-2-2m2 2l2-2"/>',
 wave:'<path d="M11 5L6.5 9H3v6h3.5L11 19z"/><path d="M15 9.2a4 4 0 010 5.6M17.8 6.5a8 8 0 010 11"/>',
 mail:'<rect x="3.5" y="5.5" width="17" height="13" rx="2.2"/><path d="M4 7.6l8 6 8-6"/>'};
var CHIPS=[['Harga proyek','harga proyek','tag'],['Siapa Salibi?','siapa salibi','user'],['Keahlian','keahlian','code'],['Cara beli (PayPal)','cara beli','bag'],['Unduh CV','cv','doc'],['Suara lingkungan','suara lingkungan','wave'],['Hubungi','kontak','mail']];
chipsEl.innerHTML=CHIPS.map(function(c,i){return '<button type="button" data-i="'+i+'"><span class="ci" aria-hidden="true"><svg viewBox="0 0 24 24">'+CI[c[2]]+'</svg></span><span>'+esc(c[0])+'</span></button>'}).join('');

function drawQuota(){
  var left=aiLeftToday();
  var hl=Math.max(0,AI_PER_HOUR-readHour().length),hx=(left<=0)?(' • aktif lagi besok '+hhmm(nextMidnight())+' '+tzTag()+''):(hl<=0?(' • aktif lagi jam '+hhmm(readHour()[0]+3600e3)+' '+tzTag()+''):'');
  qt.textContent='Sisa jatah Assistant: '+hl+'/'+AI_PER_HOUR+' jam ini, '+left+'/'+AI_PER_DAY+' hari ini'+hx;
  qt.classList.toggle('low',left<=5)}
function scrollEnd(){msgsEl.scrollTop=msgsEl.scrollHeight}
var EDIT_ID=null,toastTmr=0;
var ERR_GENERIC='Maaf, terjadi kendala saat memproses permintaan. Silakan coba lagi.';
function showToast(txt,ms){
  var el=$(root,'#toast');if(!el)return;
  el.textContent=txt;el.classList.add('show');
  clearTimeout(toastTmr);toastTmr=setTimeout(function(){el.classList.remove('show')},ms||1600)}
function copyText(txt){
  var s=String(txt||'');
  if(navigator.clipboard&&navigator.clipboard.writeText){
    navigator.clipboard.writeText(s).then(function(){showToast('Tersalin ✓')}).catch(function(){fallbackCopy(s)})}
  else fallbackCopy(s)}
function fallbackCopy(s){
  try{var a=document.createElement('textarea');a.value=s;a.style.position='fixed';a.style.opacity='0';
    document.body.appendChild(a);a.select();document.execCommand('copy');document.body.removeChild(a);showToast('Tersalin ✓')}
  catch(e){showToast('Gagal menyalin')}}
function removeMsg(id){
  stopSpeak();
  if(EDIT_ID===id)EDIT_ID=null;
  S.msgs=S.msgs.filter(function(x){return x.i!==id});
  if(S.user&&!S.msgs.some(function(x){return x.r==='u'&&x.s!=='e'})&&S.tid){
    S.threads=S.threads.filter(function(t){return t.id!==S.tid});S.tid=null}
  saveLocal();schedulePush();if(S.user)drawDash();renderAll();showToast('Pesan dihapus')}
async function submitEdit(id,newText){
  var clean=String(newText||'').trim().slice(0,MAX_LEN);
  if(!clean){showToast('Pesan tidak boleh kosong');return}
  var idx=-1;for(var i=0;i<S.msgs.length;i++)if(S.msgs[i].i===id){idx=i;break}
  if(idx<0)return;
  EDIT_ID=null;
  if(S.msgs[idx].r==='u'){
    S.msgs[idx].t=clean;S.msgs[idx].ts=Date.now();
    S.msgs=S.msgs.slice(0,idx+1);
    saveLocal();schedulePush();if(S.user)drawDash();
    if(!S.busy){
      unlockVoice();stopSpeak();dictStop();S.busy=true;sd.disabled=true;renderAll();
      try{var res=await respond(clean,{});S.busy=false;voiceSay(addMsg('b',res.t,res.s))}
      catch(e){S.busy=false;addMsg('b',ERR_GENERIC,'e')}
      S.busy=false;sd.disabled=false;renderAll()}
  }else{
    S.msgs[idx].t=clean;
    saveLocal();schedulePush();if(S.user)drawDash();renderAll();showToast('Balasan diperbarui')}}
/* ---- deretan ikon di bawah balasan (gaya Gemini): suka, kurang tepat, buat ulang, salin, dengarkan, lainnya ---- */
var ICO={
  up:'<svg viewBox="0 0 24 24"><path d="M7 11v9H4v-9h3z"/><path d="M7 11l4-7a2 2 0 012 2v4h5.5a2 2 0 012 2.3l-1.2 6a2 2 0 01-2 1.7H7"/></svg>',
  rg:'<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 11-2.4-5.7"/><path d="M20 4v4h-4"/></svg>',
  cp:'<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 012-2h9"/></svg>',
  sp:'<svg viewBox="0 0 24 24"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 010 7"/><path d="M18.5 5.5a9 9 0 010 13"/></svg>',
  mo:'<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/></svg>'};
function ib(attr,cls,label,svg){return '<button type="button" class="'+cls+'" '+attr+' aria-label="'+label+'" title="'+label+'">'+svg+'</button>'}
function closeMr(){try{Array.prototype.forEach.call(msgsEl.querySelectorAll('.mr.open'),function(x){x.classList.remove('open')})}catch(e){}}
function placeMr(mr,btn){
  try{
    var row=mr.parentNode,rr=row.getBoundingClientRect(),br=btn.getBoundingClientRect(),w=mr.offsetWidth||176,h=mr.offsetHeight||200;
    var left=(br.left-rr.left)-w-8;if(left<-rr.left+6)left=-rr.left+6; /* tetap di dalam layar */
    var top=(br.top-rr.top)+br.height/2-h/2;
    mr.style.left=left+'px';mr.style.top=top+'px';mr.style.right='auto';
    var mb=msgsEl.getBoundingClientRect(),mm=mr.getBoundingClientRect();
    if(mm.bottom>mb.bottom-6)mr.style.top=(top-(mm.bottom-mb.bottom+10))+'px';
    mm=mr.getBoundingClientRect();if(mm.top<mb.top+6)mr.style.top=(parseFloat(mr.style.top)+(mb.top-mm.top+10))+'px';
  }catch(e){}}
function iconRow(m,last){
  var id=esc(m.i),ok=m.s!=='e',idx=S.msgs.indexOf(m),prev=idx>0?S.msgs[idx-1]:null,h='<div class="ia">';
  if(ok&&m.i!=='welcome')h+=ib('data-fb="u:'+id+'"','fb'+(m.fb==='u'?' on':''),'Jawaban membantu',ICO.up)+ib('data-fb="d:'+id+'"','fb dn'+(m.fb==='d'?' on':''),'Jawaban kurang tepat',ICO.up);
  if(last&&m.i!=='welcome'&&prev&&prev.r==='u')h+=ib('data-rg="'+id+'"','','Buat ulang jawaban',ICO.rg);
  h+=ib('data-cp="'+id+'"','','Salin',ICO.cp);
  if(V.ok&&ok)h+=ib('data-say="'+id+'"','spk','Dengarkan jawaban',ICO.sp);
  if(m.i!=='welcome')h+=ib('data-mo="'+id+'"','','Opsi lainnya',ICO.mo);
  h+='</div>';
  if(m.i!=='welcome')h+='<div class="mr" data-mr="'+id+'">'+
    '<button type="button" data-cp="'+id+'">Salin teks</button>'+
    '<button type="button" data-sh="'+id+'">Bagikan</button>'+
    (V.ok&&ok?'<button type="button" data-say="'+id+'">Dengarkan</button>':'')+
    (last&&prev&&prev.r==='u'?'<button type="button" data-rg="'+id+'">Buat ulang</button>':'')+
    '<button type="button" data-ed="'+id+'">Edit</button>'+
    '<button type="button" class="del" data-rm="'+id+'">Hapus</button></div>';
  return h}
function bubble(m,last){
  var h='<div class="row '+m.r+'"><div class="bb">'+fmt(m.t)+'</div>';
  if(EDIT_ID===m.i){
    h+='<div class="edbox" data-edbox="'+esc(m.i)+'"><textarea data-edta="'+esc(m.i)+'" maxlength="'+MAX_LEN+'">'+esc(m.t)+'</textarea>'+
       '<div class="edact"><button type="button" data-edcancel="1">Batal</button>'+
       '<button type="button" class="ok" data-edsave="'+esc(m.i)+'">'+(m.r==='u'?'Simpan & Kirim Ulang':'Simpan')+'</button></div></div>'}
  if(m.r==='b'){
    var lab=m.s==='f'&&m.i!=='welcome'?'⚡ jawaban cepat':(m.s==='a'?'✨ Bili • lewat Gemini':'');
    if(lab)h+='<div class="sr"><span>'+lab+'</span></div>';
    h+=iconRow(m,last)}
  else{
    h+='<div class="act">';
    h+='<button type="button" data-cp="'+esc(m.i)+'">Salin</button>';
    h+='<button type="button" data-ed="'+esc(m.i)+'">Edit</button>';
    h+='<button type="button" class="del" data-rm="'+esc(m.i)+'">Hapus</button>';
    h+='</div>'}
  h+='</div>';
  if(last&&m.r==='b'&&m.s==='f'&&m.i!=='welcome')h+='<div class="mo"><button type="button" data-more="1">Jelaskan lebih detail</button></div>';
  return h}
async function regen(id){
  if(S.busy)return;
  var idx=-1;for(var i=0;i<S.msgs.length;i++)if(S.msgs[i].i===id){idx=i;break}
  if(idx<1||idx!==S.msgs.length-1||S.msgs[idx-1].r!=='u')return;
  var q=S.msgs[idx-1].t;
  S.msgs=S.msgs.slice(0,idx);
  saveLocal();schedulePush();if(S.user)drawDash();
  unlockVoice();stopSpeak();dictStop();S.busy=true;sd.disabled=true;renderAll();
  try{var res=await respond(q,{forceAI:true});S.busy=false;voiceSay(addMsg('b',res.t,res.s))}
  catch(e){S.busy=false;addMsg('b',ERR_GENERIC,'e')}
  S.busy=false;sd.disabled=false;renderAll()}
function renderAll(){
  var h='',n=S.msgs.length;
  S.msgs.forEach(function(m,i){h+=bubble(m,i===n-1)});
  if(S.busy)h+='<div class="row b"><div class="bb"><span class="dots"><i></i><i></i><i></i></span></div></div>';
  msgsEl.innerHTML=h;scrollEnd()}
function say(t,err){S.msgs.push({i:uid(),r:'b',t:t,ts:Date.now(),s:err?'e':'f'});renderAll()}
function setSync(v){S.sync=v;drawAcc()}
function drawAcc(){
  if(S.user){
    var st=S.sync==='saving'?'menyimpan…':S.sync==='err'?'belum bisa menyimpan ke akun — chat tetap aman di perangkat ini':'tersimpan ✓';
    acc.innerHTML='';acc.style.display='none';
  }else{
    acc.style.display='';acc.innerHTML='<span>Chat tersimpan di <b>browser ini</b>. Masuk agar tersimpan di <b>akun Google</b>-mu (aman walau ganti HP).</span><button type="button" id="bIn">Masuk</button>';
    var i=$(acc,'#bIn');if(i)i.onclick=openLogin}}


/* ============ DASHBOARD TOPIK (kiri, hanya kalau sudah masuk akun) ============ */
function dayKey(ts){var d=new Date(ts),n=new Date(),a=new Date(d.getFullYear(),d.getMonth(),d.getDate()),b=new Date(n.getFullYear(),n.getMonth(),n.getDate()),df=Math.round((b-a)/864e5);return df<=0?'Hari ini':df===1?'Kemarin':df<8?'7 hari terakhir':'Lebih lama'}
function drawDash(){
  if(!S.user){panel.classList.remove('lg','dsh');dsl.innerHTML='';return}
  panel.classList.add('lg');
  var who=$(root,'#dwho');if(who)who.textContent=S.user.email;
  var a=S.threads.slice().sort(function(x,y){return y.ts-x.ts}),h='',g='';
  if(!a.length)h='<div class="de">Belum ada topik tersimpan. Mulai bertanya, topiknya akan muncul di sini.</div>';
  a.forEach(function(t){var k=dayKey(t.ts);if(k!==g){g=k;h+='<div class="dg">'+k+'</div>'}
    h+='<div class="dt'+(t.id===S.tid?' cur':'')+'" data-t="'+esc(t.id)+'"><span>'+esc(t.title||'Percakapan baru')+'</span><button type="button" data-d="'+esc(t.id)+'" aria-label="Hapus topik">×</button></div>'});
  dsl.innerHTML=h}
function dashClose(){panel.classList.remove('dsh')}
function newChat(){
  clearAtt();if(L.on)liveStop();stopSpeak();dictStop();
  S.tid=null;S.msgs=[WELCOME];saveLocal();renderAll();drawDash();dashClose()}
function openThread(id){
  var t=null;S.threads.forEach(function(x){if(x.id===id)t=x});if(!t)return;
  if(L.on)liveStop();stopSpeak();dictStop();
  S.tid=t.id;S.msgs=t.msgs.length?t.msgs.slice():[WELCOME];
  if(!S.msgs.some(function(m){return m.i==='welcome'}))S.msgs.unshift(WELCOME);
  lsSet(LS_KEY,JSON.stringify({v:1,msgs:S.msgs}));renderAll();drawDash();dashClose()}
function delThread(id){
  ask('Hapus topik ini dari akunmu?',function(){
    S.threads=S.threads.filter(function(x){return x.id!==id});
    if(S.tid===id){S.tid=null;S.msgs=[WELCOME];lsSet(LS_KEY,JSON.stringify({v:1,msgs:S.msgs}));renderAll()}
    drawDash();pushCloud()})}

/* ============ SUARA BILI: server Gemini TTS + cadangan suara bawaan browser ============ */
var VKEY='bili_voice';
var canAudio=false;try{canAudio=typeof Audio!=='undefined'}catch(e){}
var canSyn=false;try{canSyn=!!(window.speechSynthesis&&window.SpeechSynthesisUtterance)}catch(e){}
var V={ok:canAudio||canSyn,syn:canSyn,on:lsGet(VKEY)!=='0',list:[],id:0,unl:0};
function loadVoices(){if(!V.syn)return;try{V.list=speechSynthesis.getVoices()||[]}catch(e){}}
if(V.syn){loadVoices();try{speechSynthesis.addEventListener('voiceschanged',loadVoices)}catch(e){try{speechSynthesis.onvoiceschanged=loadVoices}catch(e2){}}}
function isEN(t){
  var l=String(t).toLowerCase();
  var en=(l.match(/\b(the|and|is|are|you|what|how|can|your|with|for|this|that|please|here)\b/g)||[]).length;
  var idn=(l.match(/\b(yang|dan|di|ke|untuk|aku|kamu|ini|itu|dengan|bisa|tidak|ada|saya|cara|apa|harga|nya|kalau)\b/g)||[]).length;
  return en>=2&&en>idn}
var MALE_RX=/(en-(us|gb)-x-(iom|iol|tpd|rjs|gbb|gbd)|\bandrew\b|\bliam\b|\bprabhat\b|\bmale\b|\bpria\b|laki|cowok|andika|ardi|bayu|rizwan|rudi|reza|budi|joko|agus|asep|id-id-x-(idd|ide|idb)|\bguy\b|\bryan\b|\bdavis\b|\bbrian\b|christopher|eric|roger|steffan|\bdavid\b|\bmark\b|\bjames\b|\bdaniel\b|\bthomas\b|\balex\b|\bgeorge\b|\bfred\b|\bnatural.*(male))/i;
var FEM_RX=/(en-(us|gb)-x-(iog|iob|tpc|tpf|sfg|gba|gbc)|female|wanita|perempuan|gadis|damayanti|siti|\bayu\b|putri|\bsari\b|zira|samantha|karen|victoria|susan|jenny|aria|libby|sonia|hazel|id-id-x-(ids|idc|idf|ida))/i;
function pickVoice(lang){
  loadVoices();
  var p=lang.slice(0,2),c=V.list.filter(function(v){return String(v.lang||'').toLowerCase().replace('_','-').indexOf(p)===0});
  if(!c.length)return null;
  function sc(v){var n=v.name+' '+(v.voiceURI||''),x=0;
    if(MALE_RX.test(n))x+=20;if(FEM_RX.test(n))x-=20;
    if(/natural|neural|wavenet|premium|enhanced/i.test(n))x+=8;
    if(/online|network/i.test(n)||v.localService===false)x+=4;
    if(/google|microsoft|apple/i.test(n))x+=2;
    if(/espeak|compact|robot/i.test(n))x-=10;
    if(String(v.lang||'').toLowerCase().replace('_','-')===lang.toLowerCase())x+=1;
    return x}
  c.sort(function(a,b){return sc(b)-sc(a)});
  return c[0]}
function isMaleVoice(v){return !!v&&MALE_RX.test(v.name+' '+(v.voiceURI||''))&&!FEM_RX.test(v.name+' '+(v.voiceURI||''))}
function cleanSpeech(t,en){
  return String(t||'').replace(/\*\*/g,'')
    .replace(/https?:\/\/\S+/g,en?'link':'tautan')
    .replace(/US\$\s*([\d.,]+)/gi,en?'$1 US dollars':'$1 dolar Amerika')
    .replace(/\bTJKT\b/gi,'T J K T').replace(/☰/g,'menu').replace(/→/g,', ').replace(/[•·]/g,'. ').replace(/&/g,en?' and ':' dan ')
    .replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu,'')
    .replace(/\s*\n+\s*/g,'. ').replace(/([.!?])\s*\.+/g,'$1').replace(/\.{2,}/g,'.').replace(/\s{2,}/g,' ').trim()}
function chunks(t){
  var s=t.match(/[^.!?;:]+[.!?;:]*\s*/g)||[t],out=[],cur='';
  s.forEach(function(x){var lim=out.length?170:90;if(cur&&(cur+x).length>lim){out.push(cur.trim());cur=x}else cur+=x});
  if(cur.trim())out.push(cur.trim());
  return out}
function setSp(b){try{panel.classList.toggle('sp',!!b)}catch(e){}}
function stopSpeak(){V.id++;try{if(V.src){V.src.onended=null;V.src.stop()}}catch(e){}V.src=null;if(V.res){var rr=V.res;V.res=null;rr('stop')}try{if(V.ac)V.ac.abort()}catch(e){}try{if(AU)AU.pause()}catch(e){}try{if(V.syn&&(speechSynthesis.speaking||speechSynthesis.pending))speechSynthesis.cancel()}catch(e){}setSp(false)}
/* ---- SUARA UTAMA: pria natural & tegas (Gemini TTS lewat api/tts.js). Kalau gagal -> suara bawaan browser ---- */
var AU=null,ttsDown=0;
var SILENT='data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
function auEl(){if(!AU){AU=new Audio();AU.preload='auto';AU.__ok=true}return AU}
function pcmToWav(b64,rate){
  var bin=atob(b64),n=bin.length,buf=new ArrayBuffer(44+n),v=new DataView(buf),i;
  function ws(o,t){for(var k=0;k<t.length;k++)v.setUint8(o+k,t.charCodeAt(k))}
  ws(0,'RIFF');v.setUint32(4,36+n,true);ws(8,'WAVE');ws(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);ws(36,'data');v.setUint32(40,n,true);
  var u=new Uint8Array(buf);for(i=0;i<n;i++)u[44+i]=bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([buf],{type:'audio/wav'}))}
async function ttsFetch(text,lang,sig){
  ttsSpend();
  var r=await fetch(TTS_API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:text,lang:lang}),signal:sig});
  if(!r.ok){var e0='',dt='';try{var jj=await r.json();e0=(jj&&jj.error)||'';dt=(jj&&(jj.detail||jj.status))?(' '+String(jj.status||'')+' '+String(jj.detail||'')).slice(0,80):''}catch(x){}V.err=r.status+(e0?' '+e0:'')+dt;if(r.status===429||/quota|rate/i.test(e0))ttsTrip(e0);throw new Error('tts '+r.status)}
  var j=await r.json();if(!j||!j.audio){V.err='audio kosong';throw new Error('tts empty')}
  brkClear(LS_TTSOFF);
  var clip=decodeClip(j.audio,+j.rate||24000);
  if(!clip||clip.f.length<200){V.err='audio kosong/pendek';throw new Error('tts short')}
  return clip}
/* SATU permintaan Gemini per jawaban: paket gratis Google membatasi TTS sangat kecil (per menit & per hari), jadi jawaban tidak dipecah.
   Teks dipotong di akhir kalimat terakhir yang muat dalam TTS_MAX_CHARS. */
function ttsChunks(t){
  t=String(t||'').trim();if(!t)return[];
  if(t.length>TTS_MAX_CHARS){var cut=t.slice(0,TTS_MAX_CHARS),k=Math.max(cut.lastIndexOf('. '),cut.lastIndexOf('! '),cut.lastIndexOf('? '),cut.lastIndexOf('\n'));t=(k>80?cut.slice(0,k+1):cut).trim()}
  /* bagian pertama pendek (+-130 huruf) supaya suara cepat mulai; sisanya diambil bersamaan saat bagian pertama diputar */
  if(t.length<=140)return[t];
  var c2=t.slice(0,130),jj=Math.max(c2.lastIndexOf('. '),c2.lastIndexOf('! '),c2.lastIndexOf('? '),c2.lastIndexOf(', '));
  if(jj<45)jj=c2.lastIndexOf(' ');
  if(jj<45)return[t];
  return[t.slice(0,jj+1).trim(),t.slice(jj+1).trim()].filter(Boolean)}
/* memo suara: satu teks = satu permintaan Gemini; dipakai bersama oleh penyiapan latar belakang dan tombol speaker */
var clipMemo={};
function memoKey(x,lang){return lang+'|'+x}
function memoHas(x,lang){var e=clipMemo[memoKey(x,lang)];return !!(e&&Date.now()-e.t<600000)}
function memoFetch(x,lang){
  var k=memoKey(x,lang),e=clipMemo[k];if(e&&Date.now()-e.t<600000)return e.p;
  var ks=Object.keys(clipMemo);if(ks.length>=8){ks.sort(function(a,b){return clipMemo[a].t-clipMemo[b].t});delete clipMemo[ks[0]]}
  var ac=new AbortController(),tm=setTimeout(function(){ac.abort()},45000);
  var p=ttsFetch(x,lang,ac.signal).finally(function(){clearTimeout(tm)});
  clipMemo[k]={p:p,t:Date.now()};
  p.catch(function(){if(clipMemo[k]&&clipMemo[k].p===p)delete clipMemo[k]});
  return p}
function prefetchVoice(m){try{
  if(!PREFETCH||!V.ok||!V.on||!CLOUD_VOICE||!canAudio||!m||m.r!=='b'||m.s==='e'||m.i==='welcome')return;
  if(Date.now()<ttsDown||brkOn(LS_TTSOFF))return;
  var en=isEN(m.t),t=cleanSpeech(m.t,en),q=ttsChunks(t);
  if(!q.length||!ttsAllowed(q.length))return;
  var lang=en?'en-US':'id-ID';
  q.forEach(function(x){memoFetch(x,lang).catch(function(){})})}catch(e){}}
/* PCM 16-bit -> Float32; otomatis mendeteksi urutan byte (little/big-endian) dan menguatkan suara yang terlalu pelan */
function pcmDecode(by,be){
  var n=by.length>>1,f=new Float32Array(n),pk=0,rough=0,tot=0,i,v,a,prev=0;
  for(i=0;i<n;i++){v=be?((by[2*i]<<8)|by[2*i+1]):(by[2*i]|(by[2*i+1]<<8));if(v&32768)v-=65536;v/=32768;f[i]=v;a=v<0?-v:v;if(a>pk)pk=a;tot+=a;rough+=Math.abs(v-prev);prev=v}
  return{f:f,peak:pk,rough:tot>0?rough/tot:9}}
function decodeClip(b64,rate){
  var bin=atob(b64),n=bin.length,by=new Uint8Array(n),i;
  for(i=0;i<n;i++)by[i]=bin.charCodeAt(i);
  var le=pcmDecode(by,false),d=le;
  if(n>2000){var be=pcmDecode(by,true);if(be.rough<le.rough*0.6)d=be}
  var gain=(d.peak>0.001&&d.peak<0.25)?Math.min(4,0.7/d.peak):1;
  return{b64:b64,rate:rate,f:d.f,peak:d.peak,gain:gain,dur:d.f.length/rate}}
var ACX=null;
function acx(){if(!ACX){try{var C=window.AudioContext||window.webkitAudioContext;if(C)ACX=new C()}catch(e){ACX=null}}return ACX}
function vstSet(t){try{var st=$(root,'#vst');if(st)st.textContent=t}catch(e){}}
function vstLater(){setTimeout(function(){if(!panel.classList.contains('sp'))drawVoice()},3500)}
async function playClip(c){
  var cx=acx();
  if(cx){
    try{
      if(cx.state!=='running'){await Promise.race([cx.resume(),delay(900)])}
      if(cx.state==='running'){
        return await new Promise(function(res){
          var buf=cx.createBuffer(1,c.f.length,c.rate),g=cx.createGain(),src=cx.createBufferSource();
          buf.getChannelData(0).set(c.f);src.buffer=buf;src.__ok=true;g.gain.value=c.gain;src.connect(g);g.connect(cx.destination);
          V.src=src;V.res=res;
          src.onended=function(){V.src=null;V.res=null;res('end')};
          src.start(0)})}
    }catch(e){}
  }
  /* cadangan: elemen audio biasa */
  var u=pcmToWav(c.b64,c.rate);
  var r=await new Promise(function(res){V.res=res;playUrl(u).then(function(x){V.res=null;res(x)})});
  try{URL.revokeObjectURL(u)}catch(e){}
  return r}
function playUrl(u){return new Promise(function(res){var a=auEl();a.onended=function(){res('end')};a.onerror=function(){res('err')};a.src=u;var p=a.play();if(p&&p.catch)p.catch(function(){res('blocked')})})}
async function cloudSpeak(t,lang,my){
  if(!canAudio)return'fail';
  var q=ttsChunks(t),ac=new AbortController(),started=false,i=0;V.ac=ac;V.err='';vstSet('Menyiapkan suara Gemini\u2026');
  var ps=q.map(function(x){var pp=memoFetch(x,lang);pp.catch(function(){});return pp});
  try{
    while(i<q.length){
      var u=await ps[i];
      if(my!==V.id)return'stop';
      vstSet('\ud83d\udd0a Gemini '+u.dur.toFixed(1)+' dtk \u2022 puncak '+Math.round(u.peak*100)+'%');
      var r=await playClip(u);
      if(my!==V.id)return'stop';
      if(r!=='end'){if(!started)V.err=r==='blocked'?'autoplay diblokir browser':'audio gagal diputar';return started?'done':'fail'}
      started=true;V.last='gemini';try{drawVo()}catch(e){}i++}
    return'done'
  }catch(e){if(my!==V.id)return'stop';if(!V.err)V.err='jaringan/waktu habis';return started?'done':'fail'}}
function ttsHint(){try{
  var off=brkGet(LS_TTSOFF),msg;
  if(off.u>Date.now()&&off.u-Date.now()>3600e3){var ri=resetInfo();msg='Jatah suara Gemini gratis hari ini sudah habis (batas dari Google). Suara aktif lagi '+ri.word+' jam '+ri.wib+' '+tzTag()+'.'}
  else if(off.u>Date.now())msg='Suara Gemini sedang dibatasi sebentar, coba lagi sekitar '+waitTxt(off.u-Date.now())+' lagi.';
  else if(ttsHourN().length>=TTS_PER_HOUR||ttsDayN()>=TTS_PER_DAY)msg='Jatah suara Gemini-mu habis untuk saat ini (maks. '+TTS_PER_HOUR+'/jam, '+TTS_PER_DAY+'/hari).';
  else msg='Suara Gemini belum bisa keluar ('+(V.err||'tanpa respons')+').';
  showToast(msg,5500);
  var st=$(root,'#vst');if(st){st.textContent=msg;setTimeout(drawVoice,6000)}
}catch(e){}}
/* cadangan: suara bawaan browser (tetap jalan walau hanya tersedia suara default) */
function browserSpeak(t,lang,my,fin){
  if(!V.syn){setSp(false);fin();return}
  var vo=pickVoice(lang),q=chunks(t),i=0;V.last='browser';try{drawVo()}catch(e){}
  if(!V.vn){V.vn=1;try{showToast('Suara cadangan: '+(vo?vo.name:'bawaan browser'),3500)}catch(e){}}
  function next(){
    if(my!==V.id)return;
    if(i>=q.length){setSp(false);fin();return}
    var u=new SpeechSynthesisUtterance(q[i++]);
    u.lang=lang;if(vo)u.voice=vo;var ml=isMaleVoice(vo);u.rate=ml?0.97:0.94;u.pitch=ml?0.9:0.72;u.volume=1;
    u.onend=next;u.onerror=function(){if(my===V.id){setSp(false);fin()}};
    try{speechSynthesis.speak(u)}catch(e){setSp(false);fin()}}
  next()}
/* done dipanggil saat selesai bicara (atau jika tidak bisa bicara) */
function speak(raw,done){
  function fin(){if(done){var d=done;done=null;try{d()}catch(e){}}}
  if(!V.ok){fin();return}
  stopSpeak();
  var en=isEN(raw),t=cleanSpeech(raw,en);if(!t){fin();return}
  var lang=en?'en-US':'id-ID',my=++V.id;
  setSp(true);
  if(CLOUD_ONLY&&CLOUD_VOICE&&canAudio){ /* hanya suara Gemini: gagal -> coba sekali lagi -> tampilkan alasan, TANPA suara browser */
    if(!ttsAllowed(ttsChunks(t).length)){V.err='';ttsHint();setSp(false);fin();return}
    cloudSpeak(t,lang,my).then(function(r){
      if(my!==V.id)return;
      if(r!=='fail'){setSp(false);vstLater();fin();return}
      if(brkOn(LS_TTSOFF)){ttsHint();setSp(false);fin();return} /* kena batas kuota: jangan mencoba ulang (percuma, malah boros jatah) */
      return delay(700).then(function(){
        if(my!==V.id)return;
        return cloudSpeak(t,lang,my).then(function(r2){
          if(my!==V.id)return;
          if(r2==='fail')ttsHint();else vstLater();
          setSp(false);fin()})})});
    return}
  var qq=ttsChunks(t),cached=qq.length>0&&qq.every(function(x){return memoHas(x,lang)});
  if(!cached&&(Date.now()<ttsDown||!ttsAllowed(qq.length))){browserSpeak(t,lang,my,fin);return}
  cloudSpeak(t,lang,my).then(function(r){
    if(my!==V.id)return;
    if(r==='fail'){ttsDown=Date.now()+8000;ttsHint();browserSpeak(t,lang,my,fin);return}
    setSp(false);fin()})}
function unlockVoice(){
  try{var cx=acx();if(cx){if(cx.state==='suspended')cx.resume();var b0=cx.createBuffer(1,1,22050),s0=cx.createBufferSource();s0.buffer=b0;s0.connect(cx.destination);s0.__ok=true;s0.start(0)}}catch(e){}
  if(V.unl)return;V.unl=1;
  try{if(canAudio){var a=auEl();a.src=SILENT;var pr=a.play();if(pr&&pr.catch)pr.catch(function(){})}}catch(e){}
  if(!V.syn)return;
  try{var u=new SpeechSynthesisUtterance(' ');u.volume=0;speechSynthesis.speak(u)}catch(e){}}
function voiceSay(m){prefetchVoice(m);if(AUTO_READ&&V.ok&&V.on&&S.open&&!L.on&&m&&m.s!=='e')speak(m.t)}
function drawVoice(){
  var b=$(root,'#bVoice'),st=$(root,'#vst');
  if(!V.ok){b.style.display='none';st.textContent='Online';return}
  b.style.display='';
  b.classList.toggle('off',!V.on);
  b.title=V.on?'Matikan suara jawaban':'Nyalakan suara jawaban';
  st.textContent='Online'}

/* ============ SUARA PENGGUNA: mendengar (SpeechRecognition — Chrome/Edge/Safari) ============ */
var SR=window.SpeechRecognition||window.webkitSpeechRecognition;
var L={on:false,turns:0,sil:0,rec:null,state:'idle',my:0};
var dict={rec:null,on:false};
var NOSR='Fitur suara-ke-teks tidak didukung di browser ini 🙏 (Brave & Firefox biasanya memblokirnya). Buka web ini lewat **Chrome**, lalu coba lagi. Mengetik tetap bisa seperti biasa.';
var RL=lsGet('bili_rl')||'';if(RL!=='id-ID'&&RL!=='en-US')RL='';
function recLang(){if(RL)return RL;return(document.documentElement.lang||'').toLowerCase().indexOf('en')===0?'en-US':'id-ID'}
function hhmm(t){try{return new Intl.DateTimeFormat('id-ID',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(t)).replace(':','.')}catch(e){return''}}
/* singkatan zona waktu pengunjung (WIB / WITA / WIT / GMT+x ...) */
function tzTag(t){try{var p=new Intl.DateTimeFormat('id-ID',{hour:'2-digit',timeZoneName:'short'}).formatToParts(new Date(t||Date.now()));for(var i=0;i<p.length;i++)if(p[i].type==='timeZoneName')return p[i].value}catch(e){}return''}
/* waktu setempat pengunjung untuk konteks AI */
function localNowCtx(){try{var d=new Date(),tz=Intl.DateTimeFormat().resolvedOptions().timeZone||'',x=new Intl.DateTimeFormat('id-ID',{weekday:'long',day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZoneName:'short'}).format(d);return'\nWaktu di lokasi pengunjung sekarang: '+x+' (zona '+tz+'). Kalau menyebut jam atau tanggal, selalu pakai zona waktu pengunjung ini, jangan WIB kecuali zonanya memang WIB.'}catch(e){return''}}
/* teks status suara: kapan Gemini aktif lagi (jam WIB) / sisa jatah. Angka jatah dihitung per pengunjung di browser ini; batas harian Google (reset tengah malam Pasifik) tercatat saat Google menolak */
function voiceStatus(){
  if(!CLOUD_VOICE)return'🔈 Suara: bawaan browser (Gemini dimatikan)';
  var off=brkGet(LS_TTSOFF),now=Date.now(),hr=ttsHourN(),dn=ttsDayN(),ri;
  if(off.u>now){
    if(off.u-now>3600e3){ri=resetInfo();return'🔈 Suara browser (cadangan) • Gemini habis hari ini, aktif lagi '+ri.word+' jam '+ri.wib+' '+tzTag()+''}
    return'🔈 Suara browser (cadangan) • Gemini dibatasi sebentar, aktif lagi jam '+hhmm(off.u)+' '+tzTag()+''}
  if(hr.length>=TTS_PER_HOUR)return'🔈 Suara browser (cadangan) • jatah Gemini jam ini habis ('+TTS_PER_HOUR+'/'+TTS_PER_HOUR+'), aktif lagi jam '+hhmm(hr[0]+3600e3)+' '+tzTag()+'';
  if(dn>=TTS_PER_DAY){ri=resetInfo();return'🔈 Suara browser (cadangan) • jatah Gemini hari ini habis ('+TTS_PER_DAY+'/'+TTS_PER_DAY+'), aktif lagi '+ri.word+' jam '+ri.wib+' '+tzTag()+''}
  if(V.last==='browser'&&now<ttsDown)return'🔈 Suara browser (cadangan) • Gemini sedang gangguan, dicoba lagi sebentar';
  return'Suara Gemini aktif ✨ • sisa '+(TTS_PER_HOUR-hr.length)+'/'+TTS_PER_HOUR+' jam ini, '+(TTS_PER_DAY-dn)+'/'+TTS_PER_DAY+' hari ini'}
function drawVo(){try{if(!lvVo)return;var t=voiceStatus();lvVo.textContent=t;lvVo.className='lvo'+(/^Suara Gemini aktif/.test(t)?' ok':'')}catch(e){}}
setInterval(function(){if(L.on)drawVo();try{drawQuota()}catch(e){}},15000);
function drawRL(){try{var bs=lvLang.querySelectorAll('button'),cur=recLang();for(var i=0;i<bs.length;i++)bs[i].classList.toggle('on',bs[i].getAttribute('data-rl')===cur)}catch(e){}}
function micError(code){
  if(code==='not-allowed'||code==='service-not-allowed')return'Izin mikrofon ditolak 🎤 Izinkan mikrofon untuk web ini di pengaturan browser, lalu coba lagi.';
  if(code==='audio-capture')return'Mikrofon tidak terdeteksi. Cek apakah mikrofon HP-mu berfungsi.';
  if(code==='network')return'Pengenalan suara butuh internet. Cek koneksimu lalu coba lagi.';
  return''}

/* --- dikte: tombol mikrofon, hasilnya masuk kotak tulis (tidak otomatis terkirim) --- */
function dictStop(){dict.on=false;bMic.classList.remove('rec');try{if(dict.rec)dict.rec.stop()}catch(e){}dict.rec=null}
function dictStart(){
  if(!SR){say(NOSR,true);return}
  if(L.on)return;
  stopSpeak();unlockVoice();
  var base=ta.value?ta.value.replace(/\s+$/,'')+' ':'';
  var r=new SR();r.lang=recLang();r.interimResults=true;r.continuous=false;r.maxAlternatives=1;
  dict.rec=r;dict.on=true;bMic.classList.add('rec');
  r.onresult=function(e){var t='';for(var i=0;i<e.results.length;i++)t+=e.results[i][0].transcript;
    ta.value=(base+t).slice(0,MAX_LEN);grow();syncCp()};
  r.onerror=function(e){var m=micError(e&&e.error);if(m)say(m,true)};
  r.onend=function(){dict.on=false;dict.rec=null;bMic.classList.remove('rec');try{ta.focus({preventScroll:true})}catch(e){}};
  try{r.start()}catch(e){dictStop()}}

/* --- MODE SUARA (ala Gemini Live): dengar -> pikir -> bicara -> dengar lagi --- */
function liveSet(st,label,cap){
  L.state=st;lv.classList.remove('listen','think','speak');if(st!=='idle')lv.classList.add(st);
  if(label!=null)lvSt.textContent=label;
  if(cap!=null)lvCap.textContent=cap;
  lvLeft.textContent='Sisa giliran: '+Math.max(0,LIVE_MAX_TURNS-L.turns)+(st==='speak'?' • ketuk mic untuk menyela':'');drawRL();drawVo()}
function liveStop(note){
  clearTimeout(L.idleT);L.idleT=0;
  var was=L.on;L.on=false;L.my++;
  try{if(L.rec){L.rec.onend=null;L.rec.onerror=null;L.rec.abort()}}catch(e){}L.rec=null;
  stopSpeak();lv.classList.remove('on','listen','think','speak');panel.classList.remove('lvon');scrollEnd();
  if(was&&note)say(note,false)}
function liveStart(){
  if(!SR){say(NOSR,true);return}
  if(L.on)return;warmAI();
  dictStop();unlockVoice();stopSpeak();
  L.on=true;L.turns=0;L.sil=0;L.my++;
  lv.classList.add('on');panel.classList.add('lvon');scrollEnd();liveSet('idle','Menyiapkan…','');
  liveListen()}
function liveListen(){
  if(!L.on)return;
  var my=++L.my,got='';
  stopSpeak();
  liveSet('listen','Mendengarkan…','');
  if(!L.idleT)L.idleT=setTimeout(function(){L.idleT=0;if(L.on&&L.state==='listen')liveStop('Mode suara ditutup karena tidak ada suara terdengar selama 45 detik 🎤 Ketuk tombol gelombang kapan saja untuk ngobrol lagi ya.')},LIVE_IDLE_MS);
  var r=new SR();r.lang=recLang();r.interimResults=true;r.continuous=false;r.maxAlternatives=1;L.rec=r;
  r.onresult=function(e){var t='',fin=false;for(var i=0;i<e.results.length;i++){t+=e.results[i][0].transcript;if(e.results[i].isFinal)fin=true}
    lvCap.textContent=t;if(t.trim()){clearTimeout(L.idleT);L.idleT=0}if(fin){got=t;try{r.stop()}catch(e){}}};
  r.onerror=function(e){
    if(my!==L.my)return;
    var m=micError(e&&e.error);
    if(m){liveStop(m)}};
  r.onend=function(){
    if(my!==L.my||!L.on)return;
    got=got.trim();
    if(got.length>1){L.sil=0;liveAsk(got)}
    else{setTimeout(function(){if(my===L.my&&L.on)liveListen()},300)}}; /* hening: dengarkan lagi, penutupan otomatis diatur penghitung 45 detik */
  try{r.start()}catch(e){liveStop('Mikrofon belum bisa dipakai, coba lagi sebentar ya.')}}
async function liveAsk(text){
  if(!L.on)return;
  clearTimeout(L.idleT);L.idleT=0;
  var my=++L.my;
  liveSet('think','Bili berpikir…',text);
  var img=ATT;if(img)clearAtt();
  addMsg('u',(img?'\ud83d\udcf7 ':'')+text);renderAll();
  var res;try{res=await respond(text,{voice:true,image:img})}catch(e){res={t:ERR_GENERIC,s:'e',e:1}}
  if(!L.on||my!==L.my)return;
  var m=addMsg('b',res.t,res.s);renderAll();
  L.turns++;
  var last=!!res.e||L.turns>=LIVE_MAX_TURNS;
  liveSet('speak','Bili berbicara…',res.t);
  var nextTurn=function(){
    if(!L.on||my!==L.my)return;
    if(res.go&&NAV[res.go]){navAfter(res.go);return}
    if(last){liveStop(res.e?null:'Batas satu sesi mode suara tercapai ('+LIVE_MAX_TURNS+' giliran) supaya jatah AI gratisnya awet 🙏 Mulai lagi kapan saja.');return}
    liveListen()};
  if(!V.ok){setTimeout(nextTurn,1800);return}
  speak(res.t,nextTurn)}

/* ============ ALUR KIRIM PESAN (teks) ============ */
function addMsg(r,t,s){var m={i:uid(),r:r,t:String(t).slice(0,1500),ts:Date.now(),s:s||''};S.msgs.push(m);
  if(S.user&&r==='u'&&!curT()){var nt={id:uid(),title:'',ts:Date.now(),msgs:[]};S.threads.unshift(nt);S.tid=nt.id}
  S.msgs=S.msgs.slice(-MAX_KEEP);if(m.s!=='e'){saveLocal();schedulePush();if(S.user)drawDash()}return m}
function delay(ms){return new Promise(function(r){setTimeout(r,ms)})}
async function send(text,forceAI){
  text=String(text||'').trim().slice(0,MAX_LEN);
  if((!text&&!ATT)||S.busy)return;
  if(Date.now()-S.last<900)return;S.last=Date.now();
  var img=ATT;if(img){if(!text)text='Tolong jelaskan gambar ini.';clearAtt()}
  unlockVoice();stopSpeak();dictStop();addMsg('u',(img?'\ud83d\udcf7 ':'')+text);S.busy=true;sd.disabled=true;renderAll();
  try{
    var res=await respond(text,{forceAI:forceAI,image:img});
    S.busy=false;var bm=addMsg('b',res.t,res.s);
    if(res.go&&NAV[res.go]&&bm.s!=='e'){
      var fired=false,run=function(){if(fired)return;fired=true;navAfter(res.go)};
      if(AUTO_READ&&V.ok&&V.on&&S.open){speak(bm.t,run);setTimeout(run,15000)}else setTimeout(run,900)}
    else voiceSay(bm)
  }catch(e){S.busy=false;addMsg('b',ERR_GENERIC,'e')}
  S.busy=false;sd.disabled=false;renderAll()}

/* ============ LAMPIRAN GAMBAR: tombol + (galeri) dan kamera (foto langsung) ============ */
var ATT=null,PICK=false;
var IMG_HINT='PENGUNJUNG MELAMPIRKAN SEBUAH GAMBAR pada pesan terakhir. Lihat gambar itu dan jawab sesuai pertanyaannya (kalau tidak bertanya apa-apa, jelaskan isi gambar singkat). Jangan menebak identitas orang dari wajah. Jawab dalam bahasa penanya.';
function fileToImg(f){return new Promise(function(res){
  if(!f||!/^image\//.test(f.type||'image/')){res(null);return}
  var u=URL.createObjectURL(f),im=new Image();
  im.onload=function(){try{var w=im.naturalWidth,h=im.naturalHeight,m=Math.min(1,1024/Math.max(w,h)),c=document.createElement('canvas');
    c.width=Math.max(1,Math.round(w*m));c.height=Math.max(1,Math.round(h*m));c.getContext('2d').drawImage(im,0,0,c.width,c.height);
    var d=c.toDataURL('image/jpeg',.8);URL.revokeObjectURL(u);res({mime:'image/jpeg',data:d.split(',')[1],url:d})}catch(e){URL.revokeObjectURL(u);res(null)}};
  im.onerror=function(){URL.revokeObjectURL(u);res(null)};im.src=u})}
function drawAtt(){
  if(!ATT){attEl.classList.remove('on');attEl.innerHTML='';bAtt.classList.remove('has');bCam.classList.remove('has');syncCp();return}
  attEl.innerHTML='<img alt="" src="'+ATT.url+'"><span>Gambar terlampir. Ketik atau ucapkan pertanyaanmu tentang gambar ini.</span><button type="button" id="attX" aria-label="Hapus gambar">'+IC_X+'</button>';
  attEl.classList.add('on');bAtt.classList.add('has');bCam.classList.add('has');
  $(attEl,'#attX').onclick=clearAtt;syncCp();scrollEnd()}
function clearAtt(){ATT=null;drawAtt()}
function openPicker(inp){
  if(S.busy){showToast('Tunggu jawaban selesai dulu ya');return}
  PICK=true;
  if(L.on){L.my++;try{if(L.rec){L.rec.onend=null;L.rec.onerror=null;L.rec.abort()}}catch(e){}L.rec=null;stopSpeak();liveSet('idle','Pilih gambar…','')}
  inp.value='';
  try{inp.click()}catch(e){PICK=false;showToast('Tidak bisa membuka pemilih gambar')}}
function resumeLive(){if(L.on&&L.state==='idle')liveListen()}
async function pickImg(f){
  PICK=false;
  if(!f){setTimeout(resumeLive,300);return}
  if(f.type&&!/^image\//.test(f.type)){showToast('Pilih file gambar (JPG/PNG) ya',2800);setTimeout(resumeLive,300);return}
  var im=await fileToImg(f);
  if(!im||!im.data||im.data.length>1400000){showToast('Gambar tidak bisa dibaca atau terlalu besar',2800);setTimeout(resumeLive,300);return}
  ATT=im;drawAtt();showToast('Gambar terlampir \u2713',1800);
  if(L.on)liveListen();
  else{try{ta.focus({preventScroll:true})}catch(e){}}}
bAtt.addEventListener('click',function(){openPicker(fAtt)});
bCam.addEventListener('click',function(){openPicker(fCam)});
fAtt.addEventListener('change',function(){pickImg(fAtt.files&&fAtt.files[0])});
fCam.addEventListener('change',function(){pickImg(fCam.files&&fCam.files[0])});
fAtt.addEventListener('cancel',function(){PICK=false;setTimeout(resumeLive,300)});
fCam.addEventListener('cancel',function(){PICK=false;setTimeout(resumeLive,300)});

/* ============ INTERAKSI ============ */
function openPanel(){
  S.open=true;panel.classList.add('open');scrim.classList.add('on');fab.classList.add('hide');tip.classList.remove('show');
  renderAll();drawQuota();warmAI()}
function closePanel(){clearAtt();liveStop();dictStop();stopSpeak();S.open=false;panel.classList.remove('open','dsh');scrim.classList.remove('on');fab.classList.remove('hide')}
function grow(){ta.style.height='auto';ta.style.height=Math.min(96,ta.scrollHeight)+'px'}
function syncCp(){cp.classList.toggle('has',!!(ta.value.trim()||ATT))}
function submit(){var v=ta.value;ta.value='';grow();syncCp();send(v)}
fab.addEventListener('click',openPanel);
scrim.addEventListener('click',closePanel);
$(root,'#bMenu').addEventListener('click',function(){panel.classList.toggle('dsh')});
msgsEl.addEventListener('click',function(e){var inMr=e.target.closest&&e.target.closest('.mr'),isMo=e.target.closest&&e.target.closest('button[data-mo]');
  if(inMr&&e.target.closest('button'))setTimeout(closeMr,0);else if(!inMr&&!isMo)closeMr()});
msgsEl.addEventListener('scroll',closeMr,{passive:true});
var dOutB=$(root,'#dOut');if(dOutB)dOutB.addEventListener('click',function(){ask('Keluar dari akun? Obrolan di perangkat ini akan dihapus (yang di akun tetap tersimpan).',doLogout)});
$(root,'#dscrim').addEventListener('click',dashClose);
$(root,'#dNew').addEventListener('click',newChat);
dsl.addEventListener('click',function(e){var d=e.target.closest('button[data-d]');if(d){e.stopPropagation();delThread(d.getAttribute('data-d'));return}var t=e.target.closest('.dt');if(t)openThread(t.getAttribute('data-t'))});
$(root,'#bClose').addEventListener('click',closePanel);
$(root,'#bTrash').addEventListener('click',function(){
  ask('Hapus obrolan ini?',function(){liveStop();stopSpeak();var id=S.tid;if(id)S.threads=S.threads.filter(function(x){return x.id!==id});S.tid=null;S.msgs=[WELCOME];saveLocal();renderAll();drawDash();if(cloud.ref)pushCloud()})});
sd.addEventListener('click',submit);
bLive.addEventListener('click',liveStart);
bMic.addEventListener('click',function(){if(dict.on)dictStop();else dictStart()});
$(root,'#lvEnd').addEventListener('click',function(){liveStop()});
$(root,'#orb').addEventListener('click',function(){ /* ketuk bola: potong bicara Bili & langsung dengarkan */
  if(!L.on)return;
  if(L.state==='speak'||L.state==='idle'){L.my++;liveListen()}});
ta.addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();submit()}e.stopPropagation()});
ta.addEventListener('keyup',function(e){e.stopPropagation()});
ta.addEventListener('input',function(){grow();syncCp()});
chipsEl.addEventListener('click',function(e){var b=e.target.closest('button');if(!b)return;var c=CHIPS[+b.getAttribute('data-i')];if(c)send(c[1])});
/* tombol saran bisa digeser dengan mouse (tarik) dan roda mouse / touchpad di komputer & laptop */
(function(){var dn=false,sx=0,sl=0,mv=0;
  chipsEl.addEventListener('mousedown',function(e){if(e.button!==0)return;dn=true;mv=0;sx=e.clientX;sl=chipsEl.scrollLeft;chipsEl.classList.add('drag')});
  window.addEventListener('mousemove',function(e){if(!dn)return;var dx=e.clientX-sx;if(Math.abs(dx)>4)mv=1;if(mv){chipsEl.scrollLeft=sl-dx;e.preventDefault()}});
  window.addEventListener('mouseup',function(){if(!dn)return;dn=false;chipsEl.classList.remove('drag');setTimeout(function(){mv=0},0)});
  chipsEl.addEventListener('click',function(e){if(mv){e.stopPropagation();e.preventDefault();mv=0}},true);
  chipsEl.addEventListener('dragstart',function(e){e.preventDefault()});
  chipsEl.addEventListener('wheel',function(e){if(chipsEl.scrollWidth<=chipsEl.clientWidth)return;var d=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY;if(!d)return;chipsEl.scrollLeft+=d;e.preventDefault()},{passive:false});
})();
$(root,'#bVoice').addEventListener('click',function(){
  if(!V.ok)return;
  V.on=!V.on;lsSet(VKEY,V.on?'1':'0');drawVoice();
  if(V.on){unlockVoice();speak('Suara Bili aktif.')}else stopSpeak()});
document.addEventListener('visibilitychange',function(){if(document.hidden){if(PICK)return;stopSpeak();if(L.on)liveStop();dictStop()}else if(PICK)setTimeout(function(){PICK=false},1500)});
msgsEl.addEventListener('click',function(e){
  var cpb=e.target.closest('button[data-cp]');
  if(cpb){var cid=cpb.getAttribute('data-cp'),cm=null;S.msgs.forEach(function(x){if(x.i===cid)cm=x});if(!cm&&cid==='welcome')cm=WELCOME;if(cm)copyText(cm.t);return}
  var edb=e.target.closest('button[data-ed]');
  if(edb){EDIT_ID=edb.getAttribute('data-ed');renderAll();var t=msgsEl.querySelector('textarea[data-edta="'+EDIT_ID+'"]');if(t){t.focus();t.setSelectionRange(t.value.length,t.value.length)}return}
  if(e.target.closest('button[data-edcancel]')){EDIT_ID=null;renderAll();return}
  var svb=e.target.closest('button[data-edsave]');
  if(svb){var sid=svb.getAttribute('data-edsave'),sta=msgsEl.querySelector('textarea[data-edta="'+sid+'"]');submitEdit(sid,sta?sta.value:'');return}
  var rmb=e.target.closest('button[data-rm]');
  if(rmb){removeMsg(rmb.getAttribute('data-rm'));return}
  var fbb=e.target.closest('button[data-fb]');
  if(fbb){var fp=fbb.getAttribute('data-fb'),fk=fp.charAt(0),fid=fp.slice(2),fm=null;S.msgs.forEach(function(x){if(x.i===fid)fm=x});
    if(fm){fm.fb=(fm.fb===fk)?'':fk;saveLocal();
      Array.prototype.forEach.call(fbb.parentNode.querySelectorAll('button[data-fb]'),function(b){b.classList.toggle('on',fm.fb===b.getAttribute('data-fb').charAt(0))});
      showToast(fm.fb?'Terima kasih atas masukannya':'Masukan dibatalkan')}
    return}
  var rgb=e.target.closest('button[data-rg]');
  if(rgb){regen(rgb.getAttribute('data-rg'));return}
  var mob=e.target.closest('button[data-mo]');
  if(mob){var mrow=msgsEl.querySelector('[data-mr="'+mob.getAttribute('data-mo')+'"]');
    if(mrow){var was=mrow.classList.contains('open');closeMr();if(!was){mrow.classList.add('open');placeMr(mrow,mob)}}return}
  var shb=e.target.closest('button[data-sh]');
  if(shb){var shid=shb.getAttribute('data-sh'),shm=null;S.msgs.forEach(function(x){if(x.i===shid)shm=x});
    if(shm){if(navigator.share){navigator.share({text:String(shm.t||'')}).catch(function(){})}else copyText(shm.t)}return}
  var rb=e.target.closest('button[data-say]');
  if(rb){var id=rb.getAttribute('data-say'),mm=null;S.msgs.forEach(function(x){if(x.i===id)mm=x});unlockVoice();
    if(panel.classList.contains('sp')&&V.cur===id){stopSpeak();return}
    V.cur=id;Array.prototype.forEach.call(msgsEl.querySelectorAll('.spk.cur'),function(c){c.classList.remove('cur')});rb.classList.add('cur');
    if(mm)speak(mm.t);return}
  var b=e.target.closest('button[data-more]');if(!b)return;
  var lastU=null;for(var i=S.msgs.length-1;i>=0;i--){if(S.msgs[i].r==='u'){lastU=S.msgs[i];break}}
  if(lastU)send(lastU.t+' (jelaskan lebih detail)',true)});
msgsEl.addEventListener('keydown',function(e){
  var taEd=e.target.closest('textarea[data-edta]');
  if(!taEd)return;
  e.stopPropagation();
  if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();submitEdit(taEd.getAttribute('data-edta'),taEd.value)}
  else if(e.key==='Escape'){EDIT_ID=null;renderAll()}});
document.addEventListener('keydown',function(e){if(e.key==='Escape'&&S.open)closePanel()});

/* ============ HANYA MUNCUL DI HOME ============
   Tombol AI tampil kalau: layar sampul/gerbang sudah ditutup DAN halaman yang terbuka adalah Beranda (#home).
   Pindah ke Profil/Proyek/Kontak/dll -> tombol hilang & panel otomatis menutup. */
function onHome(){
  var g=document.getElementById('gatewayScreen');
  var gateOpen=g&&!g.classList.contains('hidden')&&getComputedStyle(g).display!=='none';
  if(gateOpen)return false;
  var h=document.getElementById('home');if(!h)return false;
  if(document.querySelector('body>section.vw'))return h.classList.contains('vw');
  return h.getClientRects().length>0&&getComputedStyle(h).visibility!=='hidden'}
var hiT=0,hiPrev=false,hiRun=0,hiTx=$(root,'#ht');
var HI_CH=Array.from('Tanya Bili 👋'),HI_RM=false;try{HI_RM=window.matchMedia('(prefers-reduced-motion:reduce)').matches}catch(e){}
function hiHide(){clearTimeout(hiT);hiT=0;hiRun++;hi.classList.remove('show');if(hiTx){hiTx.classList.remove('ty');hiTx.textContent=''}}
var HI_GAP=5000;/* jeda antar kemunculan gelembung (ms) */
/* selesai satu putaran: sembunyikan, tunggu HI_GAP, lalu vis() memutar lagi selama Beranda tampil dan panel tertutup */
function hiEnd(){hiHide();hiT=setTimeout(function(){hiT=0},HI_GAP)}
/* gelembung: fade masuk, huruf diketik kiri-kanan (~1,1 dtk), tahan ~3 dtk, dihapus kanan-kiri (~0,6 dtk), lalu hilang */
function hiPlay(){
  if(!hiTx){hi.classList.add('show');hiT=setTimeout(hiEnd,6500);return}
  var run=++hiRun,i=0;clearTimeout(hiT);hiTx.textContent='';hiTx.classList.add('ty');hi.classList.add('show');
  if(HI_RM){hiTx.textContent=HI_CH.join('');hiTx.classList.remove('ty');hiT=setTimeout(hiEnd,6000);return}
  function typ(){if(run!==hiRun)return;i++;hiTx.textContent=HI_CH.slice(0,i).join('');
    if(i<HI_CH.length)hiT=setTimeout(typ,90);else{hiTx.classList.remove('ty');hiT=setTimeout(function(){if(run!==hiRun)return;hiTx.classList.add('ty');del()},3000)}}
  function del(){if(run!==hiRun)return;i--;hiTx.textContent=HI_CH.slice(0,i).join('');
    if(i>0)hiT=setTimeout(del,48);else hiT=setTimeout(hiEnd,260)}
  hiT=setTimeout(typ,520)}
function vis(){
  var show=onHome();
  fab.classList.toggle('on',show);
  /* gelembung "Tanya Bili 👋": muncul berulang (ketik, tahan, hapus, jeda 5 detik) selama Beranda tampil dan panel tertutup */
  if(show&&!S.open&&!hiT&&!tip.classList.contains('show')){hiPlay()}
  if(!show||S.open)hiHide();
  hiPrev=show;
  if(!show&&S.open)closePanel()}
setInterval(vis,400);vis();
document.addEventListener('click',function(){setTimeout(vis,60)},true);
lvLang.addEventListener('click',function(e){
  var b=e.target.closest?e.target.closest('button[data-rl]'):null;if(!b)return;
  RL=b.getAttribute('data-rl');lsSet('bili_rl',RL);drawRL();
  if(L.on&&L.state==='listen'){L.my++;try{if(L.rec){L.rec.onend=null;L.rec.onerror=null;L.rec.abort()}}catch(x){}L.rec=null;liveListen()}});
/* ============ MULAI ============ */
S.msgs=loadLocal();if(!S.msgs.length)S.msgs=[WELCOME];
renderAll();drawAcc();drawVoice();drawQuota();
if(!SR){bMic.style.opacity='.45';bLive.style.opacity='.6'}
waitBK(function(auth){
  try{(auth.onIdTokenChanged||auth.onAuthStateChanged).call(auth,onUser)}catch(e){}
  setInterval(function(){try{var u=auth.currentUser,lg=!!(u&&!u.isAnonymous&&u.email);
    if(lg!==!!S.user||(lg&&S.user&&S.user.uid!==u.uid))onUser(u)}catch(e){}},4000)});
})();
