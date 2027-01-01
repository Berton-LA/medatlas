import { boundedZoom } from './boundedZoom';
export type View={x:number;y:number;z:number}
export const overview:View={x:.5,y:.5,z:1}
export function clampView({x,y,z}:View):View {
  z=boundedZoom(z)
  const bound=(a:number)=>Math.max(.5/z,Math.min(1-.5/z,a))
  return {x:bound(x),y:bound(y),z}
}

export type Pyramid={width:number;height:number;tile:number;overlap:number;ext:string;files:Map<string,File>}
export async function openPyramid(files:File[]):Promise<Pyramid>{
  const docs=files.filter(f=>/\.dzi$/i.test(f.name))
  if(docs.length!==1||docs[0].size>32768)throw Error('請選擇含一份 .dzi 和對應 _files 的資料夾。')
  const xml=await docs[0].text()
  if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('不支援此描述檔。')
  const root=new DOMParser().parseFromString(xml,'application/xml').documentElement
  const size=root.getElementsByTagNameNS('*','Size')[0]
  const width=Number(size?.getAttribute('Width')),height=Number(size?.getAttribute('Height'))
  const tile=Number(root.getAttribute('TileSize')),overlap=Number(root.getAttribute('Overlap'))
  const ext=root.getAttribute('Format')||''
  if(root.localName!=='Image'||![width,height,tile,overlap].every(Number.isSafeInteger)||
    width<1||height<1||Math.max(width,height)>1e8||tile<64||tile>2048||overlap<0||overlap>=tile||
    !/^(jpeg|jpg|png|webp)$/.test(ext)) throw Error('不支援此 DZI 尺寸或格式。')
  const prefix=docs[0].webkitRelativePath.slice(0,-4)+'_files/'
  const index=new Map<string,File>()
  for(const f of files)if(f.webkitRelativePath.startsWith(prefix))index.set(f.webkitRelativePath.slice(prefix.length),f)
  if(!index.size)throw Error('未找到相符的 _files 圖磚。')
  return {width,height,tile,overlap,ext,files:index}
}

// Return percentages in the untransformed slide. Include overlap on interior edges.
export function visibleTiles(p:Pyramid,view:View,pixels:number){
  const {width,height,tile,overlap}=p
  const {x,y,z}=clampView(view)
  const max=Math.ceil(Math.log2(Math.max(width,height)))
  const level=Math.min(max,Math.max(0,Math.ceil(Math.log2(Math.min(pixels,16*tile)*z))))
  const w=Math.ceil(width/2**(max-level)),h=Math.ceil(height/2**(max-level))
  const result=[]
  for(let i=Math.floor(Math.max(0,x-.5/z)*w/tile);i*tile<Math.min(1,x+.5/z)*w;i++){
    for(let j=Math.floor(Math.max(0,y-.5/z)*h/tile);j*tile<Math.min(1,y+.5/z)*h;j++){
      const left=Math.max(0,i*tile-overlap),top=Math.max(0,j*tile-overlap)
      const key=level+'/'+i+'_'+j+'.'+p.ext
      result.push({key,file:p.files.get(key),style:{position:'absolute' as const,left:left/w*100+'%',top:top/h*100+'%',
        width:(Math.min(w,(i+1)*tile+overlap)-left)/w*100+'%',height:(Math.min(h,(j+1)*tile+overlap)-top)/h*100+'%'}})
    }
  }
  return result
}
