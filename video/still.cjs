// node video/still.cjs card width height out.png [scale]
const {chromium}=require(process.env.PW||'playwright-core');const [,,id,w,h,out,s]=process.argv;
(async()=>{const b=await chromium.launch({executablePath:process.env.CHROME||process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell'});
const p=await b.newPage({viewport:{width:+w,height:+h},deviceScaleFactor:+(s||1)});p.on('pageerror',e=>console.log('ERR',e.message));
await p.goto('file://'+__dirname+'/cards.html#'+id);await p.waitForFunction(()=>window.READY);await p.waitForTimeout(300);await p.screenshot({path:out});await b.close()})()
