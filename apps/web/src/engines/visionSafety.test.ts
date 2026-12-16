import {expect,it} from 'vitest'
import {questionCaption,rejectHistology,unsupportedCell} from './histologyEvidence'
import {microFocus} from './microFocus'
import {mergePack,parsePack} from './tissuePack'
import {weights,excludeRefs,type Library,fields,rank,candidate,type Ref} from './tissueMatch'
import {validCandidate,type Spec} from './atlasTargets'
import {event,replay} from './coach'
import {mergeSyncEventLogs} from './syncEngine'

it('keeps question stems out of OCR answers in either language',()=>{
 for(const s of ['52.細胞名稱','５２．細胞名稱','52. Cell name','第 52 題 細胞名稱','Name the cell','52','細胞名称'])expect(questionCaption(s)).toBe(true)
 expect(questionCaption('Bowman’s capsule')).toBe(false)
 expect(rejectHistology('Acinar cell','Cells around the glandular lumen','52.細胞名稱')).toBe(true)
})
it('does not certify ambiguous cell subtypes or a generic nuclear clue',()=>{
 const clue='a single cell with a prominent nucleus and cytoplasmic granules, surrounded by a thin cytoplasmic layer'
 expect(unsupportedCell('neuroblast',clue)).toBe(true)
 expect(unsupportedCell('Secretory cell',clue)).toBe(true)
 expect(unsupportedCell('足細胞','a distinct nucleus')).toBe(true)
 expect(unsupportedCell('Chondrocyte','Lies within a lacuna in the surrounding matrix')).toBe(false)
})
it('never places a focus on a mask, uniform field or contextually unsupported tissue',()=>{
 const width=500,height=500,data=new Uint8ClampedArray(width*height*4)
 for(let i=0;i<width*height;i++)data.set([112,66,38,255],i*4)
 const f={width,height,data}
 expect(microFocus(f,'Ground bone',[])).toHaveLength(0)
 for(let y=210;y<290;y++)for(let x=210;x<290;x++)if(Math.hypot(250-x,250-y)<32)data.set([132,164,190,255],4*(y*width+x))
 const [hit]=microFocus(f,'Ground bone',[])
 expect(hit.rect.u+hit.rect.w/2).toBeCloseTo(.5,4)
 expect(microFocus(f,'Ground bone',[{u:.49,v:.49,w:.05,h:.05}])).toHaveLength(0)
 expect(microFocus(f,'Hyaline cartilage',[])).toHaveLength(0)
 expect(microFocus(f,'Renal cortex',[])).toHaveLength(0)
})
const v=new Float32Array(768*22)
for(let i=0;i<v.length;i+=384)v[i]=1
const item={file:'lecture.pdf',page:6,label:'Hyaline cartilage',hash:'a'.repeat(64),book:'b'.repeat(64),perceptual:'0'.repeat(16),values:Buffer.from(v.buffer).toString('base64')}
const pack={format:'MedAtlas-DINOv2-1',weights,refs:[item]}
it('rejects corrupt, non-unit, duplicate or foreign reference data',()=>{
 for(const p of [{...pack,weights:'x'},{...pack,refs:[item,item]},{...pack,refs:[{...item,values:'A'.repeat(item.values.length)}]},{...pack,refs:[{...item,label:'52.細胞名稱'}]}])expect(()=>parsePack(p)).toThrow()
 expect(parsePack(pack)[0].views).toHaveLength(22)
})
it('does not reuse a held-out page or suppress unrelated lecture pages with the same number',()=>{
 const refs=parsePack({...pack,refs:[item,{...item,hash:'c'.repeat(64),book:'d'.repeat(64),perceptual:'f'.repeat(16)}]})
 const lib=mergePack('x',undefined,refs,'digest')
 expect(excludeRefs(lib,item.hash,item.perceptual).map(r=>r.hash)).toEqual(['c'.repeat(64)])
 expect(()=>mergePack('y',lib,refs,'digest')).toThrow()
 const old={...lib,refs:[{...refs[0],id:'original',label:''}]} as Library
 expect(mergePack('x',old,refs,'digest').refs.some(r=>r.hash===item.hash&&r.label)).toBe(false)
})
it('requires a full three-site comparison and rejects a single lucky peak',()=>{
 const feature=(n:number)=>({rect:fields[0],vec:Float32Array.from({length:768},(_,i)=>i%384===0?n:0)})
 const refs=[1,.8,.6].map((n,i)=>({id:String(i),page:i,views:[feature(n)],label:'class '+i})) as Ref[]
 const weak=[.99,.9,.9,.59,.5,.5,.59,.5,.5].map(feature)
 expect(rank(weak,refs)?.reason).toBe('')
 expect(rank(weak.slice(1),refs,true)).toBeUndefined()
 expect(rank(weak,refs,true)?.reason).toBe('相似度不足')
 expect(rank(weak.map(()=>feature(.9)),refs,true)?.reason).toBe('')
})
it('never promotes an autonomous marker into a verified coordinate',()=>{
 const s={id:'slide',courseId:'histology',sha256:'a'} as Spec
 const lib=mergePack('x',undefined,parsePack(pack),'hash')
 const t=candidate(s,lib,'Cartilage lacuna',6,{u:.5,v:.4,w:.02,h:.02},'focus','draft',lib.refs[0])
 expect(t.points).toEqual([])
 expect(t.acceptedRegions).toEqual([])
 expect(t.atlas?.tier).toBe(5)
 expect(t.sourceRef).toBe('lecture.pdf')
 expect(validCandidate(s,t)).toBe(false)
})
it('converges across two offline link edits, a retry and a later unlink',()=>{
 const ids=['Q']
 const slide={title:'x',course:'histology',id:'slide',hash:'a'}
 const left=event('desktop',{ids,note:{slide}}),right=event('tablet',{ids,note:{video:'video'}})
 const a=mergeSyncEventLogs([left],[right]).mergedEvents
 const b=mergeSyncEventLogs([right],[left]).mergedEvents
 const get=(rows:typeof a)=>replay(rows).notes.get('Q')
 expect(get(a)).toEqual(get(b))
 expect(get(a)).toMatchObject({slide,video:'video'})
 const cleared={...event('tablet',{ids,note:{slide:null}}),createdAt:new Date(Date.now()+500).toISOString()}
 const after=mergeSyncEventLogs([...b,cleared],a).mergedEvents
 expect(after).toHaveLength(3)
 expect(get(after)).toMatchObject({slide:null,video:'video'})
})
