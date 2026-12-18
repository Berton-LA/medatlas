const {chromium}=require('playwright-core'),assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge'})
 try{
 const p=await browser.newPage({viewport:{width:320,height:820}})
 p.setDefaultTimeout(7000)
 await p.addInitScript(()=>{
  const read=Storage.prototype.getItem
  Storage.prototype.getItem=function(k){return k.startsWith('ma-eeclass-')?'a'.repeat(32):read.call(this,k)}
  Object.defineProperty(window.chrome,'runtime',{value:{sendMessage:(_,msg,cb)=>{if(msg.type==='LOCAL_SHELF')window.reply=cb}}})
 })
 for(const count of [-1,0,250]){
  await p.goto(process.argv[2])
  const panel=p.locator('#auto-materials')
  await panel.getByText(/核對清冊中/).first().waitFor()
  await p.evaluate(n=>window.reply({ok:n>=0,result:Array.from({length:n},(_,i)=>({page:'https://eclass.ndmutsgh.edu.tw/media/doc/'+i,entry:i,title:'Ribonucleoprotein'.repeat(9),courseName:'生物化學與分子生物學'.repeat(10),version:1}))}),count)
  await panel.locator('summary').click()
  await p.waitForFunction(()=>!document.querySelector('#auto-materials summary').innerText.includes('核對清冊中'))
  if(count<0)assert.match(await panel.innerText(),/連線失敗/)
  assert.equal(await panel.getByText('原始教材',{exact:true}).count(),Math.max(0,count))
  await p.evaluate(()=>{
   document.querySelector('.ma-course h3').textContent='醫學生物化學'.repeat(30)+'Ribonucleoprotein'.repeat(10)
   document.querySelector('.ma-course button,.ma-course a').setAttribute('disabled','')
  })
  for(const width of [320,390,820,1440]){
   await p.setViewportSize({width,height:820})
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  }
  console.log('ok',count)
 }
 }finally{await browser.close()}
})()
