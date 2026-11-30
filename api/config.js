const cors=require('./_cors');
module.exports=(req,res)=>{
 if(cors(req,res))return;
 res.setHeader('Cache-Control','no-store');
 res.json({clientId:String(process.env.PAYPAL_CLIENT_ID||'').trim()||null,name:process.env.PRODUCT_NAME||'Asalibi Studio'});
};
