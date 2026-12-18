import type {ReactNode,ButtonHTMLAttributes} from 'react'
import {ArrowRight,ChevronDown,BookOpen,ShieldCheck,Wind,type LucideIcon} from 'lucide-react'

type Content={children:ReactNode}
export function PageContainer({children}:{children:ReactNode}){
 return <main className="main-content ma-page">{children}</main>
}
export function SectionHeader({children,aside}:Content&{aside?:ReactNode}){
 return <header className="ma-section"><h2>{children}</h2>{aside}</header>
}
export function ActionBar({children}:Content){return <div className="ma-actions">{children}</div>}
export function StatusBadge({children}:Content){return <span className="ma-badge">{children}</span>}
export function PrimaryButton(props:ButtonHTMLAttributes<HTMLButtonElement>){
 return <button {...props} className="btn btn-primary ma-primary"/>
}
export function SecondaryButton(props:ButtonHTMLAttributes<HTMLButtonElement>){
 return <button {...props} className="btn ma-secondary"/>
}
export function EmptyState({children}:Content){return <p className="ma-empty" role="status">{children}</p>}
export function CollapsiblePanel({title,children}:{title:string}&Content){
 return <details className="ma-panel"><summary>{title}<ChevronDown size={18}/></summary><div className="ma-panel-body">{children}</div></details>
}
type Action={icon:LucideIcon;label:string;href?:string;external?:boolean;run?:()=>void}
export function QuickAction({icon:Icon,label,href,external,run}:Action){
 const body=<><Icon aria-hidden size={19}/>{label}</>
 return href?<a className="ma-shortcut" href={href} target={external?'_blank':undefined} rel={external?'noreferrer':undefined}>{body}</a>:<button className="ma-shortcut" onClick={run}>{body}</button>
}
export function StatCard({icon:Icon,title,value,children,action,href,run}:{icon:LucideIcon;title:string;value:ReactNode;action:string;href?:string;run?:()=>void}&Content){
 const label=<>{action}<ArrowRight size={16} aria-hidden/></>
 return <article className="ma-stat"><h3><Icon size={19} aria-hidden/>{title}</h3><strong>{value}</strong>
 <div className="ma-hint">{children}</div>
 {href?<a className="ma-more" href={href}>{label}</a>:<button className="ma-more" onClick={run}>{label}</button>}</article>
}
export function CourseCard({code,title,info,recent,done,total,children,beta}:{code:'BINF'|'BPUL';title:string;info:string;recent:string;done:number;total:number;beta?:boolean}&Content){
 const Icon=code==='BINF'?ShieldCheck:Wind
 return <article className="ma-course">
 <div className="ma-course-info"><span className="ma-symbol"><Icon size={23} aria-hidden/></span>
 <div><h3><span>{code}</span>{title}{beta&&<StatusBadge>Beta</StatusBadge>}</h3>
 <p>{info}</p>
 <div className="ma-progress"><progress value={done} max={total} aria-label={title+' 練習進度'}/><span>{done} / {total} 單元</span><span>{recent}</span></div></div></div>
 <ActionBar>{children}</ActionBar></article>
}
export function BooksLink(){return <QuickAction icon={BookOpen} href="?unit=BINF#library" label="私人電子書庫"/>}
