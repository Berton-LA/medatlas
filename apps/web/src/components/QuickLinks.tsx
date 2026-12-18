import {ScanLine,Microscope,Layers,Image,FileCheck2,MapPin,Settings,GalleryHorizontal,History,Activity,BookCheck,PanelsTopLeft} from 'lucide-react'
import {BooksLink,QuickAction,SectionHeader} from './Design'
import {openStudio} from './OcclusionStudio'

export function QuickLinks({path,sync,wrong,home=false}:{path:()=>void;sync:()=>void;wrong:()=>void;home?:boolean}){
 return <section className="ma-group">
  <SectionHeader>常用功能</SectionHeader>
  <div className="ma-links">
   <div className="ma-links-group"><h3>日常練習</h3><div>
    <QuickAction icon={Microscope} label="智慧跑台" href="?unit=OSPE"/>
    <QuickAction icon={ScanLine} label="構造練習與核對" href="?audit=studio"/>
    {home&&<QuickAction icon={Layers} label="智慧遮字" run={()=>openStudio([])}/>}
    <QuickAction icon={History} label="錯題重練" run={wrong}/>
    <QuickAction icon={PanelsTopLeft} label="組織與病理雙視野" run={path}/>
   </div></div>
   <div className="ma-links-group"><h3>教材管理</h3><div>
    <BooksLink/>
    <QuickAction icon={Image} label="圖庫清冊" href="?audit=library"/>
    <QuickAction icon={FileCheck2} label="已核答案快轉" href="?audit=finish"/>
    <QuickAction icon={MapPin} label="教材定位候選" href="?audit=packet"/>
    <QuickAction icon={BookCheck} label="優先核對" href="?audit=gallery&quick=1" external/>
    <QuickAction icon={Settings} label="同步狀態" run={sync}/>
   </div></div>
   <details className="ma-diagnostics"><summary><Activity size={17}/>進階診斷</summary>
    <QuickAction icon={GalleryHorizontal} label="查本機圖庫可計分題數" href="?audit=gallery" external/>
    <QuickAction icon={Activity} label="本機服務狀態" run={sync}/>
    <QuickAction icon={FileCheck2} label="索引診斷" href="?unit=BINF#library"/>
   </details>
  </div>
 </section>
}
