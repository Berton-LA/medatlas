// Run with playwright-core, Chromium for Testing and an isolated temporary profile.
// node scripts/layout-browser.cjs <url> <chrome executable> <report.json>
const {chromium}=require('playwright-core')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const [url,executablePath,report]=process.argv.slice(2)
const sizes=[[1920,1080],[1440,900],[1366,768],[1280,800],[1180,820],[1024,768],[820,1180],[768,1024],[430,932],[390,844],[375,812],[320,820]]
function measure(){
 const all=css=>Array.from(document.querySelectorAll(css)).filter(e=>e.checkVisibility()&&e.getClientRects().length&&e.offsetWidth&&!e.matches('details:not([open]) > :not(summary),details:not([open]) > :not(summary) *'))
 const box=e=>e.getBoundingClientRect()
 const delta=values=>values.length?Math.max(...values)-Math.min(...values):0
 const cards=all('.ma-stat'), courses=all('.ma-course')
 const edges=all('.ma-welcome,.ma-stats,.ma-links,.ma-course,.ma-home>.ma-shelf,.ma-home>.coach,.ma-tools')
 const bounds=Math.max(...['left','right'].map(k=>delta(edges.map(x=>box(x)[k]))))
 const groups=new Map()
 for(const c of cards){const t=Math.round(box(c).top);groups.set(t,[...(groups.get(t)||[]),c])}
 const align=Math.max(0,...[...groups.values()].flatMap(row=>['h3','strong','.ma-more'].map(sel=>delta(row.map(c=>box(c.querySelector(sel)).top))).concat(delta(row.map(c=>box(c).bottom)))))
 const columns=groups.values().next().value?.length
 const controls=all('.ma-home :is(a,button,summary),.ma-nav button')
 const small=controls.filter(el=>box(el).height<43.9||box(el).width<43.9)
 const overlap=controls.filter((a,i)=>controls.slice(i+1).some(b=>{
  const x=box(a),y=box(b)
  return Math.min(x.right,y.right)-Math.max(x.left,y.left)>1&&Math.min(x.bottom,y.bottom)-Math.max(x.top,y.top)>1
 }))
 const clip=all('.ma-home :is(p,h1,h2,h3,small,button,summary,a,strong,span),.ma-nav button').filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+2)
 const describe=arr=>[...new Set(arr.map(e=>e.className||e.tagName+' '+e.textContent.slice(0,18)))]
 const shelf=box(document.querySelector('#auto-materials')).height
 const courseEdge=delta(courses.map(c=>box(c.querySelector('.ma-primary')).left))
 const overflow=document.documentElement.scrollWidth-innerWidth
 const pass=cards.length===4&&courses.length===2&&edges.length===8&&!small.length&&!overlap.length&&!clip.length&&bounds<=2&&align<=2&&courseEdge<=2&&overflow<=1
 return {viewport:innerWidth,columns,bounds,align,courseEdge,shelf,overflow,overlap:describe(overlap),small:describe(small),clip:describe(clip),pass}
}
;(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'atlas-zoom-'))
 // No host permissions, scripts or network requests. Use the browser zoom API, not CSS transforms.
 fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({name:'Test viewport',version:'1.0',manifest_version:3,background:{service_worker:'zoom.js'}}))
 fs.writeFileSync(path.join(dir,'zoom.js'),'chrome.runtime.onInstalled.addListener(()=>{})')
 const ctx=await chromium.launchPersistentContext('',{executablePath,headless:true,args:['--disable-extensions-except='+dir,'--load-extension='+dir],viewport:{width:1440,height:900},hasTouch:true})
 const rows=[],errors=[]
 try{
 const w=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker')
 const p=ctx.pages()[0]||await ctx.newPage()
 p.on('pageerror',e=>errors.push(e.message.slice(0,140)))
 await p.goto(url)
 await p.locator('.ma-stat').first().waitFor()
 await p.evaluate(()=>document.fonts.ready)
 for(const [scale,theme] of [['md','light'],['md','dark'],['lg','dark'],['lg','light']]){
  for(const [attr,key,value] of [['theme','切換深淺色',theme],['font-scale','調整字級',scale]]){
   for(let i=0;i<4&&await p.locator('html').getAttribute('data-'+attr)!==value;i++){
    await p.locator('[title="'+key+'"]').click()
    await p.waitForTimeout(180)
   }
   if(await p.locator('html').getAttribute('data-'+attr)!==value)throw Error('settings '+attr)
  }
  for(const zoom of [1,.8,1.25,1.5]){
   const actual=await w.evaluate(async z=>{const [t]=await chrome.tabs.query({active:true,lastFocusedWindow:true});await chrome.tabs.setZoom(t.id,z);return chrome.tabs.getZoom(t.id)},zoom)
   if(Math.abs(actual-zoom)>.001)throw Error('zoom')
   for(const [width,height] of sizes){
    await p.setViewportSize({width,height})
    await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))
    const m=await p.evaluate(measure)
    if(Math.abs(m.viewport-width/actual)>2)throw Error('viewport mismatch '+JSON.stringify([width,actual,m.viewport]))
    rows.push({width,height,zoom,scale,theme,...m})
   }
  }
 }
 }finally{
  fs.writeFileSync(report,JSON.stringify({errors,rows},null,2))
  console.log('cases',rows.length,'fail',rows.filter(x=>!x.pass).length,'errors',errors,rows.find(x=>!x.pass))
  await ctx.close()
  for(const f of ['manifest.json','zoom.js'])fs.unlinkSync(path.join(dir,f))
  fs.rmdirSync(dir)
 }
 if(errors.length||rows.some(x=>!x.pass))process.exitCode=1
})()
