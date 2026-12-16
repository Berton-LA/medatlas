import type {Rect,XY} from './atlasTargets'
import type {Spot} from './tissueMatch'

type Shape={el:Element;rect:Rect;name:string;flipX:boolean;flipY:boolean}
const child=(e:Element|undefined,name:string)=>e&&Array.from(e.children).find(v=>v.localName===name)
const nodes=(e:Element|Document,name:string)=>Array.from(e.getElementsByTagNameNS('*',name))
const value=(e:Element|undefined,k:string)=>Number(e?.getAttribute(k)||0)
const distance=(a:Rect,b:XY)=>Math.hypot(Math.max(0,a.u-b.u,b.u-a.u-a.w),Math.max(0,a.v-b.v,b.v-a.v-a.h))
const valid=(x:number)=>Number.isFinite(x)&&x>0&&x<1

// Accumulate DrawingML child offsets in slide units. A rotated group, curved
// connector or ambiguous overlap has no safe one-to-one coordinate mapping.
export function spots(doc:Document){
 const shapes:Shape[]=[]
 function walk(el:Element,x:number,y:number,sx:number,sy:number){
  for(const item of Array.from(el.children)){
   const group=item.localName==='grpSp'
   if(!['grpSp','pic','sp','cxnSp'].includes(item.localName))continue
   const m=child(child(item,group?'grpSpPr':'spPr'),'xfrm')
   if(!m||value(m,'rot'))continue
   const flipX=/^(1|true)$/.test(m.getAttribute('flipH')||''),flipY=/^(1|true)$/.test(m.getAttribute('flipV')||'')
   const a=child(m,'off'),b=child(m,'ext')
   if(!a||!b)continue
   const u=x+sx*value(a,'x'),v=y+sy*value(a,'y'),w=sx*value(b,'cx'),h=sy*value(b,'cy')
   if(group){
    const org=child(m,'chOff'),size=child(m,'chExt')
    if(!org||!size||flipX||flipY)continue
    const ax=w/value(size,'cx'),ay=h/value(size,'cy')
    if(ax>0&&ay>0&&Number.isFinite(ax+ay))walk(item,u-ax*value(org,'x'),v-ay*value(org,'y'),ax,ay)
   }else shapes.push({el:item,rect:{u,v,w,h},flipX,flipY,name:nodes(item,'t').map(t=>t.textContent).join(' ').trim().replace(/\s+/g,' ')})
  }
 }
 const root=nodes(doc,'spTree')[0]
 if(root)walk(root,0,0,1,1)
 const pics=shapes.filter(s=>s.el.localName==='pic'&&s.rect.w>0&&s.rect.h>0)
 const labels=shapes.filter(s=>s.name.length>=3&&s.name.length<64&&/[\p{L}]/u.test(s.name)&&!/(slides?\s*\d|https?:|@|[:；;。])/i.test(s.name))
 const output=new Map<Element,Spot[]>(),used=new Set<Shape>()
 function add(pic:Shape,p:XY,name:string,kind:Spot['kind']){
  const box=pic.rect,crop=nodes(pic.el,'srcRect')[0]
  const x=(p.u-box.u)/box.w,y=(p.v-box.v)/box.h
  const l=value(crop,'l')/1e5,t=value(crop,'t')/1e5,r=value(crop,'r')/1e5,b=value(crop,'b')/1e5
  if(l+r>=1||t+b>=1||!valid(x)||!valid(y))return
  const u=l+(pic.flipX?1-x:x)*(1-l-r),v=t+(pic.flipY?1-y:y)*(1-t-b)
  if(!valid(u)||!valid(v))return
  const pad=kind==='arrow'?.025:.06
  if(Math.min(u,v,1-u,1-v)<pad)return
  const rect={u:u-pad,v:v-pad,w:2*pad,h:2*pad}
  const out=output.get(pic.el)||[]
  out.push({name,rect,kind});output.set(pic.el,out)
 }
 for(const shape of shapes){
  const {rect:a,el,flipX,flipY}=shape
  if(!['line','straightConnector1'].includes(nodes(el,'prstGeom')[0]?.getAttribute('prst')||''))continue
  const head=(side:string)=>/^(triangle|arrow|stealth)$/.test(nodes(el,side)[0]?.getAttribute('type')||'')
  const start=head('headEnd'),end=head('tailEnd')
  if(start===end)continue
  const pt=(atEnd:boolean)=>({u:a.u+(atEnd!==flipX?a.w:0),v:a.v+(atEnd!==flipY?a.h:0)})
  const tip=pt(end),origin=pt(start)
  const picsHere=pics.filter(pic=>!distance(pic.rect,tip))
  if(picsHere.length!==1)continue
  const pic=picsHere[0],s=Math.min(pic.rect.w,pic.rect.h)
  const order=labels.map(item=>({item,d:distance(item.rect,origin)})).sort((a,b)=>a.d-b.d)
  if(!order.length||order[0].d>s*.045||order[1]&&order[1].d-order[0].d<s*.012)continue
  const text=order[0].item
  used.add(text);add(pic,tip,text.name,'arrow')
 }
 for(const label of labels){
  if(used.has(label))continue
  const a=label.rect
  const owners=pics.filter(pic=>!distance(pic.rect,a)&&!distance(pic.rect,{u:a.u+a.w,v:a.v+a.h}))
  if(owners.length===1)add(owners[0],{u:a.u+a.w/2,v:a.v+a.h/2},label.name,'label')
 }
 return output
}
