// Encode the controlled-clock capture in Chromium, then write a seekable VP9 WebM.
// node video/encode.cjs frames output.webm
const fs=require('fs'),path=require('path');
const {chromium}=require(process.env.PW||'playwright-core');
const [dir,dest]=process.argv.slice(2),fps=30;
const files=fs.readdirSync(dir).filter(f=>/^\d+\.jpg$/.test(f)).sort();
if(!files.length||files.some((f,i)=>parseInt(f)!==i))throw Error('Missing frame');
const bytes=n=>Buffer.from(n.toString(16).padStart(Math.ceil(n.toString(16).length/2)*2,'0'),'hex');
const cat=(...parts)=>Buffer.concat(parts);
function tag(id,...parts){
 const data=cat(...parts.map(p=>typeof p==='number'?bytes(p):Buffer.from(p)));
 const size=Buffer.alloc(4);size.writeUInt32BE(0x10000000+data.length);
 return cat(bytes(id),size,data);
}
function webm(chunks){
 const header=tag(0x1a45dfa3,tag(0x4286,1),tag(0x42f7,1),tag(0x42f2,4),tag(0x42f3,8),tag(0x4282,'webm'),tag(0x4287,4),tag(0x4285,2));
 const dur=Buffer.alloc(8);dur.writeDoubleBE(files.length*1000/fps);
 const info=tag(0x1549a966,tag(0x2ad7b1,1000000),tag(0x4489,dur),tag(0x4d80,'better-ocr'),tag(0x5741,'WebCodecs'));
 const tracks=tag(0x1654ae6b,tag(0xae,tag(0xd7,1),tag(0x73c5,1),tag(0x83,1),tag(0x86,'V_VP9'),tag(0x23e383,Math.round(1e9/fps)),tag(0xe0,tag(0xb0,1280),tag(0xba,720))));
 const seek=pos=>{const b=Buffer.alloc(4);b.writeUInt32BE(pos);return tag(0x114d9b74,tag(0x4dbb,tag(0x53ab,bytes(0x1c53bb6b)),tag(0x53ac,b)))};
 let pos=seek(0).length+info.length+tracks.length;
 const clusters=[],cues=[];
 for(let i=0;i<chunks.length;){
  const base=chunks[i].ms,blocks=[];
  if(!chunks[i].key)throw Error('Expected key frame');
  cues.push(tag(0xbb,tag(0xb3,base),tag(0xb7,tag(0xf7,1),tag(0xf1,pos))));
  do{
   const {ms,key,data}=chunks[i++],b=Buffer.from([129,0,0,key?128:0]);
   b.writeInt16BE(ms-base,1);blocks.push(tag(0xa3,b,data));
  }while(i<chunks.length&&!chunks[i].key);
  const cluster=tag(0x1f43b675,tag(0xe7,base),...blocks);clusters.push(cluster);pos+=cluster.length;
 }
 return cat(header,tag(0x18538067,seek(pos),info,tracks,...clusters,tag(0x1c53bb6b,...cues)));
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME});
 const p=await browser.newPage();
 await p.goto('file://'+path.resolve(__dirname,'../app/index.html'));
 const chunks=[];
 await p.exposeFunction('receive',(t,key,str)=>chunks.push({ms:Math.round(t/1000),key,data:Buffer.from(str,'base64')}));
 await p.evaluate(fps=>{
  const c=new OffscreenCanvas(1280,720),ctx=c.getContext('2d');
  let error;const pending=[];
  const enc=new VideoEncoder({error:e=>error=e,output:chunk=>{
   const a=new Uint8Array(chunk.byteLength);chunk.copyTo(a);
   let raw='';for(let j=0;j<a.length;j+=16384)raw+=String.fromCharCode(...a.subarray(j,j+16384));
   pending.push(receive(chunk.timestamp,chunk.type==='key',btoa(raw)));
  }});
  enc.configure({codec:'vp09.00.31.08',width:1280,height:720,framerate:fps,bitrate:4200000,latencyMode:'realtime',hardwareAcceleration:'prefer-software'});
  window.add=async([i,s])=>{
   const img=await createImageBitmap(new Blob([Uint8Array.from(atob(s),v=>v.charCodeAt(0))],{type:'image/jpeg'}));
   ctx.drawImage(img,0,0);img.close();
   const frame=new VideoFrame(c,{timestamp:Math.round(i*1e6/fps),duration:Math.round(1e6/fps)});
   enc.encode(frame,{keyFrame:i%60===0});frame.close();
   if(enc.encodeQueueSize>3)await new Promise(r=>enc.addEventListener('dequeue',r,{once:true}));
   if(error)throw error;
  };
  window.finish=async()=>{await enc.flush();await Promise.all(pending);enc.close()};
 },fps);
 for(const [i,f] of files.entries())await p.evaluate(v=>add(v),[i,fs.readFileSync(path.join(dir,f)).toString('base64')]);
 await p.evaluate(()=>finish());await browser.close();
 if(chunks.length!==files.length||chunks.some((c,i)=>c.ms!==Math.round(i*1000/fps)))throw Error('Frame count or timestamps changed');
 fs.writeFileSync(dest,webm(chunks));
 console.log(files.length,'frames,',files.length/fps,'seconds; every timestamp verified');
})().catch(e=>{console.error(e);process.exit(1)});
