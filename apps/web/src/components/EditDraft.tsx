import {useState} from 'react'
import type {Spec,Target} from '../engines/atlasTargets'
import {reviseDraft} from '../engines/draftActions'
export function EditDraft({s,p,scope,done}:{s:Spec;p:Target;scope:string;done:()=>void}){
 const [name,change]=useState(''),[msg,say]=useState('')
 async function run(kind:Parameters<typeof reviseDraft>[3]){
  try{await reviseDraft(scope,s,p,kind,name.trim());done()}
  catch(e){say(e instanceof Error?e.message:'無法儲存')}
 }
 return <details><summary>更正、拆分或退回草稿</summary>
 <p>儲存後重新盤點，未儲存的本圖調整會關閉。更正與復原後仍待核對。</p>
 {p.verificationStatus==='revoked'?<button onClick={()=>void run('restore')}>復原為待核</button>:<>
 <input aria-label="修正名稱" placeholder="輸入核對後的名稱" value={name} onChange={e=>change(e.target.value)}/>
 <button disabled={!name.trim()} onClick={()=>void run('correct')}>另存修正，仍待核</button>
 {p.points.length>1&&<button onClick={()=>void run('split')}>拆成單針草稿</button>}
 <button onClick={()=>void run('reject')}>退回候選</button></>}
 <p>{msg}</p></details>
}
