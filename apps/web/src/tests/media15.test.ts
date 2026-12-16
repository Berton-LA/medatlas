import {expect,it} from 'vitest'
import {emptyLecture,parseText,exportText,normalize,portable,mergeLecture,sourceLink,clean} from '../engines/media15'
import {valid,origin,signals,verified,drills,matches,styles} from '../engines/lectureStudy'
import {formatTimestamp} from '../engines/videoBookmarkEngine'
function sample(...texts:string[]){
 const v=emptyLecture('Example','sample')
 v.lecture.version='v1'
 v.lecture.chapters=[{startSec:.125,page:1,title:'Intro',basis:'project'}]
 v.durationSec=texts.length*20
 v.segments=texts.map((s,i)=>({id:'s'+i,startSec:i*20+.125,endSec:i*20+3,textOriginal:s,source:'manual_vtt_srt',needsReview:true}))
 return normalize(v)
}
const labels=(...texts:string[])=>signals(sample(...texts)).map(x=>x.category)
it('distinguishes history, scope, exclusion and correction',()=>{
 expect(labels('以前會考，今年不考')).toEqual(['historical_exam','explicit_exclusion'])
 expect(labels('不考結構式，但會考功能')).toEqual(['explicit_exclusion','explicit_exam'])
 expect(labels('本次功能會考','更正，功能不考')).toEqual(['review','explicit_exclusion'])
 expect(labels('功能會考','功能不考')).toEqual(['review','review'])
 expect(labels('一定要記這個範圍')).toEqual(['teacher_emphasis'])
 expect(labels('請比較甲和乙的差異','請比較甲和乙的差異')).toEqual(['repeated_concept'])
 expect(labels('學長說','功能會考')).toEqual(['review'])
})
it.each(['這個會考嗎？','有人說今年功能會考','聽說會考比較','是不是會考細節','明年會考例外','並非會考功能','未必會考比較','不一定會考機轉','難道不考機轉？','他說「這次會考」'])('no promise from %s',text=>{
 expect(labels(text)).not.toContain('explicit_exam')
})
it('checks typed evidence against version, page and seconds and treats inferred items separately',()=>{
 const v=sample('對比兩項容易混淆','請看這張圖')
 const ref=origin(v,v.segments[0])
 expect(valid(v,ref)).toBe(true)
 for(const patch of [{startSec:12},{endSec:55},{page:2},{version:'v2'},{transcriptSnippet:'新內容'}])
  expect(valid(v,{...ref,...patch})).toBe(false)
 const row={quote:'對比兩項',concept:'對比',index:0,section:'考試提示',note:'容易混淆'}
 const ok=verified(v,v.segments,{rows:[row]})
 expect(ok.map(x=>x.category)).toEqual(['inferred_exam'])
 for(const patch of [{index:4},{index:1,quote:'這張圖'},{quote:'杜撰'},{section:'錯誤'},{note:'第12頁'},{extra:true}])
  expect(verified(v,v.segments,{rows:[{...row,...patch}]})).toHaveLength(0)
 expect(verified(v,v.segments,{rows:[{...row,note:'無來源補述'}]})[0].note).toContain('未採用')
 expect(labels('今天開始上課')).toEqual([])
})
it('generates nine supported review types only, without scoring',()=>{
 const v=sample('一定要記兩個不同的分類','因為變化導致差異','請比較甲和乙的差異','混淆概念要區別','臨床病例請看時間','參考資料另外閱讀')
 const cards=drills(v,signals(v))
 expect(cards.map(x=>x.style)).toEqual([...styles])
 expect(cards.every(x=>!x.approved&&valid(v,x)&&x.choices.length===x.why.length)).toBe(true)
 const conflict=sample('今年會考功能','更正，今年不考功能')
 expect(drills(conflict,signals(conflict))).toEqual([])
})
it('preserves millisecond cues beyond an hour, search and edits',()=>{
 const v=sample('abc')
 v.segments=parseText('1\n01:20:03,250 --> 01:20:04,375\nexample text\n')
 expect(v.segments[0].startSec).toBe(4803.25)
 expect(formatTimestamp(4803.25)).toContain('1:20:03')
 for(const f of ['vtt','srt'])expect(parseText(exportText(v,f,true))[0].endSec).toBe(4804.375)
 expect(matches('腎小球','Glomerulus')).toBe(true)
 expect(()=>parseText('<html>login')).toThrow()
})
it('keeps manual edits on incoming conflicts and blocks unknown versions',()=>{
 const v=sample('original')
 const local=structuredClone(v)
 local.segments[0].textEdited='manual'
 v.segments[0].textEdited='new'
 const m=mergeLecture(local,v)
 expect(m.segments[0].textEdited).toBe('manual')
 expect(m.segments[0].needsReview).toBe(true)
 v.lecture.version='changed'
 expect(mergeLecture(local,v).lecture.changed).toBe(true)
})
it('serializes the appData subset for a second client without file, path, credentials or duplicate transcript',()=>{
 const v=sample('caption')
 const file={...v,videoRef:'private',extra:'Bearer secret',blob:new Uint8Array([9,8]),lecture:{...v.lecture,path:'C:\\local',chunks:'data:audio'}}
 const ev={entityType:'subtitle',entityId:v.id,payload:file}
 const raw=JSON.stringify(portable({events:[ev],snapshot:{data:{videoAssets:[file],videoBookmarks:[],syncEvents:[ev]}}} as never))
 expect(raw).not.toMatch(/private|secret|local\\|blob|chunks|Bearer|C:\\|data:audio/)
 expect(raw.match(/"caption"/g)).toHaveLength(1)
 const imported=mergeLecture(undefined,JSON.parse(raw).snapshot.data.videoAssets[0])
 expect(imported.segments[0].startSec).toBe(.125)
 expect(imported.segments[0].textOriginal).toBe('caption')
 for(const s of ['C:\\users\\profile','file:///test','Bearer secret','blob:x','data:video','signature=abc'])expect(()=>clean(s)).toThrow()
})
it('checks exact authorized origin',()=>{
 const base='https://eclass.ndmutsgh.edu.tw'
 expect(sourceLink(base+'/course/123?session=hidden#foo')).toBe(base+'/course/123')
 for(const x of [base+'.invalid/lecture',base+'/token/x',base+'/login',base+'/download/a','http://127.0.0.1:8765/a'])expect(sourceLink(x)).toBe('')
})
