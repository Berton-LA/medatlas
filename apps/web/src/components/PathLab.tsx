import {useEffect,useRef,useState} from 'react'
import {db} from '../db/medatlasDb'
import {practiceImage} from '../engines/ospeCourses'
import {clampView,openPyramid,overview,visibleTiles,type Pyramid,type View} from '../engines/deepZoom'
import {PathLessons} from './PathPairs'

type Source={width:number;height:number;image?:Blob;pyramid?:Pyramid}
type Entry={id:string;label:string}
function Pixels({file}:{file?:Blob}){
  const [url,show]=useState(''),[bad,fail]=useState(false)
  useEffect(()=>{
    if(!file)return
    const local=URL.createObjectURL(file)
    show(local)
    return ()=>URL.revokeObjectURL(local)
  },[file])
  if(!file||bad)return <span style={{background:'#782432',color:'white'}} role="alert">缺圖</span>
  return url?<img alt="" draggable={false} src={url} onError={()=>fail(true)} style={{width:'100%',height:'100%',maxWidth:'none',display:'block'}}/>:null
}
async function photo(image?:Blob){
  if(!image||!/^image\/(png|jpeg|webp)$/i.test(image.type))throw Error('請使用 PNG、JPEG 或 WebP。')
  const decoded=await createImageBitmap(image)
  const {width,height}=decoded
  decoded.close()
  return {width,height,image}
}
function Field({name,items,v,change}:{name:string;items:Entry[];v:View;change:(v:View)=>void}){
  const [src,open]=useState<Source>(),[message,status]=useState('')
  const [mark,save]=useState<View>(),[note,write]=useState('')
  const generation=useRef(0),drag=useRef<{x:number;y:number;view:View}|null>(null)
  const [pixels,resize]=useState(640)
  const viewport=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(!viewport.current)return
    const observer=new ResizeObserver(([e])=>resize(Math.max(e.contentRect.width,e.contentRect.height)*window.devicePixelRatio))
    observer.observe(viewport.current)
    return ()=>observer.disconnect()
  },[src])
  async function load(read:()=>Promise<Source>){
    const token=++generation.current
    status('本機讀取中…')
    try {
      const next=await read()
      if(token!==generation.current)return
      open(next);save(undefined);write('');change(overview);status('')
    }catch(err){if(token===generation.current)status('載入失敗，保留原視野。'+(err instanceof Error?err.message:''))}
  }
  return <article className="card-subtle stack-sm" style={{minWidth:0}}>
    <strong>視野 {name}　{v.z}× 數位縮放</strong>
    <div className="row" style={{flexWrap:'wrap'}}>
      <label className="btn">開啟圖片<input hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{
        const file=e.target.files?.[0];e.target.value=''
        if(file)void load(()=>photo(file))
      }}/></label>
      <label className="btn">DZI 資料夾<input hidden type="file" multiple ref={el=>{el?.setAttribute('webkitdirectory','')}} onChange={e=>{
        const files=Array.from(e.target.files||[]);e.target.value=''
        if(files.length)void load(async()=>{const pyramid=await openPyramid(files);return {width:pyramid.width,height:pyramid.height,pyramid}})
      }}/></label>
    </div>
    {!!items.length&&<select aria-label={name+' 圖庫'} style={{width:'100%'}} value="" onChange={e=>{
      const id=e.target.value
      if(id)void load(async()=>photo((await db.labSpecimens.get(id))?.imageBlob))
    }}><option value="">選用本機切片</option>{items.map(s=><option key={s.id} value={s.id}>{s.label}</option>)}</select>}
    {message&&<small role="status">{message}</small>}
    {!src?<p>選擇原圖，在兩側比較相同組織的不同視野。</p>:<>
      <div style={{background:'#172839',borderRadius:10,display:'grid',placeItems:'center',minHeight:190}}>
        <div ref={viewport} style={{overflow:'hidden',width:'min(100%, '+(55*src.width/src.height)+'vh)',aspectRatio:src.width+'/'+src.height,position:'relative',touchAction:'none',cursor:'move'}}
          onPointerDown={e=>{if(!e.isPrimary)return;e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX,y:e.clientY,view:v}}}
          onLostPointerCapture={()=>{drag.current=null}}
          onPointerMove={e=>{
            const d=drag.current
            if(!d||!e.currentTarget.hasPointerCapture(e.pointerId))return
            change({...d.view,x:d.view.x-(e.clientX-d.x)/e.currentTarget.clientWidth/d.view.z,
              y:d.view.y-(e.clientY-d.y)/e.currentTarget.clientHeight/d.view.z})
          }}>
          <div key={generation.current} style={{position:'absolute',width:v.z*100+'%',height:v.z*100+'%',left:(.5-v.x*v.z)*100+'%',top:(.5-v.y*v.z)*100+'%',pointerEvents:'none'}}>
            {src.pyramid?visibleTiles(src.pyramid,v,pixels).map(t=><div key={t.key} style={t.style}><Pixels file={t.file}/></div>):<Pixels file={src.image}/>}
          </div>
          <span aria-hidden style={{position:'absolute',left:'50%',top:'50%',border:'2px solid #fff',boxShadow:'0 0 0 2px #15415b',borderRadius:'50%',width:15,height:15,transform:'translate(-50%,-50%)',pointerEvents:'none'}}/>
        </div>
      </div>
      <div className="row" style={{flexWrap:'wrap'}}>
        <button className="btn" disabled={v.z<=1} onClick={()=>change({...v,z:v.z/2})}>縮小</button>
        <button className="btn" disabled={v.z>=1024} onClick={()=>change({...v,z:v.z*2})}>放大</button>
        <button className="btn" onClick={()=>change(overview)}>全景</button>
        <button className="btn" onClick={()=>save(v)}>標記中心</button>
        {mark&&<button className="btn" onClick={()=>change(mark)}>回到標記</button>}
      </div>
      <small>中心 {Math.round(v.x*100)}% · {Math.round(v.y*100)}%　原圖 {src.width} × {src.height} px</small>
      <textarea aria-label={name+' 觀察'} placeholder="先記錄看到的形態，再寫支持或反對的證據" value={note} onChange={e=>write(e.target.value)} style={{width:'100%'}}/>
      <button className="btn" onClick={()=>{generation.current++;open(undefined);save(undefined);write('');status('')}}>關閉視野 {name}</button>
    </>}
  </article>
}
export function PathLab({gallery}:{gallery:()=>void}){
  const [views,set]=useState([overview,overview]),[sync,link]=useState(true)
  const [items,list]=useState<Entry[]>([]),[message,report]=useState('')
  const [real,compare]=useState(false)
  async function catalog(){
    report('讀取本機圖庫…')
    const rows:Entry[]=[]
    try{
      await db.labSpecimens.where('courseId').anyOf('histology','pathology').each(s=>{
        if(practiceImage(s))rows.push({id:s.id,label:(s.courseId==='histology'?'組織':'病理')+' · '+s.unitName+' · '+(s.sourceMaterialTitle||s.nameZh||'未命名')+' '+(s.sourcePageOrSlideNum||'')})
      })
      list(rows);report('可選 '+rows.length+' 張')
    }catch{report('無法讀取圖庫，仍可開啟本機檔案。')}
  }
  return <section className="card stack-md">
    <div className="row-between" style={{flexWrap:'wrap'}}>
      <h2 className="section-title">Stage 17 · 組織與病理雙視野</h2>
      <button className="btn" onClick={gallery}>前往病理切片圖庫</button>
    </div>
    <div className="row" style={{flexWrap:'wrap'}}>
      <button className={'btn '+(!real?'btn-primary':'')} onClick={()=>compare(false)}>隱藏答案練習</button>
      <button className={'btn '+(real?'btn-primary':'')} onClick={()=>compare(true)}>真實切片對照</button>
    </div>
    <div hidden={real}><PathLessons/></div>
    <div hidden={!real}>
      <div className="stack-sm">
        <p>先看全景排列，再放大並拖曳到目標，最後比較細胞細節。兩側同步的是相對位置與數位縮放，實際倍率可能不同。</p>
        <div className="row" style={{flexWrap:'wrap'}}>
          <button className="btn" onClick={catalog}>讀取組織與病理圖庫</button><small role="status">{message}</small>
          <label><input type="checkbox" checked={sync} onChange={e=>{link(e.target.checked);if(e.target.checked)set([views[0],views[0]])}}/> 同步移動與縮放</label>
        </div>
        <small>此處顯示未遮字原圖，僅供研讀。檔案、標記與觀察只保留在本頁，換圖或離開即清除。大型玻片請先在本機轉為 DZI，再選取含 .dzi 和 _files 的資料夾。</small>
        <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,320px),1fr))',gap:12}}>
          {views.map((v,i)=><Field key={i} name={i?'B':'A'} items={items} v={v} change={next=>set(old=>old.map((prev,j)=>i===j||sync?clampView(next):prev))}/>)}
        </div>
      </div>
    </div>
  </section>
}
