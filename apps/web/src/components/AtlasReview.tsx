import {useState,useEffect} from 'react'
import type {Citation} from '../engines/atlasReference'
import {db} from '../db/medatlasDb'
import {maskBlocks,norm,maskVersion,allowedImage} from '../engines/labReview'
import {validPin,validBox} from '../engines/ospeScope'
import {names,key,markers,emptyPoint,split,distinct,markKind,type Target,type Spec,type XY,type Meta,type Rect,classify} from '../engines/atlasTargets'
import {Lens,selection,validMark} from './AtlasLens'
import {partition,saveEntry,patch,sha,type Analysis,type Entry} from '../engines/atlasScan'

export function mergePoints(p:Target,dest:Target){
 if(p.id===dest.id||p.specimenId!==dest.specimenId||p.imageVersionHash!==dest.imageVersionHash||p.courseId!==dest.courseId)throw Error('只可合併同圖同版的相同考點')
 return {...dest,points:[...dest.points,...p.points.filter(a=>!dest.points.some(b=>Math.hypot(a.u-b.u,a.v-b.v)<.0001))],
  acceptedRegions:[...dest.acceptedRegions,...p.acceptedRegions],aliases:distinct([...dest.aliases,...names(p)])}
}
export async function approve(s:Spec,p:Target,orig:Target|undefined,merge?:Target,masks:Rect[]=[]){
 if(!allowedImage(s)||!s.imageBlob||await sha(s.imageBlob)!==s.sha256.toLowerCase()||p.imageVersionHash!==s.sha256||p.specimenId!==s.id||p.courseId!==s.courseId)throw Error('原圖版本不符，請重載')
 if(!p.nameEn.trim()&&!p.nameZh.trim()||!p.points.length||!p.points.every(validPin)||!validMark(p))throw Error('請填寫名稱、點選可辨識位置，確認每個有效區域內至少有一個對應位置')
 if(!p.identificationClues.trim())throw Error('請填寫實際可見的影像依據')
 if(p.atlas?.source==='material'&&!p.sourceRef.trim())throw Error('請註明已核對的教材來源')
 if(p.atlas?.levels.includes('function')&&!p.sourceRef)throw Error('功能題需要教材依據')
 const now=new Date().toISOString()
 const updated:Spec={...s,updatedAt:now,hasEmbeddedAnswerText:s.hasEmbeddedAnswerText||!!masks.length,answerMaskConfirmed:true,verificationStatus:'mask_confirmed_exam_ready',
  annotations:[...s.annotations,...masks.map(b=>({...b,id:crypto.randomUUID(),kind:'answer_mask' as const,color:'#172332'}))]}
 const all=updated.annotations.filter(m=>m.kind==='answer_mask')
 if(updated.hasEmbeddedAnswerText&&!all.length||!all.every(m=>validBox(m as Rect)))throw Error('原圖有標示，需先補齊遮罩')
 updated.spotterSafety={safe:true,sha:s.sha256,masks:maskVersion(updated)}
 const base=merge?mergePoints(p,merge):p
 const final:Target={...base,updatedAt:now,structureId:key(base),verificationStatus:'verified',needsHigherMagOriginal:false,
  atlas:{...base.atlas!,suggestion:undefined,replaces:(merge||orig)?.updatedAt,levels:base.atlas?.levels||['other'],theoryOnly:false,source:base.atlas?.source==='material'?'material':'human',tier:base.atlas?.source==='material'?1:2,imageVersion:s.driveVersion||s.sha256}}
 if(!validMark(final)||final.points.some(t=>maskBlocks(updated,t)))throw Error('遮罩蓋住目標或有效區域不符')
 return db.transaction('rw',[db.labSpecimens,db.labExtendedSpotterPoints,db.labOspeQuestions],async()=>{
  const fresh=await db.labSpecimens.get(s.id)
  if(!fresh||fresh.updatedAt!==s.updatedAt||fresh.sha256!==s.sha256||maskVersion(fresh)!==maskVersion(s))throw Error('原圖或遮罩已更新，請重載')
  const allPts=await db.labExtendedSpotterPoints.where('specimenId').equals(s.id).toArray()
  const old=allPts.find(x=>x.id===p.id)
  if(old?.updatedAt!==orig?.updatedAt||merge&&allPts.find(x=>x.id===merge.id)?.updatedAt!==merge.updatedAt)throw Error('其他裝置或分頁已有修訂')
  const dup=allPts.find(x=>x.verificationStatus==='verified'&&x.imageVersionHash===s.sha256&&x.id!==p.id&&x.id!==merge?.id&&(key(x)===key(final)||names(x).some(n=>names(final).map(norm).includes(norm(n)))))
  if(dup)throw Error('同圖已有此構造，請確認同義詞並選擇合併')
  const reserved=allPts.filter(x=>x.verificationStatus==='verified'&&x.id!==p.id).flatMap(x=>x.points)
  const originals=await db.labOspeQuestions.where('specimenId').equals(s.id).toArray()
  reserved.push(...originals.flatMap(q=>q.subQuestions.flatMap(r=>r.locationSpots||[])))
  if(reserved.some(pt=>masks.some(m=>pt.u>=m.u&&pt.u<=m.u+m.w&&pt.v>=m.v&&pt.v<=m.v+m.h)))throw Error('新增遮罩遮住既有考點')
  if(merge&&old)await db.labExtendedSpotterPoints.update(old.id,{verificationStatus:'revoked',updatedAt:now})
  await db.labExtendedSpotterPoints.put(final);await db.labSpecimens.put(updated)
  return final
 })
}
const listFields=[['levels','辨識層級'],['parents','上層構造'],['children','下層構造'],['confused','易混構造']] as const
const texts=[['system','器官系統'],['scope','考試範圍'],['typical','教材典型特徵'],['sites','常見部位'],['condition','所需倍率或條件'],['lesion','病理變化'],['stain','染色方法'],['tip','快速辨識技巧']] as const
export function ReviewEditor({s,initial,points,scan,onDone,next,allLevels,citations}:{citations:Citation[];s:Spec;initial?:Target;points:Target[];scan?:Analysis;onDone:()=>Promise<void>;next:()=>void;allLevels:Record<string,string>}){
 const [p,set]=useState<Target>(()=>initial?{...initial,atlas:{levels:['other'],...initial.atlas}}:emptyPoint(s))
 const [shape,tool]=useState('point'),[polygon,poly]=useState<XY[]>([]),[masks,mask]=useState<Rect[]>([]),[move,index]=useState(0)
 const [message,tell]=useState(''),[safe,ack]=useState(false),[dest,merge]=useState(''),[raw,original]=useState(false),[busy,wait]=useState(false)
 const meta=p.atlas!,target=points.find(a=>a.id===dest)
 const focus=p.points[move]||p.points[0]
 const orig=points.find(x=>x.id===p.id)
 const changes=(t:Partial<Target>)=>{set(old=>({...old,...t}));ack(false)}
 const info=(m:Partial<Meta>)=>changes({atlas:{...meta,...m}})
 function draw(a:XY,b:XY){
  if(shape==='polygon')return poly([...polygon,b])
  if(shape==='point'||shape==='move'){
   const pt={...b,id:crypto.randomUUID()}
   if(shape==='move'&&focus){changes({points:p.points.map((v,i)=>i===move?pt:v)});return}
   changes({points:[...p.points,pt]});index(p.points.length);return
  }
  const rect=selection(a,b)
  if(!validBox(rect))return tell('請拖曳畫出範圍')
  if(shape==='crop')info({proposed:rect})
  if(shape==='mask'){mask([...masks,rect]);ack(false);original(false)}
  if(shape==='box')changes({acceptedRegions:[...p.acceptedRegions,{id:crypto.randomUUID(),kind:'box',box:rect,confirmedByUser:true}]})
 }
 async function save(status:Entry['status']){
  if(busy)return
  wait(true);tell('')
  try{
   if(status==='confirmed'&&(!safe||polygon.length))throw Error('請完成標記並親自核對影像與遮罩')
   if(status==='term'&&!p.nameEn&&!p.nameZh)throw Error('請給考點命名')
   const scope=partition(s.courseId),row={id:scope+'/' +(meta.originKey||p.id),scope,point:p,status,time:new Date().toISOString()}
   if(status==='confirmed'){
    if(orig)await saveEntry({...row,point:orig,status:'edit'})
    const final=await approve(s,p,orig,target,masks)
    await saveEntry({...row,point:final})
   }else if(status==='reject'&&orig?.verificationStatus==='verified'){
    if(!window.confirm('停用已核對考點？原有作答保留，之後可再複核。'))return
    await saveEntry({...row,point:orig})
    await db.labExtendedSpotterPoints.where('id').equals(orig.id).and(x=>x.updatedAt===orig.updatedAt).modify({verificationStatus:'revoked',updatedAt:new Date().toISOString()})
   }else await saveEntry({...row,point:{...p,verificationStatus:'pending',atlas:{...meta,tier:5,theoryOnly:status==='term'}}})
   await onDone();ack(false);tell(status==='confirmed'?'已核對並保存':'已保存')
   if(status!=='edit')next()
  }catch(e){tell(String(e))}finally{wait(false)}
 }
 useEffect(()=>{
  const handler=(e:KeyboardEvent)=>{
   if((e.target as HTMLElement)?.closest('input,textarea,select,button'))return
   if(e.key==='n')next()
   if(e.key==='s'&&safe)void save('confirmed')
  }
  window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler)
 })
 return <div className="atl-grid">
  <section className="stack-sm">
   <div className="atl-row"><b>{s.sourceMaterialTitle}</b><button onClick={()=>original(!raw)}>{raw?'預覽遮罩':'對照原圖'}</button></div>
   <Lens s={s} targets={[p]} areas shape={shape} raw={raw} masks={masks} onDraw={draw} cursor={polygon}/>
   <div className="atl-row">{Object.entries({point:'新增位置',move:'移動位置',box:'框有效區',polygon:'多邊形',mask:'遮字與舊箭頭',crop:'局部題裁切'}).map(([k,v])=><button key={k} aria-pressed={shape===k} onClick={()=>tool(k)}>{v}</button>)}</div>
   {shape==='polygon'&&<div className="atl-row"><button disabled={polygon.length<3} onClick={()=>{changes({acceptedRegions:[...p.acceptedRegions,{id:crypto.randomUUID(),kind:'polygon',polygon,confirmedByUser:true}]});poly([])}}>封閉區域</button><button onClick={()=>poly(polygon.slice(0,-1))}>退一點</button></div>}
   <div className="atl-row">{p.points.map((t,i)=><button key={t.id} aria-pressed={move===i} onClick={()=>index(i)}>位置 {i+1}</button>)}
   {focus&&<button onClick={()=>{changes({points:p.points.filter(x=>x!==focus)});index(0)}}>移除位置</button>}
   {p.acceptedRegions.map((r,i)=><button key={r.id} onClick={()=>changes({acceptedRegions:p.acceptedRegions.filter(q=>q!==r)})}>移除區域 {i+1}</button>)}
   {!!masks.length&&<button onClick={()=>{mask(masks.slice(0,-1));ack(false)}}>撤回遮罩</button>}
   </div>
   <small>點圖新增或移動位置，拖曳框選。區域須包含已標記的位置。整圖題也請點一下代表位置。原有遮罩請在圖庫調整。</small>
   {focus&&<details open><summary>局部原圖</summary><div style={{maxWidth:320}}><Lens s={s} compact raw clip={patch(s.width||1000,s.height||1000,focus)}/></div></details>}
   <p>{scan?.quality}</p>
   {!!scan?.masks.length&&<div className="atl-row"><button onClick={()=>{mask([...masks,...scan.masks.filter(m=>![...s.annotations.filter(x=>x.kind==='answer_mask') as Rect[],...masks].some(x=>x.u===m.u&&x.v===m.v&&x.w===m.w&&x.h===m.h))]);original(false);ack(false)}}>預覽並採用自動遮罩 {scan.masks.length} 個</button>
   <button disabled={!masks.length} onClick={()=>{mask([]);ack(false)}}>清除本次新增遮罩</button>
   <small>自動框可能誤遮細胞，請先對照原圖。若有漏字或舊箭頭，請另畫遮罩。</small></div>}
  </section>
  <section className="stack-sm">
   <b>{initial?'L'+classify(initial)+' · '+(initial.verificationStatus==='verified'?'先前已核對':'複核中'):'新增考點'}　{markers[markKind(p)]}</b>
   {citations.map(v=><details key={v.id} open><summary>相同圖檔 · {v.file} 第 {v.page} 頁</summary>
    <small>整頁文字僅供對照，無法證明位置或構造。請自己確認影像。</small>
    <p>{v.lines.join(' · ')||'此頁未擷取到文字'}</p>
    <button onClick={()=>changes({sourceRef:v.file,sourcePageNum:v.page})}>填入教材出處</button>
   </details>)}
   {meta.note&&<p>{meta.note}</p>}{meta.suggestion&&<strong>虛線框僅供參考。請在原圖自行標出位置並填寫可見依據。</strong>}
   {(['nameEn','nameZh','topic','identificationClues','differentialPoints','sourceRef'] as const).map((k,i)=><label key={k}>{['英文名稱','中文名稱','考點單元','圖中實際可見依據','鑑別特徵','來源'][i]}<input value={p[k]||''} placeholder={k==='topic'?s.unitName:''} onChange={e=>changes({[k]:e.target.value})}/></label>)}
   <label>別名、縮寫（逗號分隔）<input key={p.id} defaultValue={p.aliases.join(', ')} onChange={e=>changes({aliases:split(e.target.value)})}/></label>
   <label>主要層級<select value={meta.levels[0]||'other'} onChange={e=>info({levels:distinct([e.target.value,...meta.levels.slice(1)])})}>{Object.entries(allLevels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
   <label>標記方式<select value={meta.marker||'auto'} onChange={e=>info({marker:e.target.value as Meta['marker']})}>{Object.entries(markers).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
   <details><summary>教材、層級關係、功能與範圍</summary>
    <label>跨圖共用的構造 ID<input value={p.structureId||''} placeholder={key(p)} onChange={e=>changes({structureId:e.target.value})}/></label>
    {listFields.map(([k,v])=><label key={k}>{k==='levels'?'附加層級或自訂類別':v}<input defaultValue={(k==='levels'?meta.levels.slice(1):meta[k]||[]).join(', ')} onChange={e=>info({[k]:k==='levels'?distinct([meta.levels[0],...split(e.target.value)]):split(e.target.value)})}/></label>)}
    <label>雙視野類型<select value={meta.state||''} onChange={e=>info({state:(e.target.value||undefined) as Meta['state']})}><option value="">未核對</option><option>正常</option><option>病理</option></select></label>
    {texts.map(([k,v])=><label key={k}>{v}<input value={meta[k]||''} onChange={e=>info({[k]:e.target.value})}/></label>)}
    <label>功能答案<input value={p.functionAndExtension||''} onChange={e=>changes({functionAndExtension:e.target.value})}/></label>
    <label>本人核對的頁碼<input type="number" min="1" value={p.sourcePageNum||''} onChange={e=>changes({sourcePageNum:+e.target.value||undefined})}/></label>
    <label>歷屆出題次數<input type="number" min="0" value={meta.history||0} onChange={e=>info({history:Math.max(0,+e.target.value)})}/></label>
    <label>難度<select value={meta.difficulty||''} onChange={e=>info({difficulty:e.target.value})}>{['','基礎','進階','挑戰'].map(x=><option key={x} value={x}>{x||'未指定'}</option>)}</select></label>
    <button onClick={()=>void save('term')}>加入範圍清單（不認定圖中存在）</button>
   </details>
   <label>合併同一構造<select value={dest} onChange={e=>{merge(e.target.value);ack(false)}}><option value="">獨立儲存</option>{points.filter(v=>v.id!==p.id&&v.verificationStatus==='verified'&&v.imageVersionHash===s.sha256).map(v=><option value={v.id} key={v.id}>{names(v)[0]}</option>)}</select></label>
   <label><input type="checkbox" checked={meta.source==='material'} onChange={e=>info({source:e.target.checked?'material':'human'})}/>已逐一比對教材、原答案與位置（L1）</label>
   <label><input type="checkbox" checked={safe} onChange={e=>ack(e.target.checked)}/>本人已核對名稱、影像證據、位置、所有答案區域與遮罩。確認沒有洩題文字或舊箭頭。</label>
   <div className="atl-row"><button className="btn-primary" disabled={!safe||busy} onClick={()=>void save('confirmed')}>確認並儲存 S</button>
    <button disabled={busy} onClick={()=>void save('edit')}>存草稿</button><button disabled={busy} onClick={()=>void save('high')}>需高解析度</button><button disabled={busy} onClick={()=>void save('reject')}>排除</button><button onClick={next}>跳過 N</button></div>
   <output>{message}</output>
  </section>
 </div>
}
