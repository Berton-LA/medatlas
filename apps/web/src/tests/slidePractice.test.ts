import {expect,it} from 'vitest'
import {focusBox,screenFindings,parseFindings} from '../components/labVision'
import {isStructure,findArrows,pinIssue} from '../engines/slideMarks'
import {answerKey,canPractice,groupNumbers,references,usableDraft} from '../engines/slidePractice'
import {keyFor,mergeCandidates,reviewPlan,type Pack} from '../engines/labReview'
import type {LabSlideSpecimen,LabOspeQuestion} from '../types/labModels'

const s={id:'a',courseId:'histology',imageBlob:new Blob(['sample']),sha256:'sha',unitName:'unit',
 sourceFolderPath:'histology / set1',annotations:[],updatedAt:'1'} as unknown as LabSlideSpecimen
const sample={name:'simple squamous epithelium',pin:[.7,.75] as [number,number],clue:'thin layer with flattened nuclei'}
const pack:Pack={key:keyFor(s),screened:true,sha:s.sha256,pins:[sample],labels:[]}
function frame(){
 const data=new Uint8ClampedArray(240*180*4)
 for(let i=0;i<data.length;i+=4)data.set([182+(i%28),91+(i%20),140,255],i)
 return {width:240,height:180,data}
}
it('keeps full-resolution focus windows inside the source, including corners',()=>{
 expect(focusBox(2000,1000,.5,.5)).toEqual({x:790,y:290,side:420})
 expect(focusBox(2000,1000,1,0)).toEqual({x:1580,y:0,side:420})
 expect(focusBox(240,300,0,1)).toEqual({x:0,y:60,side:240})
})
it('rejects question numbers and non-answers without banning specific tissue names',()=>{
 for(const v of ['Structure 1','Structure 2','tissue','44','45','第４５題','Q 44','?','組織','unknown','arrow 2','1.'])expect(isStructure(v),v).toBe(false)
 for(const v of ['Type II pneumocyte','dense regular connective tissue','平滑肌','red blood cell'])expect(isStructure(v)).toBe(true)
})
it('recognises a printed arrow and excludes its shaft, black borders and flat background',()=>{
 for(const c of [0,255]){
  const f=frame()
  for(let y=0;y<180;y++)for(let x=0;x<240;x++){
   if(x<22||(y>=30&&y<70&&Math.abs(x-100)<12)||(y>=70&&y<100&&Math.abs(x-100)<(100-y)*.8)){
    const p=(y*240+x)*4;f.data.fill(x<22?0:c,p,p+3)
   }
  }
  const arrows=findArrows(f,false)
  expect(arrows).toHaveLength(1)
  expect(Math.abs(arrows[0].u*240-100)).toBeLessThan(3)
  expect(Math.abs(arrows[0].v*180-103)).toBeLessThan(4)
  expect(pinIssue(f,100/240,55/180,arrows)).toBeTruthy()
  expect(pinIssue(f,.055,.4)).toBeTruthy()
  expect(pinIssue(f,.8,.8)).toBe('')
 }
})
it('counts an empty batch as no useful points and rejects text boxes and repeated points',()=>{
 const raw=(names:string[])=>parseFindings(JSON.stringify({labels:[],points:names.map((name,i)=>({name,x:250+i*200,y:300,clue:'位置未核對'}))}))
 for(const names of [['44','45'],['Structure 1','Structure 2'],['tissue'],['blood vessel','blood vessel']]){
  const out=screenFindings(raw(names),frame())
  expect(out.pins).toHaveLength(0)
  expect(out.rejected).toBe(names.length)
 }
 const data=parseFindings(JSON.stringify({labels:[{name:'test',x:250,y:250,w:100,h:100}],points:[
  {x:300,y:300,name:'epithelium',clue:sample.clue},
  ...[700,701].map(x=>({name:sample.name,x,y:750,clue:sample.clue}))]}))
 const out=screenFindings(data,frame())
 expect(out.rejected).toBe(2)
 expect(out.pins).toHaveLength(1)
})
it('keeps free images, but excludes answer keys and blocks outdated or unscreened AI drafts',()=>{
 expect(canPractice({...s,sha256:'',isReferenceOnly:true})).toBe(true)
 expect(canPractice({...s,imageAssetRole:'answer_sheet'})).toBe(false)
 expect(canPractice({...s,imageAssetRole:'frequency_table'})).toBe(false)
 expect(canPractice({...s,imageBlob:undefined})).toBe(false)
 expect(usableDraft(s,pack)).toHaveLength(1)
 for(const p of [{...pack,screened:undefined},{...pack,sha:'other'},{...pack,key:'x'}])expect(usableDraft(s,p)).toHaveLength(0)
 expect(usableDraft({...s,isReferenceOnly:true},pack)).toHaveLength(0)
 const bad={...sample,name:'Structure 1'}
 expect(mergeCandidates(s,[],undefined,{...pack,pins:[bad]}).pins).toHaveLength(0)
 expect(()=>reviewPlan({snapshot:s,topic:'unit',picked:[],points:[],added:[bad],masks:[],noText:true,inspected:true},s,[],[],'2')).toThrow()
})
it('ties imported answers to exact folder, blocks conflicts, allows shared pointers',()=>{
 const rows=[55,56,57].map(n=>({questionNumber:n,rawAnswerText:'answer '+n}))
 const k=answerKey('histology/set1','test.docx','v1',rows,['57. One','57. Two'])
 expect(groupNumbers('55、56,55')).toEqual([55,56])
 expect(groupNumbers('55?')).toEqual([])
 expect(references(s,55,[],k)[0].answer).toBe('answer 55')
 expect(references(s,57,[],k)).toHaveLength(0)
 expect(references({...s,sourceFolderPath:'histology/set10'},55,[],k)).toHaveLength(0)
 const q={specimenId:'a',courseId:'histology',subQuestions:[{sourceQuestionNumber:55,acceptedAnswers:['A'],verifiedByUser:true}]} as LabOspeQuestion
 expect(references(s,55,[q],k)).toHaveLength(2)
 expect(references(s,56,[q])).toHaveLength(0)
 expect(references({...s,id:'b'},55,[q])).toHaveLength(0)
})
