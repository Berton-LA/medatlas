import {it,expect,vi} from 'vitest'
import {exchangeBooks} from '../engines/bookDrive'
import {compose} from '../engines/privateBook'
vi.mock('../engines/googleAuthManager',()=>({googleAuthManager:{getValidToken:()=> 'stub'}}))
vi.mock('../engines/driveMaterialLibrary',()=>({fetchDriveAccountIdentity:async()=>({accountKey:'one'})}))
vi.mock('../engines/driveAction',()=>({getExpectedMaterialAccountKey:()=> 'one'}))
it('simulates appData create, readback, duplicate and receive without touching progress',async()=>{
 const parts=await compose([{ref:{material:'m',at:'1',title:'test',version:'1'},text:'test'}])
 const book={id:'a',account:'one',title:'test',time:1,parts}
 let raw='',name='',posts=0
 const save=vi.fn(async()=>{})
 vi.stubGlobal('fetch',async(url:string,opts:{body?:FormData})=>{
  if(opts.body){
   posts++
   const meta=JSON.parse(await (opts.body.get('metadata') as Blob).text())
   expect(meta.parents).toEqual(['appDataFolder'])
   name=meta.name
   raw=await (opts.body.get('file') as Blob).text()
   return Response.json({id:'copy'})
  }
  if(url.endsWith('/copy?alt=media'))return new Response(raw)
  return Response.json({files:name?[{id:'copy',name,size:raw.length}]:[]})
 })
 try{
  await exchangeBooks('one',save,book)
  await exchangeBooks('one',save,book)
  expect(posts).toBe(1)
  await exchangeBooks('one',save)
  expect(save).toHaveBeenCalledWith(book)
  raw+='!'
  await expect(exchangeBooks('one',save)).rejects.toThrow()
  expect(save).toHaveBeenCalledTimes(1)
 }finally{vi.unstubAllGlobals()}
})
