const {db,pp,parsePrice,findProject,body,fail}=require('./_lib');
const cors=require('./_cors');

/* hanya akun yang sudah daftar & terkonfirmasi email yang boleh membeli (tanpa modul tambahan) */
async function who(token){
 if(!token||typeof token!=='string'||token.length>4000)return null;
 const https=require('https');
 const key=process.env.FIREBASE_API_KEY||'AIzaSyCd3OEcXD5MCjEGfbVxwX3SagmMbFF-fc0';
 const ref=process.env.AUTH_REFERER||'https://asworks.web.app/';
 const payload=JSON.stringify({idToken:token});
 try{
  const r=await new Promise((ok,no)=>{
   const q=https.request({method:'POST',hostname:'identitytoolkit.googleapis.com',path:'/v1/accounts:lookup?key='+encodeURIComponent(key),
    headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(payload),'Referer':ref},timeout:10000},x=>{
    let b='';x.setEncoding('utf8');x.on('data',c=>b+=c);x.on('end',()=>{let j=null;try{j=JSON.parse(b)}catch(e){}ok({s:x.statusCode,j})})});
   q.on('timeout',()=>q.destroy(new Error('timeout')));q.on('error',no);q.write(payload);q.end();
  });
  const u=r.j&&r.j.users&&r.j.users[0];
  if(r.s!==200||!u||!u.email||u.emailVerified!==true||u.disabled)return null;
  return{email:String(u.email).toLowerCase(),uid:u.localId};
 }catch(e){return null}
}
module.exports=async(req,res)=>{
 if(cors(req,res))return;
 if(req.method!=='POST')return res.status(405).json({error:'Metode tidak didukung.'});
 const b=body(req);
 try{
  if(!(await who(b.idToken)))return res.status(401).json({error:'Masuk atau daftar dulu (email harus terkonfirmasi) untuk membeli.'});
  let cid,name,price;
  if(b.projectTitle){
   const t=String(b.projectTitle).slice(0,100),x=await findProject(t);price=x?parsePrice(x.price):0;
   if(!price)return res.status(404).json({error:'Proyek tidak ditemukan atau belum berharga.'});
   cid='pj:'+t;name=t;
  }else{
   const id=String(b.productId||'');
   if(!/^[A-Za-z0-9_-]{1,40}$/.test(id))return res.status(400).json({error:'Produk tidak valid.'});
   const p=(await db().ref('products/'+id).get()).val();
   if(!p||!(Number(p.price)>0)||p.active===false)return res.status(404).json({error:'Produk tidak ditemukan.'});
   cid=id;name=String(p.name);price=Number(p.price);
  }
  const o=await pp('/v2/checkout/orders','POST',{intent:'CAPTURE',purchase_units:[{custom_id:cid,description:name.slice(0,120),amount:{currency_code:'USD',value:price.toFixed(2)}}]});
  res.json({id:o.id});
 }catch(e){fail(res,e,'Gagal membuat pesanan PayPal. Coba lagi sebentar.')}
};
