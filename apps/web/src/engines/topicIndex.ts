import type { MedAtlasDatabase } from '../db/medatlasDb';
import type { LabImageAnnotation } from '../types/labModels';
import { validPin, validBox } from './ospeScope';

type Page = {sha:string;file:string;source:string;unit:string;n:number};
type Card = {sha:string;topic:string;zh:string;en:string;n:number;x:number;y:number;masks:number[][]};
type Index = {format:string;pages:Page[];cards:Card[];portals:{url:string;label:string}[]};
const str=(x:unknown)=>typeof x==='string' && x.trim().length>0 && x.length<512;

export function parseTopicIndex(text:string) {
  const data: Index=JSON.parse(text.replace(/^\uFEFF/,''));
  if (data?.format!=='MedAtlas-TopicIndex-1' || ![data.pages,data.cards,data.portals].every(Array.isArray)
     || data.pages.length>5000 || data.cards.length>5000 || data.portals.length>100) throw Error('不支援的單元索引格式');
  const seen=new Set<string>();
  for (const p of data.pages) {
    if (!/^[0-9a-f]{64}$/.test(p.sha) || !str(p.file) || seen.has(p.file) || !str(p.source) ||
        !str(p.unit) || !Number.isSafeInteger(p.n) || p.n<1) throw Error('無效或重複的頁面');
    seen.add(p.file);
  }
  for (const c of data.cards) {
    if (!data.pages.some(p=>p.sha===c.sha && p.unit===c.topic && p.n===c.n) ||
        !str(c.zh) || !str(c.en) || !validPin({u:c.x,v:c.y}) || !Array.isArray(c.masks) ||
        c.masks.length>100 || !c.masks.every(([u,v,w,h])=>validBox({u,v,w,h}))) throw Error('針點、來源或遮罩無效');
    for(const a of data.cards.filter(a=>a.sha===c.sha)) {
      if (a.masks.some(([x,y,w,h])=>x<=c.x&&c.x<=x+w&&y<=c.y&&c.y<=y+h)) throw Error('遮罩蓋住針點');
    }
  }
  for (const p of data.portals) {
    const u=new URL(p.url);
    if (!str(p.label)||u.protocol!=='https:'||u.username||u.password||u.search||u.hash) throw Error('玻片連結格式不符');
  }
  return data;
}

export async function importTopicIndex(db:MedAtlasDatabase,d:Index,addLinks:boolean) {
  return db.transaction('rw',[db.labSpecimens,db.labExtendedSpotterPoints,db.labCourseConfigs],async()=>{
    const now=new Date().toISOString();
    let changed=0, added=0, links=0;
    const cfg=await db.labCourseConfigs.get('histology');
    if(!cfg) throw Error('請先開啟組織學實驗');
    for (const p of d.pages) {
      const s=await db.labSpecimens.where('sha256').equals(p.sha).filter(row=>row.courseId==='histology').first();
      if (!s || s.courseId!=='histology' || s.sourceType!=='local_upload' || !s.imageBlob ||
        s.sourceMaterialTitle!==p.file || s.verificationStatus!=='unverified_gallery_only' ||
        s.unitName!=='未分類／待核對' || s.annotations.length || s.sourcePageOrSlideNum!=null || s.isReferenceOnly) continue;
      if (await db.labExtendedSpotterPoints.where('specimenId').equals(s.id).count()) continue;
      const cs=d.cards.filter(c=>c.sha===p.sha && c.n===p.n && c.topic===p.unit);
      const annotations:LabImageAnnotation[]=[];
      for(const c of cs) {
        for(const [u,v,w,h] of c.masks) {
          if(!annotations.some(m=>m.u===u&&m.v===v&&m.w===w&&m.h===h))
            annotations.push({id:'scope_mask_'+s.id+'_'+annotations.length,kind:'answer_mask',u,v,w,h,color:'#233847'});
        }
        const id='scope_'+s.id+'_'+c.x+'_'+c.y;
        await db.labExtendedSpotterPoints.add({
          id,courseId:'histology',specimenId:s.id,imageVersionHash:p.sha,unitName:p.unit,topic:c.topic,
          origin:'ai_suggested',verificationStatus:'pending',nameZh:c.zh,nameEn:c.en,aliases:[],
          identificationClues:'',differentialPoints:'',sourceRef:p.source,sourcePageNum:p.n,
          points:[{id:id+'_pin',u:c.x,v:c.y}],acceptedRegions:[],createdAt:now,updatedAt:now
        });
        added++;
      }
      await db.labSpecimens.update(s.id,{unitName:p.unit,sourcePageOrSlideNum:p.n,
        hasEmbeddedAnswerText:true,answerMaskConfirmed:false,annotations,updatedAt:now});
      changed++;
    }
    if (addLinks) {
      const portals=[...cfg.digitalSlidePortals];
      for (const p of d.portals) {
        if(portals.some(x=>x.url===p.url)) continue;
        portals.push({id:'local_'+encodeURIComponent(p.url),label:p.label,url:p.url,requiresCampusNetwork:true,networkNote:'來源為本機索引，連線與權限待確認'});
        links++;
      }
      if(links) await db.labCourseConfigs.update(cfg.id,{digitalSlidePortals:portals,updatedAt:now});
    }
    return '已分類 '+changed+' 張，保留或未匹配 '+(d.pages.length-changed)+' 頁。新增 '+added+' 個待核對針點、'+links+' 個玻片入口。';
  });
}
