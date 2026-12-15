// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import {it,expect,vi,afterEach} from 'vitest'
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import JSZip from 'jszip'
import {PracticeAnswers} from '../components/PracticeAnswers'
import {bridgeCall,imagePolicy,requestGemini,model} from '../components/slideGemini'
import * as auth from '../engines/driveAction'
import {googleAuthManager} from '../engines/googleAuthManager'
import {lookupPracticeDrive} from '../engines/practiceAnswers'
import type {LabSlideSpecimen} from '../types/labModels'
import type {DriveInventoryReport,DriveInventoryItem} from '../engines/driveMaterialLibrary'

const spec={id:'case44',courseId:'histology',driveFileId:'pic',driveShortcutId:'photo-link',
 sourceType:'gdrive_image',sourceFolderPath:'root/考試/甲組練習_題目圖檔',sha256:'sample',imageBlob:new Blob(['x'])} as LabSlideSpecimen
const inv={rootFolderId:'root',items:[],scannedAt:'scan1'} as unknown as DriveInventoryReport
const doc='application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const folder='application/vnd.google-apps.folder'
const link='application/vnd.google-apps.shortcut'
const row={id:'sheet-link',name:'甲組練習_答案.docx',mimeType:link,shortcutDetails:{targetId:'answers',targetMimeType:doc,targetResourceKey:'resource'}}
const photos={id:'photos',mimeType:folder,name:'甲組練習_題目圖檔'}
const pic={id:spec.driveShortcutId,mimeType:link,shortcutDetails:{targetId:spec.driveFileId,targetMimeType:'image/jpeg'}}
function network(bytes:Uint8Array,photo=pic,dir:object=photos){
 vi.spyOn(auth,'getExpectedMaterialAccountKey').mockReturnValue('account-test')
 vi.spyOn(auth,'materialAction').mockResolvedValue('test-session')
 vi.spyOn(googleAuthManager,'getValidToken').mockReturnValue('test-session')
 const trace:string[]=[]
 vi.stubGlobal('fetch',async(input:string,init:RequestInit)=>{
  const u=new URL(input),q=u.searchParams.get('q')
  if(q){
   const parent=q.split("'")[1]
   trace.push(parent)
   if(parent==='root')return Response.json({files:[{id:'exam',name:'考試',mimeType:folder}]})
   if(parent==='exam')return Response.json(u.searchParams.has('pageToken')?{files:[row]}:
    {files:[dir,{id:'other',name:'乙組答案.docx',mimeType:doc}],nextPageToken:'two'})
   if(parent==='photos')return Response.json({files:[photo]})
  }
  if(!u.pathname.endsWith('/answers')||new Headers(init.headers).get('X-Goog-Drive-Resource-Keys')!=='answers/resource')throw Error('unexpected file')
  if(u.searchParams.get('alt')==='media'){trace.push('bytes');return new Response(new Uint8Array(bytes))}
  trace.push('meta')
  return Response.json({id:'answers',name:'inner.docx',version:'version1',mimeType:doc,capabilities:{canDownload:true}})
 })
 return trace
}
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals()})
it('uses the original shortcut, folder, matching Word target and current question after reveal and caches it',async()=>{
 const z=new JSZip()
 z.file('word/document.xml','<w:p>43. Previous</w:p><w:p>44. FixtureTarget</w:p><w:p>45. Following</w:p>')
 const bytes=await z.generateAsync({type:'uint8array'})
 const trace=network(bytes)
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
 const container=document.createElement('div')
 const root=createRoot(container)
 const render=async(manual:boolean,key:number)=>{
  await act(async()=>{root.render(<PracticeAnswers key={key} s={spec} questions={[]} inventory={inv} manual={manual} nums={[44]}/>)})
  await vi.waitFor(async()=>{await act(async()=>{await new Promise(r=>setTimeout(r,10))})
   expect(container.textContent).not.toContain('正在查找解答')})
 }
 try{
  await render(false,1)
  expect(trace).toEqual([])
  await render(true,1)
  expect(container.textContent).toContain('FixtureTarget')
  expect(container.textContent).not.toContain('Following')
  expect(container.textContent).toContain(row.name)
  await render(true,2)
  expect(container.textContent).toContain('FixtureTarget')
  expect(trace).toEqual(['root','exam','exam','photos','meta','bytes'])
 }finally{await act(async()=>root.unmount())}
})
it('does not read a sheet for a redirected image',async()=>{
 const trace=network(new Uint8Array(),{...pic,shortcutDetails:{...pic.shortcutDetails,targetId:'another'}})
 await expect(lookupPracticeDrive(spec,inv)).rejects.toThrow(/原圖/)
 expect(trace).not.toContain('bytes')
})
it('does not follow unapproved folder shortcuts',async()=>{
 const trace=network(new Uint8Array(),pic,{...photos,mimeType:link,shortcutDetails:{targetId:'external',targetMimeType:folder}})
 await expect(lookupPracticeDrive(spec,inv)).rejects.toThrow(/核准/)
 expect(trace).toEqual(['root','exam','exam'])
})
it('blocks unknown, restricted and view-only Drive images',()=>{
 expect(imagePolicy(spec,inv)).toBeTruthy()
 const item={id:'pic',classification:'open_licensed',canDownload:true} as DriveInventoryItem
 expect(imagePolicy(spec,{...inv,items:[item]})).toBe('')
 expect(imagePolicy(spec,{...inv,items:[{...item,classification:'campus_restricted'}]})).toBeTruthy()
 expect(imagePolicy(spec,{...inv,items:[{...item,viewOnlyRestricted:true}]})).toBeTruthy()
})
it('sends only the crop and location to loopback and rejects placeholders',async()=>{
 const sample={model,name:'Structure 1',zh:'',clue:'Fixture morphology',differential:''}
 const call=vi.fn(async()=>Response.json(sample))
 vi.stubGlobal('fetch',call)
 const crop={jpeg:'sample',x:345,y:460},signal=new AbortController().signal
 await expect(requestGemini(crop,'',signal)).rejects.toThrow(/配對碼/)
 expect(call).not.toHaveBeenCalled()
 await expect(requestGemini(crop,'12345678',signal)).rejects.toThrow(/形態/)
 expect(call).toHaveBeenCalledWith('http://127.0.0.1:11437/histology',expect.objectContaining({body:JSON.stringify(crop),credentials:'omit',redirect:'error'}))
 sample.name='Test structure with evidence'
 expect((await requestGemini(crop,'12345678',signal)).name).toBe(sample.name)
})

it('identifies local, network, quota and label failures without leaking raw responses or retrying',async()=>{
 for(const [code,message] of [['counter','圖片未送出'],['network','無法連到 Google'],['quota','額度'],['labels','代號'],['truncated','長度上限'],['format','格式'],['other','HTTP 502']]){
  const call=vi.fn(async()=>Response.json({code,detail:'PRIVATE'},{status:502}))
  vi.stubGlobal('fetch',call)
  const failed=bridgeCall('/slide',{},'12345678',new AbortController().signal)
  await expect(failed).rejects.toThrow(message)
  await expect(failed).rejects.not.toThrow('PRIVATE')
  expect(call).toHaveBeenCalledTimes(1)
 }
})
