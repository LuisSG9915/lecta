const { chromium } = require("playwright-core");
const fs=require("fs");
(async()=>{
 const b=await chromium.connectOverCDP("http://localhost:9444");
 const p=b.contexts()[0].pages()[0];
 console.log(await p.url(), await p.evaluate(()=>[location.origin, !!window.Capacitor, document.title]));
 const reqs=[]; p.on("response",r=>{ if(r.url().includes("/api/")) reqs.push(r.status()+" "+r.url().replace("http://localhost:5188","")) });
 await p.getByRole("button",{name:/Usar contraseña/}).click().catch(async()=>{await p.getByText("Iniciar sesión").first().click()});
 await p.getByLabel("Correo").fill("spike-android@example.com");
 await p.getByLabel(/Contraseña/).first().fill(fs.readFileSync(process.argv[2],"utf8"));
 await p.getByRole("button",{name:/Entrar|Iniciar sesión/}).last().click();
 await p.waitForTimeout(6000);
 console.log(reqs.join("\n"));
 console.log(await p.evaluate(()=>({ls:Object.keys(localStorage).filter(k=>/token|bearer|session/i.test(k)), body:document.body.innerText.slice(0,200)})));
 process.exit(0);
})().catch(e=>{console.error(e.message);process.exit(1)});
