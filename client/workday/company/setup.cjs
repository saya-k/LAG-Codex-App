'use strict';
const path=require('node:path');
// Capability, not consent: never infer enrollment from a command line or old profile.
function isEnterprise(app){
  if(process.platform!=='win32'||app?.isPackaged!==true)return false;
  try{return require(path.join(app.getAppPath(),'package.json')).lagCompanyMode==='optin-review-v1'}
  catch{return false}
}
module.exports={isEnterprise};
