import {it,expect} from 'vitest'
import {studyDeck,type Card} from '../engines/studio'
import {profile} from '../engines/practicalProfile'
import {smartPool,selectDeck} from '../engines/smartDeck'
import type {Attempt,Item} from '../engines/atlasTargets'
const trial=(i:number)=>({id:String(i),mode:'ospe_exam',structureKey:'t',expectedAnswer:'Alpha',userAnswer:'Alpha',isUnseenImage:false,outcome:'correct',createdAt:'2026-01-0'+i+'T02:00:00Z',durationMs:2000} as Attempt)
it('保留率按臺灣日曆與能力分層，同一天第一答計算一次',()=>{
 const a=profile([trial(1),trial(2),trial(2),trial(8),{...trial(3),assessmentKind:'reverse_locate'}])
 expect(a.days).toEqual(['100% (1/1)','100% (1/1)'])
 expect(a.rank).toHaveLength(2)
 expect(a.n).toBe(4)
})
it('隔離粗分類、待核與高信心錯誤，維持錯字提示',()=>{
 const a=profile([{...trial(1),questionId:'unit_1'},{...trial(2),needsManualReview:true},{...trial(3),userAnswer:'Alphx',confidence:3,outcome:'incorrect'}])
 expect([a.n,a.high,a.slips]).toEqual([1,1,1])
 expect(a.matrix[0]).toEqual(['Alpha → Alphx',1])
 expect(profile([{...trial(1),mode:'guided'}]).n).toBe(0)
})
it('神經損傷須附教材、頁碼、已核答案與同一單元',()=>{
 const a={s:{id:'s',unitName:'Test',courseId:'neuro_anatomy'},rank:1,p:{id:'p',nameEn:'alpha',nameZh:'',aliases:[],verificationStatus:'verified',functionAndExtension:'injury with deficit',points:[{u:.5,v:.5}],sourceRef:'book',sourcePageNum:2,atlas:{source:'material'}}} as unknown as Item
 const ask=(x:Item,unit='Test')=>smartPool([x],'neuro_anatomy',unit,'injury',[])
 expect(ask(a)).toHaveLength(1)
 expect(ask(a,'Other')).toHaveLength(0)
 expect(ask({...a,p:{...a.p,sourcePageNum:undefined}})).toHaveLength(0)
 expect(ask({...a,p:{...a.p,verificationStatus:'pending'}})).toHaveLength(0)
 expect(ask({...a,p:{...a.p,atlas:undefined}})).toHaveLength(0)
 const many=Array.from({length:51},(_,i)=>({...a,s:{...a.s,id:'s'+i},p:{...a.p,id:'p'+i,nameEn:'alpha'+i}}))
 expect(selectDeck(smartPool(many,'neuro_anatomy','','single',[]),'single',37,[])).toHaveLength(37)
})
it('練習配對拒絕近重複、異科、被擋或不成對的題目',()=>{
 const card=(id:string,sha:string,courseId='histology')=>({s:{id,sha256:sha,courseId},p:{id,nameEn:'Test',nameZh:'',aliases:[],points:[{u:.3,v:.4}]}} as unknown as Card)
 const one=card('a','aa'),two=card('b','bb')
 for(const other of [card('b','aa'),card('b','bb','pathology'),{...two,issue:'hold'},{...two,formal:true}])expect(studyDeck([one,other],'transfer',2)).toHaveLength(0)
 expect(studyDeck([one,two],'transfer',2)).toHaveLength(2)
 expect(studyDeck([one,two],'transfer',1)).toHaveLength(0)
})
