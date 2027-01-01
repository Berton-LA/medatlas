import {expect,it} from 'vitest'
import {existsSync,readFileSync} from 'node:fs'
import {muscles,bones,nerves,poses,poseFor,stations,texts,textbook} from '../engines/clinicalLab'
import {catalogue,officialSlots} from '../engines/m125'
it('links three M125 learning routes and all teaching cards to chapter anchors',()=>{
 for(const code of ['BMUS','BNEU','ANAT_LAB']){
  expect(catalogue.some(c=>c.id===code)).toBe(true)
  expect(officialSlots.some(c=>c.block===code)).toBe(true)
 }
 expect(nerves).toHaveLength(12)
 for(const a of [...nerves,...muscles]){
  const k=a[a.length-1]
  expect(texts[k]).toBeDefined()
  expect(textbook(k)).toMatch(/^https:\/\/b101108158-max\.github\.io\/step2-review\/textbook\/#b\d+-\d+$/)
 }
 nerves.forEach((_,i)=>expect(poses[poseFor(i)]).toBeTruthy())
})
it('loads the Google GNM mesh and six ordered morph targets',()=>{
 const data=readFileSync('public/anatomy/gnm/head.glb')
 expect(data.toString('ascii',0,4)).toBe('glTF')
 expect(data.readUInt32LE(8)).toBe(data.length)
 const doc=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)))
 const mesh=doc.meshes[0],prim=mesh.primitives[0]
 expect(mesh.extras.targetNames).toEqual(['blink','smile','brow','puff','jaw','tongue'])
 expect(prim.targets.length).toBe(poses.length-1)
 expect(doc.accessors[prim.attributes.POSITION].count).toBe(17821)
 for(const t of prim.targets)expect(doc.accessors[t.POSITION].count).toBe(17821)
 expect(existsSync('public/anatomy/gnm/LICENSE.txt')).toBe(true)
})
it('resolves every shoulder and arm mesh',()=>{
 for(const id of [...bones,...muscles.map(m=>m[0])])expect(existsSync('public/anatomy/models/upper_limb/left_'+id+'.glb')).toBe(true)
})
it('generates balanced stations with unique choices and exactly one key',()=>{
 for(let i=0;i<20;i++){
  const qs=stations()
  expect(qs).toHaveLength(8)
  expect(new Set(qs.map(q=>q.kind+q.index)).size).toBe(8)
  expect(qs.filter(q=>q.kind==='arm')).toHaveLength(4)
  for(const q of qs){
   expect(q.choices).toContain(q.index)
   expect(new Set(q.choices).size).toBe(4)
   expect(q.choices.every(j=>(q.kind==='arm'?muscles:nerves)[j])).toBe(true)
  }
 }
})
