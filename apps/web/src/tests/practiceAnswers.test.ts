import 'fake-indexeddb/auto'
import {it,expect,vi} from 'vitest'
import * as session from '../engines/driveAction'
import * as drive from '../engines/driveMaterialLibrary'
import JSZip from 'jszip'
import type {DriveInventoryItem as Item,DriveInventoryReport as Inventory} from '../engines/driveMaterialLibrary'
import type {LabSlideSpecimen as Spec} from '../types/labModels'
import {bindDriveKey,cachedKey,discoverSheets,parsePracticeFile,saveKey,scopeFor,sheetApplies,readPracticeDrive} from '../engines/practiceAnswers'
import {answerKey,references} from '../engines/slidePractice'

const spec={id:'s',courseId:'histology',sha256:'123',sourceFolderPath:'課程 / 第一套練習_題目圖檔'} as Spec
const doc={id:'d1',name:'第一套練習_答案.docx',folderPath:'課程',canDownload:true,version:'v1'} as Item
const inventory=(...items:Item[])=>({items,rootFolderId:'r1'} as Inventory)
const inv=inventory(doc)
const key=answerKey(spec.sourceFolderPath!,doc.name,'v1',[{questionNumber:44,rawAnswerText:'synthetic 44'}],[])
it('selects the one matching parent answer sheet and refuses ambiguous or unrelated files',()=>{
 const other={...doc,id:'d2',name:'第二套練習_答案.docx'}
 expect(discoverSheets(spec,inventory(other,doc)).automatic).toBe(doc)
 expect(discoverSheets(spec,inventory(other)).automatic).toBeUndefined()
 expect(discoverSheets(spec,inventory(doc,{...doc,id:'double'})).automatic).toBeUndefined()
 expect(discoverSheets(spec,inventory({...doc,folderPath:'unrelated'})).choices).toHaveLength(0)
 expect(discoverSheets(spec,inventory({...doc,folderPath:'unrelated',duplicatePaths:['課程']})).automatic?.id).toBe(doc.id)
 expect(discoverSheets(spec,inventory({...doc,name:'答案.pdf'})).choices).toHaveLength(0)
})
it('keeps a Word key through a new lookup but never crosses folder, account, root or document revisions',async()=>{
 const bound=bindDriveKey(key,doc,inv)
 await saveKey(bound)
 const loaded=await cachedKey(spec,inv)
 expect(references(spec,44,[],loaded)[0].answer).toBe('synthetic 44')
 expect(references(spec,45,[],loaded)).toHaveLength(0)
 expect(scopeFor(spec,inv,'a')).not.toBe(scopeFor(spec,inv,'b'))
 expect(await cachedKey({...spec,sourceFolderPath:'other'},inv)).toBeUndefined()
 expect(await cachedKey(spec,{...inv,rootFolderId:'other'})).toBeUndefined()
 expect(sheetApplies(loaded,spec,inventory({...doc,version:'v2'}))).toBe(false)
 expect(sheetApplies(loaded,spec,inventory({...doc,canDownload:false}))).toBe(false)
 expect(sheetApplies(loaded,spec,inventory())).toBe(false)
})
it('pairs by actual Word numbering and supports shared positions independently of image count',async()=>{
 const z=new JSZip()
 z.file('word/document.xml','<w:document>'+Array.from({length:56},(_,i)=>'<w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Fixture '+(i+1)+'</w:t></w:r></w:p>').join('')+'</w:document>')
 z.file('word/numbering.xml','<w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="2"/></w:num>')
 const bytes=await z.generateAsync({type:'uint8array'})
 const parsed=await parsePracticeFile(spec,inv,bytes,doc.name,'local')
 expect(parsed.answers.size).toBe(56)
 for(const n of [43,44,45,55,56])expect(references(spec,n,[],parsed)[0].answer).toBe('Fixture '+n)
 const one={...spec,sourceFolderPath:undefined}
 const single=await parsePracticeFile(one,inv,bytes,'fixture.docx','1')
 expect(sheetApplies(single,one,inv)).toBe(true)
 expect(sheetApplies(single,{...one,id:'another'},inv)).toBe(false)
})
it('rejects duplicate numbers, retains other answers and does not fetch without permission',async()=>{
 const z=new JSZip()
 z.file('word/document.xml','<w:p>44. One</w:p><w:p>44. Two</w:p><w:p>45. Three</w:p>')
 const key=await parsePracticeFile(spec,inv,await z.generateAsync({type:'uint8array'}),'fixture.docx','1')
 expect(key.duplicates).toEqual([44])
 expect(key.answers.has(44)).toBe(false)
 expect(key.answers.get(45)).toBe('Three')
 const fetch=vi.fn()
 vi.stubGlobal('fetch',fetch)
 try{
  await expect(readPracticeDrive(spec,inv,doc)).rejects.toThrow()
  expect(fetch).not.toHaveBeenCalled()
 }finally{vi.unstubAllGlobals()}
})

it('reads only the selected parent Word solution through the authorized reader and rejects an account change',async()=>{
 const z=new JSZip()
 z.file('word/document.xml','<w:p>43. Left</w:p><w:p>44. Correct fixture</w:p><w:p>45. Right</w:p>')
 const bytes=await z.generateAsync({type:'uint8array'})
 const identity=vi.spyOn(session,'getExpectedMaterialAccountKey').mockReturnValue('sample-account')
 vi.spyOn(session,'materialAction').mockResolvedValue('mock-token')
 const read=vi.spyOn(drive,'fetchAuthorizedDriveMaterialContent').mockResolvedValue({
  fileName:doc.name,fileId:doc.id,mode:'docx_bytes',bytes,canDownload:true,version:'v1',mimeType:doc.mimeType,notice:''
 })
 try{
  const answer=await readPracticeDrive(spec,inv,discoverSheets(spec,inv).automatic!)
  expect(read).toHaveBeenCalledWith({item:doc,answerDocxOnly:true,accessToken:'mock-token'})
  expect(references(spec,44,[],answer)[0].answer).toBe('Correct fixture')
  identity.mockReturnValueOnce('one').mockReturnValueOnce('two')
  await expect(readPracticeDrive(spec,inv,doc)).rejects.toThrow(/帳號/)
  expect(read).toHaveBeenCalledTimes(1)
 }finally{vi.restoreAllMocks()}
})
