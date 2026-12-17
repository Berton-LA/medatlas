// A short-lived launch instruction is cloned into the same-origin reader tab.
// No material or question identifiers in the URL, referrer, or server logs.
type Jump={id:string;at:number;kind:'page'|'video'|'question'|'slide';course?:string}
export function launchSource(jump:Jump){
 const k='private-page-'+crypto.randomUUID()
 sessionStorage.setItem(k,JSON.stringify(jump))
 try{
  const w=window.open('?open=source#'+k,'_blank')
  if(!w)throw Error('請允許本站開啟回查分頁')
  w.opener=null
 }finally{sessionStorage.removeItem(k)}
}
export const launchPage=(id:string,at:number)=>launchSource({id,at,kind:'page'})
export function takeJump():Jump|undefined{
 if(new URLSearchParams(location.search).get('open')!=='source')return
 const k=location.hash.slice(1)
 if(!k.startsWith('private-page-'))return
 const item=sessionStorage.getItem(k)
 if(!item)return
 sessionStorage.removeItem(k)
 return JSON.parse(item)
}
