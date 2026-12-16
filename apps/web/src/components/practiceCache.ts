import Dexie from 'dexie'
import type {PracticeMask} from '../engines/practiceMasks'
import type {Target} from '../engines/practiceTargets'
import {letter} from '../engines/practiceTargets'
import {isStructure,hasEvidence} from '../engines/slideMarks'

export type Answer={label:string;name:string;zh:string;clue:string;differential:string}
type Entry={key:string;answers:Answer[]}
const local=new Dexie('MedAtlasPrivateSlideAnswers')
local.version(1).stores({results:'key'})
const results=local.table<Entry,string>('results')
export const clearResults=()=>results.clear()

// The lookup digest contains no cleartext paths, Drive IDs, answer keys or notes.
export async function answerKey(sha:string,model:string,targets:Target[],masks:PracticeMask[]){
 const identity=['slide-v1',model,sha,targets.map(t=>[t.u,t.v,t.kind]),masks.map(m=>[m.u,m.v,m.w,m.h])]
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(identity)))
 return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}

// Terminology normalization only. Never infer an English answer from a slide,
// target, filename or question number. NAER, 高中以下生命科學名詞, renal entries.
const renalTerms=new Map([
 ['cortex','皮質'],['medulla','髓質'],['tubule','小管'],['tubules','小管'],
 ['corpuscle','小體'],['corpuscles','小體'],['pelvis','盂'],['pyramid','錐體'],['pyramids','錐體']
])
// Epidermis glossary, https://oaa.nchu.edu.tw/upfile/editor/files/de/Evaluation/1122/17.pdf#page=34
const layerTerms=new Map([
 ['stratum corneum','角質層'],['stratum granulosum','顆粒層'],
 ['stratum spinosum','棘狀層'],['stratum basale','基底層']
])
export function checkedTranslation(name:string,zh:string){
 const term=name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ').replace(/[.。]$/,'')
 const layer=layerTerms.get(term)
 if(layer)return layer
 if(/^(renal )?glomerul(us|i)$/.test(term))return '腎絲球'
 if(term.startsWith('renal ')){
  const suffix=renalTerms.get(term.slice(6))
  if(suffix)return '腎'+suffix
 }
 return zh.trim()
}

export function cleanAnswers(raw:unknown,count:number):Answer[]{
 if(!Array.isArray(raw)||raw.length!==count)throw Error('判讀數量與題目不符，已停止配對。')
 return Array.from({length:count},(_,i)=>{
  const label=letter(i)
  const a=raw.find(v=>v?.label===label)
  if(!a||!['name','zh','clue','differential'].every(k=>typeof a[k]==='string'&&a[k].length<=300))
   throw Error('判讀代號或格式有誤，已停止配對。')
  if(!isStructure(a.name)||!hasEvidence(a.clue))return {label,name:'',zh:'',clue:'',differential:''}
  return {label,name:a.name.trim(),zh:checkedTranslation(a.name,a.zh),clue:a.clue.trim(),differential:a.differential.trim()}
 })
}
export async function readAnswers(key:string,count:number){
 const entry=await results.get(key)
 if(!entry)return
 try{return cleanAnswers(entry.answers,count)}catch{return}
}
export async function saveAnswers(key:string,answers:Answer[]){
 if(!answers.some(a=>a.name))return false
 await results.put({key,answers})
 return true
}
