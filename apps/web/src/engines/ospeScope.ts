import type { OspeAcceptedRegion, OspeLocationSpot, OspeSubQuestion } from '../types/labModels';

export const HISTO_TOPICS = ['消化道','心臟','消化腺','口腔與牙齒','血管','淋巴管','上皮組織','結締組織','軟骨與骨','肌肉組織','神經組織','血液與淋巴','皮膚','呼吸系統','泌尿系統','生殖系統','內分泌器官','特殊感覺器官','細胞'];
export function matchesTopic(selected: readonly string[], topic?: string) {
  return !selected.length || Boolean(topic && selected.includes(topic));
}
export function validPin(p?: Pick<OspeLocationSpot,'u'|'v'>) {
  return !!p && Number.isFinite(p.u) && Number.isFinite(p.v) && p.u>=0 && p.u<=1 && p.v>=0 && p.v<=1;
}
export function validBox(b?: OspeSubQuestion['targetBox']) {
  return !!b && validPin(b) && b.w>0 && b.h>0 && b.u+b.w<=1.00001 && b.v+b.h<=1.00001;
}
export function validRegion(r: OspeAcceptedRegion) {
  if (!r.confirmedByUser) return false;
  if (r.kind==='box') return validBox(r.box);
  const pts=r.polygon
  if(r.kind!=='polygon'||!pts||pts.length<3||!pts.every(validPin))return false
  return Math.abs(pts.reduce((sum,a,i)=>{
    const b=pts[(i+1)%pts.length]
    return sum+a.u*b.v-a.v*b.u
  },0))>1e-10
}
export function allowedSub(s: OspeSubQuestion, selected: string[], reverse: boolean) {
  if (!s.verifiedByUser || !matchesTopic(selected,s.topic)) return false;
  if (reverse) return !!s.acceptedRegions?.some(validRegion) || validBox(s.targetBox);
  return !!s.acceptedAnswers.some(a=>a.trim()) && !!s.locationSpots?.length && s.locationSpots.every(validPin);
}
