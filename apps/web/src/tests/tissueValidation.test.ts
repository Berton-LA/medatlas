import {describe,expect,it} from 'vitest'
import {fields,excludeRefs,type Ref,type Library} from '../engines/tissueMatch'
import {compatibleSource,parsePack,sourceFor} from '../engines/tissuePack'
import {corroborated,multiReference} from '../engines/multiReference'
import {stableStain} from '../engines/stainConsensus'

function frame(centres:number[],soft=false){
 const w=256,data=new Uint8ClampedArray(w*w*4)
 for(let j=0;j<w;j++)for(let i=0;i<w;i++){
  const stain=centres.some(x=>Math.hypot(i-x,j-120)<24)
  const g=soft?110:(i+j)%2?134:80
  data.set(stain?[99,g,202,255]:[222,211,202,255],(j*w+i)*4)
 }
 return {width:w,height:w,data}
}
function reference(i:number,axis:number):Ref{
 const vec=new Float32Array(768)
 vec[axis]=1;vec[axis+384]=1
 const h=i.toString(16)
 return {id:'pack-'+h,hash:h.repeat(64),book:h.repeat(64),perceptual:h.repeat(16),
  file:'sample',page:1,auxiliary:true,extension:true,label:['Small intestine','Liver','Pancreas'][axis],
  views:fields.map(rect=>({rect,vec}))}
}
const bank=[reference(1,0),reference(2,0),reference(3,0),reference(4,1),reference(5,2)]
const query=bank[0].views
describe('local image evidence',()=>{
 it('requires multiple independent photographs and two distinct pages',()=>{
  expect(corroborated(query,bank,'Liver')).toBe(false)
  expect(corroborated(query,bank,'Small intestine')).toBe(true)
  expect(multiReference(query,bank,0)?.label).toBe('Small intestine')
  const clones=bank.map(r=>r.label==='Small intestine'?{...r,perceptual:bank[0].perceptual}:r)
  expect(multiReference(query,clones,0)).toBeUndefined()
  const samePage=bank.map(r=>r.label==='Small intestine'?{...r,book:bank[0].book}:r)
  expect(multiReference(query,samePage,0)).toBeUndefined()
 })
 it('rejects disagreements, unverified sparse fields and under-supported local reviews',()=>{
  expect(multiReference(query,[...bank,reference(6,0)].map(r=>r.id==='pack-6'?{...r,label:'Liver'}:r),0)).toBeUndefined()
  expect(multiReference(query.slice(1),bank,0)).toBeUndefined()
  expect(multiReference(query,bank,2,true)).toBeUndefined()
  expect(multiReference(query,bank.map(r=>({...r,auxiliary:false})),0)).toBeUndefined()
 })
 it('keeps exact citations separate and excludes the original, near copies and their pages',()=>{
  const pages=[...bank,{...reference(6,0),book:bank[0].book}]
  const lib={pages:[],refs:pages,citations:[bank[0]]} as unknown as Library
  expect(compatibleSource('Skin','Thick skin')).toBe(true)
  expect(compatibleSource('Thin skin','Thick skin')).toBe(false)
  expect(sourceFor(lib,bank[0].hash)).toBe(bank[0])
  expect(sourceFor({...lib,citations:[bank[0],bank[0]]},bank[0].hash)).toBeUndefined()
  expect(excludeRefs(lib,bank[0].hash,bank[1].perceptual).map(r=>r.id)).toEqual(bank.slice(2).map(r=>r.id))
  expect(()=>parsePack({refs:[],format:'malformed'})).toThrow()
 })
 it('locates distinct chromatic regions and respects a manual mask',()=>{
  const f=frame([65,185]),mask={u:.2,v:.4,w:.1,h:.1}
  expect(stableStain(f,[],[]).cells).toHaveLength(2)
  const result=stableStain(f,[mask],[mask]).cells
  expect(result).toHaveLength(1)
  expect(result[0].u+result[0].w/2).toBeCloseTo(185/256,2)
 })
 it('withholds faint, clipped, flat and invalid fields',()=>{
  for(const sample of [frame([]),frame([4]),frame([100],true),{...frame([96]),width:0}]){
   expect(stableStain(sample,[],[]).cells).toEqual([])
  }
 })
})
