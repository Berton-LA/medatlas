import {it,expect,vi} from 'vitest'
import {exchangeBooks} from '../engines/bookDrive'
import {compose,hash} from '../engines/privateBook'
const device=vi.hoisted(()=>({account:null as string|null}))
vi.mock('../engines/googleAuthManager',()=>({googleAuthManager:{getValidToken:()=> 'stub'}}))
vi.mock('../engines/driveMaterialLibrary',()=>({fetchDriveAccountIdentity:async()=>({accountKey:'acct_1'})}))
vi.mock('../engines/driveAction',()=>({getExpectedMaterialAccountKey:()=>device.account,bindFirstBookAccount:(key:string)=>{device.account=key}}))
it('links an empty device only after integrity and identity checks',async()=>{
 const parts=await compose([{ref:{material:'m',at:'1',title:'test',version:'1'},text:'test'}])
 const raw=JSON.stringify({id:'a',account:'acct_1',title:'x',time:1,parts}),sha=await hash(raw)
 let copy=raw+'!'
 const save=vi.fn(async()=>{})
 vi.stubGlobal('fetch',async(url:string)=>url.endsWith('alt=media')?new Response(copy):Response.json({files:[{name:'medatlas-private-book-v1-'+sha+'.json',id:'a',size:raw.length}]}))
 try{
  await expect(exchangeBooks('local',save)).rejects.toThrow()
  expect(device.account).toBeNull()
  copy=raw
  await exchangeBooks('local',save)
  expect(device.account).toBe('acct_1')
  device.account='acct_other'
  await expect(exchangeBooks('acct_other',save)).rejects.toThrow()
  expect(save).toHaveBeenCalledTimes(1)
 }finally{vi.unstubAllGlobals()}
})
