import {it,expect} from 'vitest'
import {stationPool} from '../components/LabOspeSimulator'
import type {LabOspeQuestion} from '../types/labModels'
import {assignedUnit,matchesTopic} from '../engines/ospeScope'
import {unitImages,chooseRound} from '../engines/unitPractice'
import {overview,clampView,visibleTiles,type Pyramid} from '../engines/deepZoom'
import type {LabSlideSpecimen as Spec,LabExtendedSpotterPoint as Point} from '../types/labModels'

const selected=['軟骨與骨']
function spec(id:string,attrs:Partial<Spec>={}):Spec{
  return {id,courseId:'histology',unitName:'未分類／待核對',sourceMaterialTitle:'實驗_05_軟骨與骨_p017.webp',
    examScopeId:'exam1',sha256:id,imageBlob:new Blob(['pixels']),...attrs} as Spec
}
const images=(s:Spec[],points:Point[]=[])=>unitImages(s,'histology','exam1',selected,[],points)
it('aligns import labels and preserves more specific assigned topics',()=>{
  expect(matchesTopic(selected,' 軟骨與骨組織 (Cartilage & Bone) ')).toBe(true)
  expect(matchesTopic(selected,'Cartilage and Bone')).toBe(true)
  expect(matchesTopic(selected,assignedUnit('未分類／待核對','軟骨及骨'))).toBe(true)
  for(const topic of ['骨骼肌','骨髓','消化道'])expect(matchesTopic(selected,assignedUnit(topic,selected[0]))).toBe(false)
})
it('admits exact filename hints as inferred practice only, without rewriting the specimen',()=>{
  const image=spec('a')
  expect(images([image])).toEqual([{s:image,inferred:true}])
  expect(image.unitName).toBe('未分類／待核對')
  expect(images([spec('b',{unitName:'肌肉組織'}),spec('c',{sourceMaterialTitle:'骨骼肌.jpg'})])).toEqual([])
})
it('respects course and exam filters, skips answer sheets, empty files and duplicates',()=>{
  const s=spec('a',{unitName:'軟骨與骨'})
  expect(images([s,spec('b',{sha256:s.sha256}),spec('c',{imageAssetRole:'answer_sheet'}),spec('d',{imageBlob:new Blob()}),
    spec('e',{courseId:'pathology'}),spec('f',{examScopeId:'exam2'})])).toEqual([{s,inferred:false}])
  expect(unitImages([s],'histology','all',[],[],[])).toEqual([])
})
it('uses point topics only on matching image versions',()=>{
  const s=spec('a',{sourceMaterialTitle:''})
  const point={specimenId:s.id,courseId:s.courseId,topic:selected[0],imageVersionHash:'stale'} as Point
  expect(images([s],[point])).toHaveLength(0)
  expect(images([s],[{...point,imageVersionHash:s.sha256}])).toHaveLength(1)
})
it('limits the round to 10 distinct images without padding a short deck',()=>{
  const list=Array.from({length:12},(_,i)=>spec(String(i)))
  expect(chooseRound(list,10,false)).toEqual(list.slice(0,10))
  expect(new Set(chooseRound(list,10,true)).size).toBe(10)
  expect(chooseRound(list,20,false)).toHaveLength(12)
})
it('recovers a verified original from its parent unit without admitting conflicts or unconfirmed masks',()=>{
  const image=spec('v',{verificationStatus:'answer_verified',unitName:'軟骨與骨組織 (Cartilage & Bone)',annotations:[]})
  const sub={id:'s',promptZh:'?',explanation:'',verifiedByUser:true,locationSpots:[{id:'l',u:.3,v:.2}],acceptedAnswers:['A']}
  const question={courseId:'histology',specimenId:image.id,unitName:'未分類／待核對',imageVersionHash:image.sha256,
    subQuestions:[sub,{...sub,id:'other',topic:'神經組織'},{...sub,id:'draft',verifiedByUser:false}]} as LabOspeQuestion
  const build=(s:Spec)=>stationPool({questions:[question],extendedPoints:[],specMap:new Map([[s.id,s]]),courseConfig:{id:'histology'},
    drillMode:'original_exam',selectedTopics:selected}).eligiblePool
  expect(build(image).map(item=>item.question.subQuestions[0].id)).toEqual(['s'])
  expect(build({...image,hasEmbeddedAnswerText:true,answerMaskConfirmed:false})).toHaveLength(0)
  expect(build({...image,unitName:'未分類／待核對'})).toHaveLength(0)
  expect(build({...image,sha256:'changed'})).toHaveLength(0)
})
const p:Pyramid={width:1024,height:512,tile:256,overlap:1,ext:'jpg',files:new Map()}
it('maps zoom to DZI level and accounts for overlap',()=>{
  expect(visibleTiles(p,overview,256).map(t=>t.key)).toEqual(['8/0_0.jpg'])
  const all=visibleTiles(p,overview,1024)
  expect(all).toHaveLength(8)
  expect(all[0].style.width).toBe(257/1024*100+'%')
  expect(all[7].key).toBe('10/3_1.jpg')
})
it('keeps panning in bounds and requests visible tiles only',()=>{
  const edge=clampView({x:2,y:-1,z:4})
  expect(edge).toEqual({x:.875,y:.125,z:4})
  expect(visibleTiles(p,edge,512).map(t=>t.key)).toEqual(['10/3_0.jpg'])
  expect(clampView({...edge,z:0})).toEqual(overview)
})
