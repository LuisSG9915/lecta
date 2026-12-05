const { chromium } = require("playwright-core");
(async()=>{const b=await chromium.connectOverCDP("http://localhost:9444");const p=b.contexts()[0].pages()[0];
const key=process.argv[2];
console.log(await p.evaluate(async(key)=>{
 if(!window.turnstile){await new Promise((r,j)=>{const s=document.createElement("script");s.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";s.onload=r;s.onerror=()=>j(new Error("script"));document.head.appendChild(s)})}
 const d=document.createElement("div");document.body.appendChild(d);
 return await new Promise(res=>{const t0=Date.now();
  window.turnstile.render(d,{sitekey:key,callback:t=>res({ok:true,ms:Date.now()-t0,tokenLen:t.length,origin:location.origin}),"error-callback":e=>{res({ok:false,err:String(e),ms:Date.now()-t0,origin:location.origin});return true}});
  setTimeout(()=>res({ok:false,timeout:true,origin:location.origin}),30000)})
},key));process.exit(0)})().catch(e=>{console.error(e.message);process.exit(1)})
