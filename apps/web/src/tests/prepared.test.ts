import 'fake-indexeddb/auto'
import {expect,it,vi} from 'vitest'
import {changes,validEntry,library,readPrepared,readBook} from '../engines/prepared'
import {boundary} from '../engines/windowsCatalog'
import {computeBytesSha256} from '../engines/materialBlobSync'
const entry={id:'one',handle:'a'.repeat(64),version:'1',hash:'b'.repeat(64),mime:'application/pdf',paths:['course/one','alias/one','alias2/one']}
it('does not count aliases as extra books, or a revision as an addition',()=>{
 expect(validEntry(entry)).toBe(true)
 expect(validEntry({...entry,handle:'../private'})).toBe(false)
 expect(changes([], [entry])).toEqual({added:1,updated:0})
 expect(changes([entry],[{...entry,paths:['new']}])).toEqual({added:0,updated:0})
 expect(changes([entry],[{...entry,version:'2'}])).toEqual({added:0,updated:1})
})
it('keeps Windows originals lazy, verifies bytes and isolates a switched account',async()=>{
 const storage=new Map([['medatlas_drive_account_key_local_v1','acct_test'],['medatlas_private_drive_folder_ref_local_only','long_folder_001'],['medatlas_windows_catalog_optin_v2_generation','2']])
 vi.stubGlobal('localStorage',{getItem:(k:string)=>storage.get(k)??null,setItem:(k:string,v:string)=>storage.set(k,v)})
 vi.stubGlobal('window',new EventTarget())
 const b=boundary()!
 storage.set('medatlas_windows_catalog_optin_v2',b.match)
 const time='2026-01-01T00:00:00Z'
 let reads=0,bad=true
 const hash=await computeBytesSha256(new Uint8Array([1,2,3]))
 vi.stubGlobal('fetch',async(url:string)=>{
   const part=new URL(url).searchParams.get('part')
   if(part==='list')return Response.json({scope:b.scope,generation:2,rows:[{...entry,hash}]})
   if(part==='index'){reads++;return Response.json({hash,pages:['synthetic']})}
   if(part==='file')return Response.json({hash,bytes:bad?'AAAAAAAA':'AQID'})
   return Response.json({generation:2,lastSyncAt:time})
 })
 try{
   for(let i=0;i<3;i++)await readPrepared(b,2,()=>true,time)
   expect(reads).toBe(1)
   const m=(await library())!
   expect(m.rows[0].offline).toBe(false)
   expect(m.rows[0].paths).toHaveLength(3)
   await expect(readBook(m,m.rows[0])).rejects.toThrow()
   bad=false
   await readBook(m,m.rows[0])
   expect((await library())!.rows[0].offline).toBe(true)
   storage.set('medatlas_drive_account_key_local_v1','acct_other')
   expect(await library()).toBeUndefined()
   await expect(readBook(m,m.rows[0])).rejects.toThrow()
 }finally{vi.unstubAllGlobals()}
})
