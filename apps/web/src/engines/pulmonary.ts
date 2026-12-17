// Educational one-compartment model. Units are part of the API. Do not
// round decision inputs. Ranges below delimit this teaching simulator.
export function check(x:number,name:string,min:number,max:number){
 if(!Number.isFinite(x)||x<min||x>max)throw Error(name+' 缺值或超出此教學模型的範圍 '+min+'–'+max)
 return x
}
export function ventilate(vt:number,vd:number,rate:number){
 check(vt,'VT (mL)',1,3000);check(vd,'VD (mL)',0,3000);check(rate,'頻率 (/min)',1,100)
 if(vd>vt)throw Error('死腔不能大於潮氣量')
 return {minute:vt*rate/1000,alveolar:(vt-vd)*rate/1000}
}
export function mechanics(vt:number,vd:number,f:number,c:number,r:number){
 const out=ventilate(vt,vd,f)
 check(c,'C (mL/cmH₂O)',1,500);check(r,'阻力 (cmH₂O·s/L)',.1,200)
 const period=60/f,tau=c*r/1000
 // Prescribed volume waveform. Expiration is a normalized exponential.
 // Pressure is the required driving pressure above end-expiratory baseline.
 const ti=period*.4,te=period-ti,den=-Math.expm1(-te/tau)
 const wave=Array.from({length:121},(_,i)=>{
  const t=period*i/120,ins=i<=48,u=Math.PI*t/ti,h=Math.exp(-Math.max(0,t-ti)/tau)
  const v=vt*(ins?(1-Math.cos(u))/2:(h-Math.exp(-te/tau))/den)
  const flow=vt/1000*(ins?Math.PI*Math.sin(u)/(2*ti):-h/(tau*den))
  return {t,v,flow,p:v/c+r*flow}
 })
 return {...out,tau,wave,elastic:vt/c,peak:Math.max(...wave.map(z=>z.p))}
}
export function vq(v:number,q:number){
 check(v,'通氣 L/min',0,50);check(q,'灌流 L/min',0,50)
 if(!v&&!q)return {label:'未定義',ratio:null}
 if(!q)return {label:'死腔極限',ratio:Infinity}
 return {label:!v?'分流極限':v/q<.8?'低 V/Q':v/q>.8?'高 V/Q':'參考 V/Q',ratio:v/q}
}
export function gases(fi:number,unit:'%'|'fraction',pb:number,water:number,co2:number,r:number,pa:number){
 if(unit!=='%'&&unit!=='fraction')throw Error('請明示 FiO₂ 單位')
 const f=unit==='%'?check(fi,'FiO₂ (%)',10,100)/100:check(fi,'FiO₂ (小數)',.1,1)
 check(pb,'氣壓 mmHg',200,1100);check(water,'水蒸氣壓 mmHg',0,100)
 check(co2,'PaCO₂ mmHg',1,200);check(r,'R',.5,1.5);check(pa,'PaO₂ mmHg',1,pb)
 const alveolar=f*(pb-water)-co2/r
 if(alveolar<=0)throw Error('計算出的肺泡氧分壓非正值，請核對條件')
 return {alveolar,gradient:alveolar-pa}
}
export function winter(h:number,p:number){
 check(h,'HCO₃⁻ mmol/L',1,60);check(p,'PaCO₂ mmHg',1,200)
 const target=1.5*h+8
 return {target,lo:target-2,hi:target+2,judgment:p<target-2?'低於預期':p>target+2?'高於預期':'符合預期'}
}
export function gap(na:number,cl:number,h:number){
 return check(na,'Na⁺',70,210)-check(cl,'Cl⁻',30,180)-check(h,'HCO₃⁻',1,60)
}
export function spirometry(fev:number,fvc:number,limit:number,fl:number,tlc?:number,tl?:number){
 check(fev,'FEV₁',.01,15);check(fvc,'FVC',.01,15)
 if(fev>fvc)throw Error('FEV₁ 大於 FVC，請先核對量測品質')
 check(limit,'比值正常下限',.01,1);check(fl,'FVC 正常下限',.01,15)
 const ratio=fev/fvc,low=ratio<limit
 const reduced=tlc==null||tl==null?undefined:check(tlc,'TLC',.01,20)<check(tl,'TLC 正常下限',.01,20)
 if(tlc!=null&&tlc<fvc)throw Error('TLC 小於 FVC，請檢查單位或測量')
 const pattern=reduced?low?'混合型通氣障礙':'限制型通氣障礙':
   fvc<fl&&reduced==null?(low?'阻塞，另':'FVC 低，')+'需補 TLC 及其正常下限，不能確認限制型':
   low?'阻塞型通氣障礙':fvc<fl?'低 FVC 但 TLC 未低，非特異型態':'比值及 FVC 均未低'
 return {ratio,pattern,reduced}
}
export type GasInput={ph:number;p:number;h:number}
export function acid({ph,p,h}:GasInput){
 check(ph,'pH',6.5,8);check(p,'PaCO₂ mmHg',1,200);check(h,'HCO₃⁻ mmol/L',1,60)
 const calc=6.1+Math.log10(h/(.03*p))
 if(Math.abs(calc-ph)>.05)throw Error('pH 與配對數據不一致，Henderson–Hasselbalch 推算 '+calc.toFixed(3)+'，偏差超過本練習容差 0.05。請查單位與採樣時間。')
 const direction=ph<7.35?'酸血症':ph>7.45?'鹼血症':'接近正常'
 const why='pH* = 6.1 + log₁₀('+h+' / (0.03 × '+p+')) ≈ '+calc.toFixed(3)
 const mixed=(main:string)=>({direction,why,main,comp:'兩項同向改變 pH，考慮混合異常，不能視為單純代償。'})
 if(h<22&&p>45)return mixed('代謝性酸中毒合併呼吸性酸中毒可能')
 if(h>26&&p<35)return mixed('代謝性鹼中毒合併呼吸性鹼中毒可能')
 const w=winter(h,p)
 const met='Winter 預期 PaCO₂ = 1.5 × '+h+' + 8 ± 2，即 '+w.lo+'–'+w.hi+' mmHg。'+w.judgment+
  (p<w.lo?'，考慮合併呼吸性鹼中毒':p>w.hi?'，考慮合併呼吸性酸中毒':'，支持適當呼吸代償')
 const d=(p-40)/10,acute=[24+d,24+2*d].sort((a,b)=>a-b),chronic=[24+d*(d>0?3:4),24+d*(d>0?4:5)].sort((a,b)=>a-b)
 const contains=(a:number[])=>a[0]<=h&&h<=a[1]
 const fmt=(a:number[])=>a.map(x=>+x.toFixed(3)).join('–')
 const resp='每偏離 40 mmHg 達 10，HCO₃⁻ 急性同向變化 1–2，慢性'+(d>0?'上升 3–4':'下降 4–5')+'。急性期 '+fmt(acute)+'，慢性期 '+fmt(chronic)+' mmol/L。'+
  (contains(acute)&&contains(chronic)?'兩者皆可能':contains(acute)?'較符合急性':contains(chronic)?'較符合慢性':'均不符，考慮混合異常或時間未足')+'。需病程佐證。'
 const alkLo=40+.6*(h-24),alkHi=Math.min(55,40+.75*(h-24))
 const alk='預期 PaCO₂ = 40 + (0.60–0.75) × ('+h+' − 24)，通常不超過 55 mmHg。'+(alkLo>55?'已超出簡易估算範圍':fmt([alkLo,alkHi])+' mmHg，'+(p<alkLo?'偏低，考慮呼吸性鹼中毒':p>alkHi?'偏高，考慮呼吸性酸中毒':'符合預期'))
 if(direction==='接近正常'){
  if(h<22&&p<35)return {direction,why,main:'低碳酸氫根與低二氧化碳並存',comp:'若原發代謝性酸中毒，'+met+'。若原發呼吸性鹼中毒，'+resp}
  if(h>26&&p>45)return {direction,why,main:'高碳酸氫根與高二氧化碳並存',comp:'若原發代謝性鹼中毒，'+alk+'。若原發呼吸性酸中毒，'+resp}
  return {direction,why,main:'不能唯一判定原發變化',comp:'接近正常的 pH 不能排除混合異常。核對病程與電解質。'}
 }
 if(ph<7.35&&h<22)return {direction,why,main:'代謝性酸中毒',comp:met}
 if(ph>7.45&&h>26)return {direction,why,main:'代謝性鹼中毒',comp:alk}
 if(ph<7.35&&p>45||ph>7.45&&p<35)return {direction,why,main:p>45?'呼吸性酸中毒':'呼吸性鹼中毒',comp:resp}
 return {direction,why,main:'資料不足以分類',comp:'請核對參考區間與原始量測。'}
}
