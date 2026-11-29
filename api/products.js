const {db,listProjects,parsePrice,fail}=require('./_lib');
const cors=require('./_cors');
module.exports=async(req,res)=>{
 if(cors(req,res))return;
 if(req.method!=='GET')return res.status(405).json({error:'Metode tidak didukung'});
 res.setHeader('Cache-Control','no-store');
 try{
  const items=[];
  const pr=(await db().ref('products').get()).val()||{};
  Object.keys(pr).forEach(k=>{const p=pr[k];if(p&&p.active!==false&&Number(p.price)>0)items.push({k:k,name:String(p.name||'').slice(0,120),price:Number(p.price),desc:String(p.desc||'').slice(0,160)})});
  (await listProjects()).forEach(x=>{const u=parsePrice(x.price);if(u>0)items.push({k:'pj:'+x.t,name:String(x.t).slice(0,120),price:u,desc:String(x.d||x.desc||'').slice(0,160)})});
  res.status(200).json({items:items});
 }catch(e){fail(res,e,'Daftar produk tidak bisa dibaca')}
};
   
