// @vitest-environment jsdom
import {it,expect} from 'vitest'
import JSZip from 'jszip'
import {matchSlides} from '../engines/atlasReference'
import {type Spec} from '../engines/atlasTargets'
import {webcrypto,createHash} from 'node:crypto'
import 'fake-indexeddb/auto'

it('follows namespaced slide links, ignores external images and matches only identical bytes',async()=>{
 const z=new JSZip()
 const n='xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
 z.file('ppt/presentation.xml','<root '+n+'><sldId id="256" r:id="rId2"/></root>')
 z.file('ppt/_rels/presentation.xml.rels','<Relationships><Relationship Id="rId2" Target="slides/slide17.xml"/></Relationships>')
 z.file('ppt/slides/slide17.xml','<root '+n+'><p><t>local</t></p><pic><blip r:embed="a"/></pic><pic><blip r:embed="b"/></pic></root>')
 z.file('ppt/slides/_rels/slide17.xml.rels','<Relationships><Relationship Id="a" Target="../media/a.png"/><Relationship Id="b" Target="../media/b.png" TargetMode="External"/></Relationships>')
 for(const k of ['a','b'])z.file('ppt/media/'+k+'.png',k)
 const slides=new File([await z.generateAsync({type:'arraybuffer'})],'test.pptx')
 const images=['a','b','c'].map(v=>({courseId:'histology',sha256:createHash('sha256').update(v).digest('hex')} as Spec))
 const descriptor=Object.getOwnPropertyDescriptor(crypto,'subtle')
 if(!crypto.subtle)Object.defineProperty(crypto,'subtle',{value:webcrypto.subtle,configurable:true})
 try{
  const matches=await matchSlides(slides,images,()=>{})
  expect(matches).toHaveLength(1)
  expect(matches[0]).toMatchObject({hash:images[0].sha256,page:1,lines:['local']})
 }finally{if(descriptor)Object.defineProperty(crypto,'subtle',descriptor);else Reflect.deleteProperty(crypto,'subtle')}
})
