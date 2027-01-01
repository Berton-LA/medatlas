import {useEffect,useRef,useState} from 'react'
import * as T from 'three'
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js'
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js'
import {bones,muscles} from '../engines/clinicalLab'

type Options={head:boolean;focus:number;pose:number;strength:number;layer:string;back:boolean;onPick?:(i:number)=>void;onReady:()=>void}
export function ClinicalScene(props:Options){
 const host=useRef<HTMLDivElement>(null)
 const [state,set]=useState('載入 3D 模型中…')
 const [retry,again]=useState(0)
 const latest=useRef(props)
 const update=useRef<()=>void>(()=>{})
 const reset=useRef<()=>void>(()=>{})
 useEffect(()=>{latest.current=props;update.current()},[props])
 const head=props.head
 useEffect(()=>{
  const el=host.current!
  let renderer:T.WebGLRenderer
  try{renderer=new T.WebGLRenderer({alpha:true,antialias:true})}
  catch{set('無法啟動 WebGL，請確認瀏覽器支援硬體加速。');return}
  let active=true
  set('載入 3D 模型中…')
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(32,1,.001,10)
  const canvas=renderer.domElement
  canvas.setAttribute('aria-label',head?'GNM 頭部模型':'左側上肢模型')
  renderer.setPixelRatio(Math.min(devicePixelRatio,2))
  el.appendChild(canvas)
  const controls=new OrbitControls(camera,canvas)
  controls.enablePan=false
  controls.minDistance=.16
  controls.maxDistance=3
  const draw=()=>{if(active)renderer.render(scene,camera)}
  const size=()=>{
   camera.aspect=el.clientWidth/Math.max(1,el.clientHeight)
   camera.updateProjectionMatrix()
   renderer.setSize(el.clientWidth,el.clientHeight)
   draw()
  }
  const observer=new ResizeObserver(size)
  observer.observe(el);size()
  const light=new T.DirectionalLight(0xfff5e4,2.05)
  light.position.set(2,3,4)
  const edge=new T.DirectionalLight(0xa3d9ff,1.7)
  edge.position.set(-2,1,-3)
  scene.add(light,edge,new T.HemisphereLight(0xfff8f0,0xb3c9dc,1.5))
  controls.addEventListener('change',draw)
  const meshes:T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>[]=[]
  const dispose=(o:T.Object3D)=>o.traverse(m=>{
   if(m instanceof T.Mesh){m.geometry.dispose();for(const mat of [m.material].flat())mat.dispose()}
  })
  const loader=new GLTFLoader()
  const files=head?['gnm/head.glb']:[...bones,...muscles.map(m=>m[0])].map(n=>'models/upper_limb/left_'+n+'.glb')
  let lastFocus=-1,lastBack=false
  function home(){
   const {focus,back}=latest.current
   const near=focus<=2
   const center=head?new T.Vector3(0,.267,.04):new T.Vector3(near?.143:.185,near?1.21:1.14,.078)
   controls.target.copy(center)
   camera.position.copy(center)
   camera.position.z+=(back?-1:1)*(head?.59:near?.72:.96)*Math.max(1, .85/camera.aspect)
   controls.update();draw()
  }
  const sync=()=>{
   const {focus,pose,strength,layer,back}=latest.current
   for(const mesh of meshes){
    if(head){
     mesh.morphTargetInfluences?.forEach((_,i,arr)=>{arr[i]=i===pose-1?strength:0})
    }else{
     const id=mesh.userData.part
     const bone=id<0,selected=id===focus
     mesh.visible=selected||layer==='all'||(bone&&layer==='bones')
     mesh.material.color.set(selected?0xff795b:bone?0xf4e5c8:0x78a9ad)
     mesh.material.opacity=selected?1:bone?.85:.27
     mesh.material.transparent=!selected
     mesh.material.depthWrite=selected
    }
   }
   if(lastFocus!==focus||lastBack!==back){lastFocus=focus;lastBack=back;home()}
   draw()
  }
  let x=0,y=0
  canvas.onpointerdown=e=>{x=e.clientX;y=e.clientY}
  canvas.onclick=e=>{
   if(head||!latest.current.onPick||Math.hypot(x-e.clientX,y-e.clientY)>5)return
   const rect=canvas.getBoundingClientRect(),ray=new T.Raycaster()
   ray.setFromCamera(new T.Vector2((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2),camera)
   const hit=ray.intersectObjects(meshes.filter(m=>m.visible&&m.userData.part>=0))[0]
   if(hit)latest.current.onPick(hit.object.userData.part)
  }
  Promise.all(files.map(async(file,index)=>{
   const obj=(await loader.loadAsync(import.meta.env.BASE_URL+'anatomy/'+file)).scene
   if(!active){dispose(obj);return}
   scene.add(obj)
   obj.traverse(m=>{
    if(!(m instanceof T.Mesh))return
    if(!head){
     for(const mat of [m.material].flat())mat.dispose()
     m.material=new T.MeshStandardMaterial({roughness:.7,side:T.DoubleSide})
     m.userData.part=index-bones.length
    }
    meshes.push(m as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>)
   })
  })).then(()=>{
   if(!active)return
   if(meshes.length<files.length||head&&meshes[0].morphTargetInfluences?.length!==6)throw Error('Incomplete geometry')
   reset.current=home;update.current=sync;sync();set('');latest.current.onReady()
  }).catch(()=>{if(active)set('模型載入失敗，請檢查網路後重試。')})
  return ()=>{
   active=false;update.current=()=>{};reset.current=()=>{}
   observer.disconnect();controls.dispose();dispose(scene);renderer.dispose();renderer.forceContextLoss()
   canvas.remove()
  }
 },[head,retry])
 return <div className="cl-scene">
  <div ref={host} className="cl-host"/>
  {state?<div role="status">{state}{!state.includes('載入 3D')&&<button onClick={()=>again(retry+1)}>重新載入</button>}</div>:<>
  <button className="cl-reset" onClick={()=>reset.current()}>重設視角</button>
  <small>拖曳旋轉 · 滾輪或雙指縮放</small></>}
 </div>
}
