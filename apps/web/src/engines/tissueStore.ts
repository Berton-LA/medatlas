import Dexie from 'dexie'
import {currentFinding,version,type Library,type Finding} from './tissueMatch'
import type {Spec} from './atlasTargets'

const local=new Dexie('MedAtlasTissueLocal')
local.version(1).stores({models:'id',libraries:'scope',findings:'id,scope'})
export const models=local.table<{id:string;blob:Blob}>('models')
export const libraries=local.table<Library>('libraries')
export const findings=local.table<Finding>('findings')
export async function resultsFor(scope:string,files:Spec[]){
 const lib=await libraries.get(scope)
 if(lib?.version!==version)return []
 const byId=new Map(files.map(f=>[f.id,f]))
 return (await findings.where('scope').equals(scope).toArray()).filter(f=>{
  const spec=byId.get(f.specimen)
  return spec&&currentFinding(f,spec,lib)
 })
}
