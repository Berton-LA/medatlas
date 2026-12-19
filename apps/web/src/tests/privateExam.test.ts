import 'fake-indexeddb/auto'
import {it,expect} from 'vitest'
import {db} from '../db/medatlasDb'
import {readExamPack,storeExamPack} from '../engines/privateExam'
import {applyEdition} from '../engines/studyEdition'
import {hash} from '../engines/privateBook'
import {chapterBank} from '../engines/chapterBank'
import {recordBookAnswer} from '../engines/bookAnswer'
const row={number:1,stem:'test',options:['a','b'],concept:'topic',figure:false}
const paper={title:'example',sitting:'sample',year:2025,file:'test-file-1234',kind:'original',review:'checked-key',holdout:false,key:'A',rows:[row]}
const parse=(p:object)=>readExamPack(JSON.stringify({format:'school-key-v1',papers:[p]}))
it('rejects a missing key, duplicate number, figure, recall, invalid answer or holdout',async()=>{
 for(const diff of [{key:''},{key:'AA',rows:[row,row]},{rows:[{...row,figure:true}]},{kind:'recall'},{key:'D'},{holdout:true}])await expect(parse({...paper,...diff})).rejects.toThrow()
})
it('imports once and links mistakes to a point, rejecting conflicting keys',async()=>{
 const pack=await parse(paper)
 expect(await storeExamPack(pack)).toBe(1)
 expect(await storeExamPack(pack)).toBe(0)
 await expect(storeExamPack(await parse({...paper,key:'B'}))).rejects.toThrow()
 const [q]=chapterBank(await db.questions.toArray(),await db.examPapers.toArray())
 expect(await db.knowledgePoints.get(q.knowledgePointIds[0])).toBeTruthy()
 await recordBookAnswer(db,q,'test',['B'],3,'confusion','attempt',Date.now())
 expect(await db.srsStates.get(q.knowledgePointIds[0])).toBeTruthy()
})
it('attaches only to matching passages and preserves notes and citations',async()=>{
 const p={id:'p',original:'one',note:'memo',refs:[],verified:true}
 const f=JSON.stringify({format:'study-edition-v1',entries:[{digest:await hash('one'),guide:'intro',body:'body',term:'term',recall:'question'}]})
 expect((await applyEdition([p],f))[0]).toMatchObject({...p,verified:false,lesson:{draft:{body:'body'}}})
 await expect(applyEdition([{...p,original:'other'}],f)).rejects.toThrow()
})

it('keeps archive provenance separate from Drive IDs',async()=>{
 const digest='1'.repeat(64)
 const pack=await parse({...paper,file:'sha256_'+digest})
 expect(pack.questions[0].scoringRule?.sourceRef).toBe('urn:sha256:'+digest+'#q=1')
 await expect(parse({...paper,file:'sha256_incomplete'})).rejects.toThrow()
})
