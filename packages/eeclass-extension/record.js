// Ephemeral chunks. Do not write to extension storage, IndexedDB, Cache Storage or a server.
let session,message=''
const badge=(id,value)=>chrome.runtime.sendMessage({dest:'indicator',id,badge:value})
function status(){
 const s=session
 if(!s)return {active:false,message}
 return {active:true,elapsed:Math.floor(elapsed(s)),paused:s.rec.state==='paused',silent:s.silent,clock:s.clock}
}
function elapsed(s){return (s.total+(s.rec.state==='recording'?performance.now()-s.start:0))/1000}
function save(blob,name){
 const a=document.createElement('a')
 a.href=URL.createObjectURL(blob);a.download=name;a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}
function finish(keep=false){
 const s=session
 if(!s)return
 session=undefined;clearInterval(s.timer);badge(s.id,'').catch(()=>{})
 message=keep?'請確認錄音及時間對照檔已下載，僅適用錄音時間。':'已中止並捨棄暫存'
 s.rec.onstop=()=>{
  if(keep&&s.heard&&s.chunks.length){
   const base='MedAtlas-recording-'+Date.now()
   save(new Blob(s.chunks,{type:'audio/webm'}),base+'.webm')
   save(new Blob([JSON.stringify({clock:'recording',exact:false,samples:s.samples})],{type:'application/json'}),base+'.clock.json')
  }else if(keep)message='無聲，未存檔'
  s.chunks.length=0
 }
 if(s.rec.state!=='inactive')s.rec.stop()
 s.stream.getTracks().forEach(t=>t.stop());s.ctx.close()
}
async function begin(m){
 if(session)return
 const stream=await navigator.mediaDevices.getUserMedia({audio:{mandatory:{chromeMediaSource:'tab',chromeMediaSourceId:m.streamId}},video:false})
 let ctx
 try{
  ctx=new AudioContext();await ctx.resume()
  const source=ctx.createMediaStreamSource(stream),analyzer=ctx.createAnalyser(),buf=new Float32Array(2048)
  source.connect(analyzer);source.connect(ctx.destination)
  const rec=new MediaRecorder(stream,{mimeType:'audio/webm;codecs=opus',audioBitsPerSecond:64000})
  const s=session={stream,rec,ctx,id:m.id,chunks:[],samples:[{recorded:0,...m.clock}],clock:m.clock,total:0,start:performance.now(),silent:true}
  rec.ondataavailable=e=>{if(e.data.size)s.chunks.push(e.data)}
  rec.onerror=()=>{if(session===s)finish()}
  for(const track of stream.getTracks())track.onended=rec.onerror
  rec.start(1500)
  async function tick(){
   try{
    const now=await badge(s.id,rec.state==='paused'?'II':'REC')
    if(session!==s)return
    if(!now||elapsed(s)>14400)return finish()
    analyzer.getFloatTimeDomainData(buf)
    s.silent=!buf.some(x=>Math.abs(x)>.001)
    if(!s.silent&&rec.state==='recording')s.heard=true
    s.clock=now;s.samples.push({recorded:elapsed(s),hold:rec.state==='paused',...now})
   }catch{if(session===s)finish()}
  }
  s.timer=setInterval(tick,1000);await tick()
 }catch(e){stream.getTracks().forEach(t=>t.stop());ctx?.close();finish();throw e}
}
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
 if(m.dest!=='recorder'||sender.id!==chrome.runtime.id||sender.tab)return
 const s=session
 if(m.cmd==='start'){begin(m).then(()=>reply(status()),()=>reply(null));return true}
 if(s){
  if(m.cmd==='interrupt'&&(m.switching?s.id!==m.id:s.id===m.id))finish()
  if(m.cmd==='hold'){
   if(s.rec.state==='paused'){s.start=performance.now();s.rec.resume()}
   else{s.total+=performance.now()-s.start;s.rec.pause()}
  }
  if(m.cmd==='cancel'||m.cmd==='stop')finish(m.cmd==='stop')
 }
 reply(status())
})
