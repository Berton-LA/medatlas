import {useMemo,useState} from 'react'
import {profile,agendaFor} from '../engines/practicalProfile'
import {db} from '../db/medatlasDb'
import {owner} from '../engines/occlusion'
import type {Attempt,Item,Spec,Point} from '../engines/atlasTargets'
import type {Mode} from '../engines/smartDeck'
import {canonicalUnit} from '../engines/ospeScope'
import type {LabVisualSrsState} from '../types/labModels'
import {Lens} from './AtlasLens'

export function DailyPractice({course,unit,attempts,due,pool,apply}:{course:string;unit:string;attempts:Attempt[];due:LabVisualSrsState[];pool:Item[];apply:(m:Mode,n:number,s:number,r:number)=>void}){
 const agenda=useMemo(()=>agendaFor(course),[course])
 const data=useMemo(()=>profile(attempts.filter(a=>a.courseId===course&&(!unit||canonicalUnit(a.unitName)===unit))),[course,unit,attempts])
 const ids=new Set(pool.map(x=>x.s.id))
 const debts=due.filter(x=>x.id.startsWith('ospe:')&&ids.has(x.specimenId)&&Date.parse(x.dueAt)<=Date.now())
 const wrong=data.rank.filter(r=>r.wrong)
 const unseen=pool.filter(a=>!attempts.some(x=>x.specimenId===a.s.id)).length
 const recommendation=agenda.days<=3?5:debts.length?0:wrong.length?2:unseen?1:agenda.tasks.length?4:3
 const choices:[string,Mode,number,number,number][]=[
  ['5 分鐘快速複習',debts.length?'due':wrong.length?'weak':'single',5,45,0],
  ['10 分鐘陌生圖','new',10,45,100],
  ['15 分鐘弱點強化','weak',15,45,20],
  ['25 分鐘正式跑台','single',25,45,50],
  ['50 分鐘整合學習','all',50,45,60],
  ['考前限時模擬','single',20,20,35]]
 return <section className="card stack-sm">
 <h3>今日跑台</h3><div>到期能力 {debts.length} · 錯題考點 {wrong.length} · 未見考點 {unseen}</div>
 <small>{agenda.exam?agenda.exam.date+' '+agenda.exam.title+' · 距今 '+agenda.days+' 天':'目前沒有可用的考試日期'}　{agenda.tasks[0]?agenda.tasks[0].action+' · '+agenda.tasks[0].e.title:'可依已核標記及練習紀錄安排'}</small>
 <div className="chooser">{choices.map(([name,m,n,s,r],i)=><button key={name} className={i===recommendation?'btn-primary':''} onClick={()=>apply(m,n,s,r)}>{i===recommendation?'建議 · ':''}{name}</button>)}</div>
 <small>點選套用設定，預留時間看解析。整合學習會跨科，仍限所選單元。題數不足不補入其他單元。沒有已核題目時可先使用 <a href={'?audit=studio&course='+course+(unit?'#topic='+encodeURIComponent(unit):'')}>教材定位練習</a>。</small>
 <details><summary>本科正式表現與混淆矩陣 · {data.n} 筆</summary>
 <p>正確 {data.total} · 平均 {data.seconds} 秒 · 猜測 {data.uncertain} · 高信心錯答 {data.high} · 疑似拼字差異 {data.slips}</p>
 <p>未見圖 {data.newImage} · 熟悉圖 {data.known} · 點擊到最近針尖的平均距離 {data.offset}</p>
 <small>距離採標準化圖寬與圖高的座標差，未參與評分。拼字提示包含待複核，正確率排除待核和單元分類。</small>
 <p>隔日保留 {data.days[0]} · 七日保留 {data.days[1]}。同一構造及能力在指定天數前答對，今日只採第一次作答。</p>
 <h4>優先複習</h4>{data.rank.slice(0,20).map(r=><p key={r.id}>{r.name} · {r.channel} · {r.score} · 高信心錯答 {r.high}</p>)}
 <h4>預期答案 → 實答</h4>{data.matrix.slice(0,30).map(([k,n])=><p key={k}>{k}　{n} 次</p>)}
 </details></section>
}

export function TraceBack({s,p}:{s:Spec;p:Point}){
 const [links,set]=useState<string[]>(),[other,show]=useState<Spec>()
 async function find(){
  const user=owner()
  try{
   const ids=new Set([p.linkedQuestionId,...p.linkedMoexQuestionIds||[]].filter(Boolean))
   const questions=await db.questions.filter(q=>!q.isTestFixture&&(ids.has(q.id)||q.knowledgePointIds?.some(k=>s.knowledgePointIds?.includes(k)))).limit(10).toArray()
   const bookmarks=await db.videoBookmarks.filter(b=>!!b.materialId&&b.materialId===s.sourceMaterialId&&!!b.pageNum&&b.pageNum===s.sourcePageOrSlideNum||questions.some(q=>q.linkedBookmarkId===b.id)).limit(6).toArray()
   const similar=await db.labExtendedSpotterPoints.filter(q=>q.courseId===s.courseId&&!!p.nameEn&&q.nameEn===p.nameEn&&q.specimenId!==s.id&&q.verificationStatus==='verified').first()
   const photo=similar?await db.labSpecimens.get(similar.specimenId):undefined
   if(user!==owner())return
   if(photo?.imageBlob&&photo.sha256===similar?.imageVersionHash)show(photo)
   set([...bookmarks.map(b=>'影音 '+Math.floor(b.timestampSec/60)+' 分 '+Math.floor(b.timestampSec%60)+' 秒 · '+b.note),
    ...questions.map(q=>(q.sourceCategory==='school_past'?'校內原題':q.sourceCategory==='moex_official'?'國考原題':q.sourceCategory==='school_recall'?'回憶題':q.sourceCategory==='note_concept'?'共筆觀念題':'延伸或改寫題')+' · '+q.yearSessionLabel+' #'+q.originalNumber+'　'+q.stem)])
  }catch{set(['本機索引未就緒，請稍後重試'])}
 }
 return <details onToggle={e=>{if(e.currentTarget.open&&!links)void find()}}><summary>原頁、影音書籤與關聯題目</summary>
 <p>{s.sourceMaterialTitle} · {s.sourcePageOrSlideNum||'未提供頁碼'}　{p.differentialPoints||'無已核對的鑑別說明'}</p>
 {links?links.length?links.map((v,i)=><p key={i}>{v}</p>):<p>找不到已連結的題目或書籤。請查原始教材。</p>:'讀取中…'}
 {other&&<><small>同名異圖，供交卷後對照</small><Lens raw s={other}/></>}
 <p>遮住答案，指出原圖上可支持辨識的一項特徵，並說明如何排除相似構造。</p></details>
}
