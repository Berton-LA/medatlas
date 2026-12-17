import {smearCells} from './cellFocus'
import type {PixelFrame} from './slideMarks'
import type {Rect} from './atlasTargets'

export const fieldPrompt='<|im_start|>user\n<|vision_start|>[img-0]<|vision_end|>\n'+
 'Inspect the whole field, ignoring any text. Are there many separate similar small round red or pink discs with pale centers and occasional larger dark purple nucleated cells on a pale background? Classify this as smear. Continuous tissue with matrix, trabeculae or layers is other. If uncertain choose unclear. Only for smear, locate one clear white blood cell at the center of the large purple nucleus. Use integer x,y from top left normalized to 0-1000 or 0,0 when absent. Return JSON with keys kind, x, y.<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n'
export const fieldFormat={type:'object',properties:{kind:{type:'string',enum:['smear','other','unclear']},x:{type:'integer'},y:{type:'integer'}},required:['kind','x','y']}
export type FieldResult={raw:'smear'|'other'|'unclear';kind:'smear'|'other'|'unclear';regions:Rect[];aligned:boolean}
// Coordinates from the language model alone never create a point. Use local
// stain components for the overlay and retain the distinction for evaluation.
export function corroborate(raw:unknown,regions:Rect[]):FieldResult{
 const abstain:FieldResult={raw:'unclear',kind:'unclear',regions:[],aligned:false}
 if(!raw||typeof raw!=='object'||!('kind'in raw)||!('x'in raw)||!('y'in raw))return abstain
 const {kind,x,y}=raw
 if((kind!=='smear'&&kind!=='other')||typeof x!=='number'||typeof y!=='number'||![x,y].every(v=>Number.isInteger(v)&&v>=0&&v<=1000))return abstain
 if(kind==='other')return {raw:kind,kind:regions.length||x||y?'unclear':'other',regions:[],aligned:false}
 if(!regions.length)return {...abstain,raw:kind}
 const aligned=x>0&&y>0&&regions.some(r=>x/1000>=r.u&&x/1000<=r.u+r.w&&y/1000>=r.v&&y/1000<=r.v+r.h)
 return {raw:kind,kind,regions,aligned}
}
// Within one field at a single magnification reject small satellite fragments.
// Do not infer missing cells, expand boxes or adjust the original stain gate.
export function dominantRegions(regions:Rect[]){
 const largest=Math.max(0,...regions.map(r=>r.w*r.h))
 return regions.filter(r=>r.w*r.h>=largest/4)
}
export const fieldResult=(raw:unknown,frame:PixelFrame)=>corroborate(raw,dominantRegions(smearCells(frame,[])))
