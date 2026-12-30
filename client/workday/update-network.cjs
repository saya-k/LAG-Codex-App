'use strict';
// The desktop updater must use the same OS network settings as the user's
// browser. net.fetch cancels manual redirects without exposing Location on
// some Electron versions; net.request exposes the hop before it is followed.
const {setTimeout:pause}=require('node:timers/promises');

function request(net,url,{headers,redirect,signal}){
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    // The local-only widget's default session denies all remote requests.
    // Keep it locked. Use a separate, non-persistent, main-process-only
    // partition for the fixed release endpoints, with no cookies or cache.
    const req=net.request({url,partition:'lag-release-check',method:'GET',
      redirect:'manual',credentials:'omit',cache:'no-store'});
    let body,done=false;
    const timer=setTimeout(()=>fail(Error('net::ERR_TIMED_OUT')),12000);
    function cleanup(){
      done=true;
      clearTimeout(timer);
      signal.removeEventListener('abort',cancel);
    }
    function fail(err){
      if(done)return;
      cleanup();
      if(body)body.destroy(err);
      else reject(err);
      req.abort();
    }
    const cancel=()=>fail(signal.reason);
    signal.addEventListener('abort',cancel,{once:true});
    req.on('error',fail);
    req.on('login',(_auth,reply)=>reply());
    req.once('redirect',(status,method,location)=>{
      if(done)return;
      if(redirect!=='manual'||method!=='GET')return fail(Error('Redirected feed'));
      cleanup();
      // Do not call followRedirect. The existing verifier must allowlist
      // every destination before the next independent request is made.
      resolve({status,redirected:false,headers:new Headers({location}),body:null});
    });
    req.once('response',res=>{
      if(done)return;
      clearTimeout(timer);
      const get=key=>{
        const value=res.headers[key.toLowerCase()];
        return Array.isArray(value)?value.join(', '):value??null;
      };
      const status=res.statusCode;
      if(status!==200){
        const limited=status===429||(status===403&&(get('x-ratelimit-remaining')==='0'||get('retry-after')!=null));
        return fail(Object.assign(Error('Update HTTP error'),{status,code:limited?'UPDATE_LIMIT':'UPDATE_HTTP'}));
      }
      body=res;
      body.once('end',cleanup);
      body.once('error',cleanup);
      body.once('aborted',()=>fail(Error('net::ERR_CONNECTION_CLOSED')));
      body.once('close',()=>{
        if(!done){cleanup();req.abort();}
      });
      resolve({status,redirected:false,headers:{get},body});
    });
    try{
      for(const [name,value] of Object.entries(headers))req.setHeader(name,value);
      req.end();
    }catch(err){fail(err);}
  });
}

function systemFetch(net){
  return async(url,options)=>{
    try{return await request(net,url,options);}
    catch(err){
      // Retry only an idempotent GET before a response body has been handed
      // out. Never restart a partial file, a cancelled or rejected response.
      if(options.signal.aborted||!(/^net::ERR_(TIMED_OUT|CONNECTION_(TIMED_OUT|RESET|CLOSED)|NETWORK_CHANGED|NAME_NOT_RESOLVED)\b/.test(err.message)||
         [502,503,504].includes(err.status)))throw err;
      await pause(350,undefined,{signal:options.signal});
      return request(net,url,options);
    }
  };
}
module.exports={systemFetch};
