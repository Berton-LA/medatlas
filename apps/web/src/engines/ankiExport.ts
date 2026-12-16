import JSZip from 'jszip'
// @ts-expect-error SQL.js does not ship TypeScript definitions.
import init from 'sql.js'
import {paint} from '../components/MaskStudy'
import {digest} from './pageEvidence'
import {type Card,terms} from './occlusion'

const escape=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
export async function anki(cards:Card[]){
 const module=await init({locateFile:()=>new URL('vision156/sql-wasm.wasm',location.href).href})
 const db=new module.Database(),zip=new JSZip(),media:Record<string,string>={}
 const mid=1760115600001,did=1760115600002,now=Math.floor(Date.now()/1000)
 try{
 db.run(`CREATE TABLE col (id integer primary key,crt integer,mod integer,scm integer,ver integer,dty integer,usn integer,ls integer,conf text,models text,decks text,dconf text,tags text);
 CREATE TABLE notes(id integer primary key,guid text,mid integer,mod integer,usn integer,tags text,flds text,sfld integer,csum integer,flags integer,data text);
 CREATE TABLE cards(id integer primary key,nid integer,did integer,ord integer,mod integer,usn integer,type integer,queue integer,due integer,ivl integer,factor integer,reps integer,lapses integer,left integer,odue integer,odid integer,flags integer,data text);
 CREATE TABLE revlog(id integer primary key,cid integer,usn integer,ease integer,ivl integer,lastIvl integer,factor integer,time integer,type integer);
 CREATE TABLE graves(usn integer,oid integer,type integer);`)
 const model={id:mid,name:'MedAtlas Occlusion',type:0,mod:now,usn:-1,did,sortf:0,css:'.card {text-align:center;font:22px sans-serif} img{max-width:100%}',latexPre:'',latexPost:'',tags:[],vers:[],req:[[0,'all',[0]]],
  flds:['Key','Front','Back'].map((name,ord)=>({name,ord,sticky:false,rtl:false,font:'Arial',size:20,media:[]})),
  tmpls:[{name:'Recall',ord:0,qfmt:'{{Front}}',afmt:'{{FrontSide}}<hr id=answer>{{Back}}',did:null,bqfmt:'',bafmt:''}]}
 const deck={id:did,name:'MedAtlas',mod:now,usn:-1,desc:'',dyn:0,collapsed:false,browserCollapsed:false,conf:1,extendNew:10,extendRev:50,newToday:[0,0],revToday:[0,0],lrnToday:[0,0],timeToday:[0,0]}
 db.run('INSERT INTO col VALUES(1,?,?,?,11,0,0,0,?,?,?,?,?)',[now,now*1000,now*1000,'{}',JSON.stringify({[mid]:model}),JSON.stringify({[did]:deck}),'{}','{}'])
 for(const [i,card] of cards.entries()){
  const m=card.items[0],key=await digest([card.s.image,m.id]),id=Number.parseInt(key.slice(0,12),16)
  const blob=await paint(card.s,[m],0),file='ma-'+key.slice(0,20)+'-'+card.s.revision+'.png'
  media[i]=file;zip.file(String(i),blob)
  const fields=[key,'<img src="'+file+'">',escape(terms(m.name).join(' / '))+'<br>'+escape(m.clue||'')].join('\x1f')
  const sum=new DataView(await crypto.subtle.digest('SHA-1',new TextEncoder().encode(key))).getUint32(0)
  db.run('INSERT INTO notes VALUES(?,?,?,?,-1,?,?,?, ?,0,?)',[id,key.slice(0,16),mid,now,'',fields,key,sum,''])
  db.run('INSERT INTO cards VALUES(?,?,?,0,?,-1,0,0,?,0,0,0,0,0,0,0,0,?)',[id,id,did,now,i+1,''])
 }
 zip.file('collection.anki2',db.export());zip.file('media',JSON.stringify(media))
 return await zip.generateAsync({type:'blob',compression:'DEFLATE'})
 }finally{db.close()}
}
