// Drive the real app under a paused Playwright clock. One screenshot per output frame.
// node video/make-video.cjs --frames folder  (or --draft folder for two frames per second)
// node video/encode.cjs folder output.webm
const fs=require('fs'),path=require('path');
const {chromium}=require(process.env.PW||'playwright-core');
const ROOT=path.resolve(__dirname,'..'),FPS=30,CAP=112;
const out=process.argv[3],EVERY=process.argv[2]==='--draft'?15:1;
fs.mkdirSync(out,{recursive:true});
const WRITE_WORD='love';
let n=0,page; const marks=[];
async function frame(k=1){
 for(let i=0;i<k;i++){
  await page.clock.runFor(Math.round((n+1)*1000/FPS)-Math.round(n*1000/FPS));
  if(n%EVERY===0)await page.screenshot({type:'jpeg',quality:96,path:path.join(out,String(n).padStart(5,'0')+'.jpg')});
  n++;
 }
}
const sec=s=>frame(Math.round(s*FPS));
async function overlay(){await page.evaluate(async h=>{
  if(!document.getElementById('v-cap')){const s=document.createElement('style');s.textContent=`#v-cap{position:fixed;left:0;right:0;bottom:0;height:${h}px;background:#16213a;color:#fff;font:700 36px/${h}px Cantarell,sans-serif;text-align:center;z-index:9999;pointer-events:none}#v-cur{position:fixed;left:0;top:0;z-index:9998;pointer-events:none;display:none}html{overflow:hidden!important;scroll-behavior:auto!important}body{padding-bottom:84px!important;overflow-anchor:none}*{cursor:none!important;user-select:none!important}`;document.head.append(s);
   const c=document.createElement('div');c.id='v-cap';document.body.append(c);const k=document.createElement('div');k.id='v-cur';k.innerHTML='<svg width="30" height="30" viewBox="0 0 30 30"><path d="M2 2l8 23 4-9 9-4z" fill="#16213a" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';document.body.append(k)}
  await document.fonts.ready;await document.fonts.load('700 36px Cantarell')},CAP)}
async function cap(t){marks.push([n/FPS,t]);console.log((n/FPS).toFixed(2),t,await status());await page.evaluate(t=>{document.getElementById('v-cap').textContent=t},t)}
let cur=[900,560];
async function at(x,y){cur=[x,y];await page.mouse.move(x,y);await page.evaluate(([x,y])=>{const k=document.getElementById('v-cur');k.style.display='block';k.style.transform=`translate(${x-2}px,${y-2}px)`},[x,y])}
async function glide(x,y,s){const[a,b]=cur,N=Math.max(2,Math.round(s*FPS));for(let i=1;i<=N;i++){const u=i/N,e=u*u*(3-2*u);await at(a+(x-a)*e,b+(y-b)*e);await frame()}}
const box=async sel=>{const b=await page.locator(sel).first().boundingBox();return[b.x+b.width/2,b.y+b.height/2,b]};
async function click(sel,s=.8){const[x,y]=await box(sel);await glide(x,y,s);await frame(4);await page.mouse.down();await page.mouse.up();await frame(2)}
async function open(file){await page.goto('file://'+path.join(ROOT,file));}
// Chromium may deliver several mouse moves in one capture frame. Timestamp
// each at its own distance along the pen path, independent of render load.
async function installPenClock(){
 await page.evaluate(()=>{
  let last, time;
  const canvas=document.getElementById('word-canvas');
  const stamp=e=>{
   if(e.type==='pointerdown'){last=e;time=performance.now()}
   else if(last)time+=1000*Math.hypot(e.clientX-last.clientX,e.clientY-last.clientY)/window.penSpeed;
   else return;
   Object.defineProperty(e,'timeStamp',{value:time});
   last=e.type==='pointerup'?null:e;
  };
  for(const name of ['pointerdown','pointermove','pointerup'])canvas.addEventListener(name,stamp,true);
 });
}
async function pen(strokes,speed){for(const s of strokes){
  await glide(s[0][0],s[0][1],.2);
  await page.evaluate(v=>{window.penSpeed=v},speed);
  await page.mouse.down();
  let d=[0];for(let i=1;i<s.length;i++)d.push(d[i-1]+Math.hypot(s[i][0]-s[i-1][0],s[i][1]-s[i-1][1]));const L=d[d.length-1],N=Math.max(3,Math.round(L/speed*FPS));let j=1;
  for(let i=1;i<=N;i++){const q=L*i/N;while(j<s.length-1&&d[j]<=q){await page.mouse.move(s[j][0],s[j][1]);j++}const u=d[j]===d[j-1]?1:Math.min(1,(q-d[j-1])/(d[j]-d[j-1]));await at(s[j-1][0]+(s[j][0]-s[j-1][0])*u,s[j-1][1]+(s[j][1]-s[j-1][1])*u);await frame()}
  await page.mouse.up()}}
const status=()=>page.evaluate(()=>document.querySelector('#status').textContent+' | '+[...document.querySelectorAll('.read-btn')].map(b=>b.textContent).join(''));
async function until(fn,max=6){for(let i=0;i<max*FPS;i++){if(await page.evaluate(fn))return;await frame()}console.log('until: gave up',fn.toString(),await status())}
async function slide(to,s,id='#bend'){const b=(await box(id))[2],v=+(await page.locator(id).inputValue()),X=t=>b.x+14+(b.width-28)*t/100,y=b.y+b.height/2;if(Math.hypot(cur[0]-X(v),cur[1]-y)>4)await glide(X(v),y,.6);await page.mouse.down();await glide(X(to),y,s);await page.mouse.up();await frame(2)}

async function pan(y,s=.9){
 const a=await page.evaluate(()=>scrollY),N=Math.round(s*FPS);
 for(let i=1;i<=N;i++){let u=i/N;await page.evaluate(y=>scrollTo(0,y),a+(y-a)*u*u*(3-2*u));await frame()}
}
async function detail(i){
 const r=await page.locator('#reads .read-btn').nth(i).boundingBox();await glide(r.x+r.width/2,r.y+r.height/2,1);await page.mouse.click(...cur);await frame(2);
 const y=await page.evaluate(()=>document.querySelector('#detail').getBoundingClientRect().bottom+scrollY-612);
 await pan(y,1.05);
 console.log('detail',await page.locator('#detail-title').textContent(),await box('#detail-again'));
}
(async()=>{
 const br=await chromium.launch({executablePath:process.env.CHROME});
 page=await br.newPage({viewport:{width:1280,height:720}});
 page.on('pageerror',e=>{throw e});
 await page.clock.install({time:new Date('2026-12-23T12:00:00Z')});
 await page.clock.pauseAt(new Date('2026-12-23T12:00:01Z'));
 const S=require('vm').runInNewContext(fs.readFileSync(path.join(ROOT,'app/samples.js'),'utf8')+';globalThis.NEARLY_SAMPLES',{});
 // 1. The word. Let the page load before the first frame, then hold its own opening bend until the question has been read.
 await open('app/index.html');await overlay();
 await page.waitForSelector('#app:not([hidden])');for(let i=0;i<400&&!(await page.evaluate(()=>document.querySelectorAll('#ticks .tick').length===2));i++)await page.clock.runFor(16);
 await page.evaluate(()=>{const b=document.querySelector('#bend');b.value=0;b.dispatchEvent(new Event('input',{bubbles:true}))});await page.clock.runFor(100);

 // Ease the browser scroll to the same letter panel, leaving room for the captions.
 await page.evaluate(()=>{document.querySelector('#detail').scrollIntoView=()=>{}});
 await installPenClock();
 await at(1060,375);
 await cap('The writer meant “puzzle”. OCR reads “nwzzle”.');
 await glide(438,500,1.65);await glide(205,505,1.35);await sec(.45);
 await cap('Look at the first two letters.');
 await glide(171,280,1.05);await glide(445,330,1.25);await sec(.35);
 await cap('Drag the slider to bend just those strokes.');
 await glide(156,548,1.1);await slide(100,3.25);
 await cap('Now it reads “puzzle”. What changed?');
 await glide(440,490,1.45);await detail(0);
 await cap('Here’s the p on its own. Pull it back.');
 await slide(0,2.85,'#detail-bend');await sec(.4);
 await cap('That open arch looks like an n.');
 const [bx,by]=await box('#detail-big');await glide(bx+52,by+32,1.55);await sec(.55);
 await cap('Watch the loop widen and the scores change.');
 await slide(100,3.35,'#detail-bend');
 await cap('Halfway through the bend, n becomes p.');
 await glide(bx+60,by+45,1.35);await pan(100,1.05);await click('#detail-close',1.05);await pan(0,.36);
 await cap('Now try writing “love”, one letter at a time.');
 await click('#mode-btn',1.25);
 await pan(92,.7);await click('#custom-word',1.15);
 for(const c of WRITE_WORD){await page.keyboard.type(c);await sec(.21)}
 await page.keyboard.press('Enter');await page.evaluate(()=>document.activeElement.blur());await pan(0,.65);
 await cap('Replaying public UJI pen strokes.');
 const drawn=[],W=S.words.find(w=>w.word===WRITE_WORD);
 const place=await page.evaluate(()=>{const c=document.querySelector('#word-canvas').getBoundingClientRect(),g=JSON.parse(document.querySelector('#word-stage').dataset.geom);return{c:{x:c.left,y:c.top},b:g.boxes}});
 const all=W.letters.flatMap(l=>l.strokes.flat()),y0=Math.min(...all.map(p=>p[1])),y1=Math.max(...all.map(p=>p[1]));
 for(let i=0;i<W.letters.length;i++){const l=W.letters[i],b=place.b[i],p=l.strokes.flat(),x0=Math.min(...p.map(q=>q[0])),x1=Math.max(...p.map(q=>q[0])),s=Math.min(b.w*.8/Math.max(...W.letters.map(m=>{const q=m.strokes.flat().map(z=>z[0]);return Math.max(...q)-Math.min(...q)})),b.h*.72/(y1-y0));
  const pts=l.strokes.map(k=>k.map(q=>[place.c.x+b.x+b.w/2+(q[0]-(x0+x1)/2)*s,place.c.y+b.y+b.h*.12+(q[1]-y0)*s]));drawn.push(pts);if(i===2)await cap('Each letter gets its own reading.');await pen(pts,410);await sec(.28)}

 await glide(1000,480,1.3);
 await cap('“love” looks right now. Rewind the bend.');
 await glide(695,526,1.5);await sec(.5);
 await slide(0,2.05);
 const reads=(await status()).split('| ')[1];
 console.log('original',reads);
 await cap('It saw f and u where we wanted l and v.');
 await glide(415,480,1.18);await slide(100,2.3);
 // One clean still of this state for the gallery.
 const veil=v=>page.evaluate(v=>{for(const i of['v-cap','v-cur'])document.getElementById(i).style.visibility=v},v);await veil('hidden');await page.screenshot({path:path.join(ROOT,'docs/shots/write-own-1280.png')});await veil('visible');
 const idx=W.letters.map((l,i)=>reads[i]!==l.letter?i:-1).filter(i=>i>=0).pop();

 await cap('Why did the v read as u?');
 await detail(idx);
 await cap('Watch the round bottom sharpen.');
 await slide(0,1.65,'#detail-bend');await slide(100,1.8,'#detail-bend');
 await cap('Use the adjusted letter as a tracing guide.');
 await click('#detail-again',1);await pan(0,.72);await sec(.45);
 await cap('Scripted rewrite over the guide.');
 const guide=await page.evaluate(([ss,l])=>NearlyEngine.repair(NearlyEngine.loadReader(NEARLY_WEIGHTS),ss,l,{okP:.7,maxMove:.25}).strokes,[drawn[idx],W.letters[idx].letter]);
 await pen(guide.map(k=>k.map(q=>[q[0],q[1]])),350);
 await sec(.78);await glide(684,505,1.1);console.log('rewrite',await status(),await page.locator('#redo-note').textContent());
 await cap('Now it reads v without a bend.');
 await glide(920,505,1.25);await glide(1190,100,1.4);
 await click('#mode-btn',.27);
 await cap('In testing, better-ocr fixed 50 of 71 misreads.');
 await glide(710,450,2.1);await slide(0,1.75);
 await cap('We haven’t tested whether people read it better.');
 await slide(100,2.45);await sec(.85);
 console.log('seconds',n/FPS,'frames',n,await status());
 fs.writeFileSync(path.join(out,'captions.json'),JSON.stringify(marks));
 await br.close();
})().catch(e=>{console.error(e);process.exit(1)});
