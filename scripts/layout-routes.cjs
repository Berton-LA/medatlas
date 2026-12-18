const {chromium}=require('playwright-core')
const fs=require('node:fs')
const [url,dest]=process.argv.slice(2)
const sizes=[[1920,1080],[1440,900],[1366,768],[1280,800],[1180,820],[1024,768],[820,1180],[768,1024],[430,932],[390,844],[375,812],[320,820]]
function inspect(){
 const visible=e=>e.checkVisibility()&&e.getClientRects().length&&e.offsetWidth&&!e.matches('details:not([open]) > :not(summary),details:not([open]) > :not(summary) *')
 const elements=Array.from(document.querySelectorAll('body *')).filter(visible)
 const rect=e=>e.getBoundingClientRect()
 const id=e=>e.tagName+'.'+String(e.className).slice(0,34)
 const large=elements.filter(e=>rect(e).right>innerWidth+2&&!e.closest('dialog,svg')).map(id)
 const rgb=c=>c.match(/[\d.]+/g)?.map(Number)
 const lum=c=>c.slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0)+.05
 const low=new Set()
 for(const e of elements){
  if(e.closest('svg,button:disabled,input:disabled,select:disabled')||!Array.from(e.childNodes).some(x=>x.nodeType===3&&x.textContent.trim()))continue
  const style=getComputedStyle(e), fg=rgb(style.color)
  let bg,par=e
  while(par){const c=rgb(getComputedStyle(par).backgroundColor);if(c?.length===3){bg=c;break}par=par.parentElement}
  if(!bg||fg?.length!==3)continue
  const contrast=lum(fg)/lum(bg)
  if(Math.max(contrast,1/contrast)<(parseFloat(style.fontSize)>=24||parseFloat(style.fontSize)>=18.66&&+style.fontWeight>=700?3:4.49))low.add(id(e)+' '+fg.join(',')+' on '+bg.join(','))
 }
 const clips=elements.filter(e=>e.matches('button,summary,h1,h2,h3')&&e.scrollWidth>e.clientWidth+3).map(id)
 return {overflow:document.documentElement.scrollWidth-innerWidth,large:[...new Set(large)].slice(-6),low:[...low].slice(0,10),clips:[...new Set(clips)].slice(-6)}
}
;(async()=>{
const b=await chromium.launch({channel:'msedge'})
const rows=[],errors=[]
try{
 const p=await b.newPage({viewport:{width:1440,height:900},hasTouch:true})
 p.setDefaultTimeout(12000)
 p.on('pageerror',e=>errors.push(e.message.slice(0,150)))
 await p.goto(url);await p.locator('.ma-stat').first().waitFor()
 async function measure(route){
  for(const [width,height] of sizes){
   await p.setViewportSize({width,height})
   rows.push({route,width,...await p.evaluate(inspect)})
  }
  await p.setViewportSize({width:1440,height:900})
 }
 await p.locator('[title="調整字級"]').tap()
 await p.locator('[title="切換深淺色"]').tap()
 await p.locator('html[data-font-scale=lg][data-theme=dark]').waitFor()
 await p.waitForTimeout(400);await measure('home')
 await p.locator('.ma-diagnostics summary').tap()
 await p.locator('#auto-materials summary').tap()
 await measure('expanded')
 await p.getByRole('button',{name:'智慧遮字',exact:true}).tap()
 await p.locator('dialog[open]').first().waitFor()
 await measure('occlusion')
 await p.goto(url);await p.locator('.ma-stat').first().waitFor()
 for(const [i,name] of [[1,'courses'],[2,'lab'],[3,'reader'],[4,'bank'],[5,'anatomy'],[6,'sync'],[7,'video'],[0,'back']]){
  await p.locator('.nav-tabs button').nth(i).tap();await p.waitForTimeout(250);await measure(name)
 }
 await p.locator('.ma-course .ma-primary').last().tap();await p.locator('.pul').first().waitFor();await measure('pul')
 await p.locator('.nav-tabs button').first().tap();await p.locator('.ma-course .ma-primary').first().tap()
 await p.locator('#library').waitFor();await measure('book')
 await p.goto(new URL('?unit=TODAY',url).href);await p.locator('.d19').first().waitFor();await measure('today')
}finally{
 fs.writeFileSync(dest,JSON.stringify({rows,errors},null,2))
 console.log('cases',rows.length,'overflow',rows.filter(r=>r.overflow>1).length,'errors',errors)
 await b.close()
}
if(errors.length||rows.some(r=>r.overflow>1))process.exitCode=1
})()
