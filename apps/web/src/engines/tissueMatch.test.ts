// @vitest-environment jsdom
import {spots} from './lectureSpots'
import {expect,it} from 'vitest'
import {rank,supplement,similarHash,titleLabels,candidate,fields,excludeRefs,type Library,type Ref} from './tissueMatch'
import {validCandidate,type Spec} from './atlasTargets'
it('maps flips and cropped slide geometry, refusing rotated groups',()=>{
 const xml='<spTree><grpSp><grpSpPr><xfrm><off x="40" y="40"/><ext cx="400" cy="400"/><chOff x="0" y="0"/><chExt cx="100" cy="100"/></xfrm></grpSpPr><pic><srcRect l="10000"/><spPr><xfrm><off x="0" y="0"/><ext cx="100" cy="100"/></xfrm></spPr></pic><sp><spPr><xfrm><off x="70" y="15"/><ext cx="16" cy="7"/></xfrm></spPr><t>Visible label</t></sp><sp><spPr><xfrm flipH="1"><off x="30" y="20"/><ext cx="40" cy="40"/></xfrm><prstGeom prst="line"/><tailEnd type="triangle"/></spPr></sp></grpSp></spTree>'
 const find=(s:string)=>[...spots(new DOMParser().parseFromString(s,'application/xml')).values()].flat()
 const arrow=find(xml).find(x=>x.kind==='arrow')
 expect(arrow?.rect.u).toBeCloseTo(.345)
 expect(arrow?.rect.v).toBeCloseTo(.575)
 expect(find(xml.replace('<xfrm>','<xfrm rot="120000">'))).toEqual([])
})
const view=(x:number)=>({rect:fields[0],vec:Float32Array.from({length:768},(_,i)=>i%384===0?x:0)})
const refs=[.86,.8,.78].map((x,i)=>({label:'class'+i,views:[view(x)],page:i+1,hash:String(i),perceptual:'ffffffffffffffff'})) as Ref[]
const lib={refs,pages:[{page:1,images:[{hash:'x'}]}]} as Library
it('abstains on conflicts and excludes duplicates and entire source page',()=>{
 expect(similarHash('000000000000000f','0000000000000000')).toBe(true)
 expect(excludeRefs(lib,'x','0000000000000000')).toHaveLength(2)
 expect(titleLabels([{page:1,lines:['011 Hyaline cartilage','011 Elastic cartilage']},{page:2,lines:['Slide 11']}])[1]).toBe('')
})
it('requires alternatives and a margin',()=>{
 const views=fields.map(()=>view(1))
 expect(rank(views,refs.slice(0,2))).toBeUndefined()
 expect(rank(views,refs)?.reason).toBe('')
 expect(rank(views,[...refs,{...refs[0],label:'other'}])?.reason).toBeTruthy()
})
it('only accepts a new class if it wins against both libraries at the stricter gate',()=>{
 const extended={...refs[0],id:'additional',extension:true,label:'extra',views:[view(.95)]}
 const test=(x:number)=>supplement(fields.map(()=>view(1)),[...refs,{...extended,views:[view(x)]}])
 expect(test(.95)?.label).toBe('extra')
 expect(test(.9)).toBeUndefined()
 expect(test(.81)).toBeUndefined()
})
it('a reference is neither a pin nor a scoreable candidate',()=>{
 const s={id:'x',sha256:'h'} as Spec
 const p=candidate(s,lib,'test',1,fields[0],'view','note')
 expect(p.points).toEqual([]);expect(p.atlas?.tier).toBe(5);expect(validCandidate(s,p)).toBe(false)
})
