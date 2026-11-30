const ORIGINS=['https://asworks.web.app','https://asworks.firebaseapp.com','https://aswdesk.web.app','https://aswdesk.firebaseapp.com','https://aslbwork.vercel.app','https://aslbworks.vercel.app','https://aslb.vercel.app','https://aslbadmin.vercel.app','https://aslb-189b4.web.app','https://aslb-189b4.firebaseapp.com'];
module.exports=function cors(req,res){
 const o=req.headers&&req.headers.origin;
 if(o&&ORIGINS.indexOf(o)>-1){
  res.setHeader('Access-Control-Allow-Origin',o);
  res.setHeader('Vary','Origin');
  res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type');
  res.setHeader('Access-Control-Max-Age','86400');
 }
 if(req.method==='OPTIONS'){res.status(204).end();return true}
 return false;
};
