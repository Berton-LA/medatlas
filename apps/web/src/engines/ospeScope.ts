import type { OspeAcceptedRegion, OspeLocationSpot, OspeSubQuestion } from '../types/labModels';

export const HISTO_TOPICS = ['消化道','心臟','消化腺','口腔與牙齒','血管','淋巴管','上皮組織','結締組織','軟骨與骨','肌肉組織','神經組織','血液與淋巴','皮膚','呼吸系統','泌尿系統','生殖系統','內分泌器官','特殊感覺器官','細胞'];
export function matchesTopic(selected: readonly string[], topic?: string) {
  return !selected.length || Boolean(topic && selected.some(t=>canonicalUnit(t)===canonicalUnit(topic)));
}

// The gallery's import suggestions include English translations. Preserve
// unrelated custom units and avoid substring matches such as 骨骼肌 or 骨髓.
export function canonicalUnit(value='') {
  const label=value.normalize('NFKC').trim()
  const short=label.replace(/\s*\([a-zA-Z &-]+\)$/,'').replace(/\s+/g,'')
  if (/^(軟骨([與和及、&]骨)?(組織)?|硬骨|骨組織|cartilage|bone|cartilage(and|&|、|與|\/)bone|bone(and|&)cartilage)$/i.test(short)) return '軟骨與骨'
  const aliases=['gastrointestinaltract|GItract|digestivetract','heart','digestiveglands','oralcavityandteeth','bloodvessels','lymphaticvessels','epithelium|epithelialtissue','connectivetissue','cartilageandbone','muscle|musculartissue','nervoustissue','blood|hematopoiesis|bloodandlymph','skin|integument','respiratorysystem','urinarysystem','reproductivesystem','endocrinesystem|endocrineorgans','specialsenses','cell|cytology']
  const n=aliases.findIndex(a=>a.toLowerCase().split('|').includes(short.toLowerCase()))
  if(n>=0)return HISTO_TOPICS[n]
  if(short==='血液與造血')return '血液與淋巴'
  return HISTO_TOPICS.includes(short)?short:label
}
export function assignedUnit(...values:(string|undefined)[]) {
  return values.find(v=>v?.trim()&&!/^(未分類|未指定|待核對|未設定)/.test(v.trim()))?.trim()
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
