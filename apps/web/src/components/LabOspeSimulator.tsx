import {seal} from '../engines/examPixels'
import {VisionBenchmark} from './VisionBenchmark'
import {practiceImage,supportsOspe} from '../engines/ospeCourses'
import {ExplanationCard,stationLesson} from './ExplanationCard'
import { alternatives,eligiblePoints,legacyPracticePoints,namesOf,safeForNewTarget,independentGroups, maskBlocks, recordIfLearning } from '../engines/labReview'
import {PairQuiz} from './PathPairs'
import {balanced,distinctUnits,unitKey,unitChoices} from '../engines/unitExam'
import {indexedRaster as unitRaster} from './fieldIndex'
import {unitImages,chooseRound} from '../engines/unitPractice'
import {UnitDeck} from './UnitDeck'
import { assignedUnit, canonicalUnit, allowedSub, validBox, HISTO_TOPICS, matchesTopic, validPin, validRegion } from '../engines/ospeScope';
import { diagnoseOspeZeroQuestions } from '../engines/ospeDiagnosis';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Crosshair,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  LabCourseConfig,
  OspeReviewSnapshot,
  LabExtendedSpotterPoint,
  LabOspeQuestion,
  LabPracticeAttempt,
  LabSlideSpecimen,
  LabSpotterOrigin,
  OspePracticeDrillMode,
} from '../types/labModels';
import {
  OSPE_QUESTION_TYPE_LABELS,
  gradeOspeTextAnswer,
  isSpecimenEligibleForFormalOspe,
  isUnseenTransferSpecimen,
  sanitizeSpecimenForFormalOspe,
} from '../engines/labAtlasEngine';
import {
  SPOTTER_ORIGIN_LABELS,
  checkSpotterVersionAlignment,
  clientPointToNormalizedImageCoords,
  evaluateReverseLocateClick,
  spreadSameSpecimenStations,
} from '../engines/spotterExtensionEngine';

import {SlidePractice} from './SlidePractice'
import type {SessionKey} from '../engines/slidePractice'
interface Props {
  startVerified?:boolean;
  jump?:(id:string,page:number)=>void;
  inventory?:import('../engines/driveMaterialLibrary').DriveInventoryReport|null;
  practiceKey?:SessionKey;
  reviewSlide?:(id:string)=>void;
  classifySlides?:(unit:string)=>void;
  courseConfig: LabCourseConfig;
  specimens: LabSlideSpecimen[];
  questions: LabOspeQuestion[];
  extendedPoints?: LabExtendedSpotterPoint[];
  priorAttempts: LabPracticeAttempt[];
  onRecordAttempt: (attempt: LabPracticeAttempt, specimen: LabSlideSpecimen) => Promise<void>;
}

interface ActiveStationItem {
  unitOptions?:string[]
  question: LabOspeQuestion;
  specimen: LabSlideSpecimen;
  extendedPoint?: LabExtendedSpotterPoint;
  activeLocationSpot?: { id: string; u: number; v: number; label?: string };
  stationOrigin?: LabSpotterOrigin;
  isReverseLocate: boolean;
}

interface StationAnswerRecord {
  station:ActiveStationItem
  click?:{u:number;v:number}
  questionId: string;
  specimenId: string;
  subQuestionId: string;
  promptZh: string;
  userAnswer: string;
  expectedAnswers: string[];
  outcome: LabPracticeAttempt['outcome'];
  needsManualReview: boolean;
  selfEvalNote?: string;
  confidence: 1 | 2 | 3;
  durationMs: number;
  timedOut: boolean;
  explanation: string;
  originLabel?: string;
  manualOverride?: 'correct' | 'incorrect';
}

function snapshotOf(r:StationAnswerRecord):OspeReviewSnapshot{
 const st=r.station,s=st.specimen
 const sq=st.question.subQuestions.find(a=>a.id===r.subQuestionId)
 const pins=st.activeLocationSpot?[st.activeLocationSpot]:sq?.locationSpots||[]
 return {sha:s.sha256,pins:pins.map(({u,v})=>({u,v})),click:r.click,regions:sq?.acceptedRegions?.filter(validRegion)||[],
   target:validBox(sq?.targetBox)?sq?.targetBox:undefined,explanation:r.explanation,prompt:r.promptZh}
}

export function WrongReview({attempts,specimens}:{attempts:LabPracticeAttempt[];specimens:LabSlideSpecimen[]}){
 const [limit,more]=useState(10)
 const map=new Map(specimens.map(s=>[s.id,s]))
 const rows=attempts.filter(a=>a.outcome!=='correct'&&(a.mode==='ospe_exam'||a.mode==='ospe_practice')).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
 return <details className="card-subtle stack-xs">
  <summary style={{cursor:'pointer'}}>跑台錯題回顧 · 含空白與待覆核 ({rows.length})</summary>
  {!rows.length&&<p>目前沒有跑台錯題。測試模式不保留紀錄。</p>}
  {rows.slice(0,limit).map(a=>{
   const s=map.get(a.specimenId),r=a.reviewSnapshot
   return <div className="card-subtle" key={a.id}>
    <div>{new Date(a.createdAt).toLocaleString()} · {a.unitName} · {r?.prompt}</div>
    <div>作答 {a.userAnswer||'（空白）'} ｜ 核對答案 {a.expectedAnswer}</div>
    {!r?'舊紀錄未保存當次針尖，不回推位置。':!s?.imageBlob||!r.sha||s.sha256!==r.sha?'原圖缺少或版本已變更，停止疊圖。':
     <StationReview s={s} r={r}/>}
   </div>
  })}
  {rows.length>limit&&<button className="btn" onClick={()=>more(limit+10)}>顯示更多</button>}
 </details>
}
function StationReview({s,r}:{s:LabSlideSpecimen;r:OspeReviewSnapshot}){
 const [open,expand]=useState(false)
 const [src,setSrc]=useState('')
 useEffect(()=>{
  if(!open||!s.imageBlob){setSrc('');return}
  const url=URL.createObjectURL(s.imageBlob)
  setSrc(url)
  return ()=>URL.revokeObjectURL(url)
 },[open,s.imageBlob])
 const {pins,regions:valid}=r
 const boxes=valid.flatMap(a=>a.kind==='box'&&a.box?[a.box]:[])
 if(!valid.length&&r.target)boxes.push(r.target)
 return <details onToggle={e=>expand(e.currentTarget.open)}>
  <summary style={{cursor:'pointer'}}>對照原圖、針尖與解析</summary>
  {open&&<>
   <p>{s.sourceMaterialTitle} {s.sourcePageOrSlideNum} ｜ 紅圈為題目位置，綠框為命中區，藍圈為你的點選。</p>
   {src?<div style={{position:'relative',maxWidth:1000}}>
    <img src={src} alt="本題原圖" style={{width:'100%',height:'auto',display:'block'}}/>
    <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none'}} fill="none" strokeWidth={5}>
     {boxes.map((b,i)=><rect key={i} stroke="#059669" x={b.u*1000} y={b.v*1000} width={b.w*1000} height={b.h*1000}/>)}
     {valid.map(a=>a.kind==='polygon'&&<polygon key={a.id} stroke="#059669" points={a.polygon?.map(p=>[p.u*1000,p.v*1000].join(',')).join(' ')}/>)}
     {pins.map((p,i)=><circle key={i} cx={p.u*1000} cy={p.v*1000} r="16" stroke="#dc2626"/>)}
     {r.click&&<circle cx={r.click.u*1000} cy={r.click.v*1000} r="10" stroke="#2563eb"/>}
    </svg>
   </div>:<p>原圖尚未載入</p>}
   {!pins.length&&!valid.length&&!boxes.length&&<p>此題無獨立座標，請對照原題標示。</p>}
   <p>{r.explanation||'尚無核對過的解析。請先指出辨認線索，再對照原教材。'}</p>
  </>}
 </details>
}

const DRILL_MODE_LABELS: Record<OspePracticeDrillMode, string> = {
  verified_pins: '已核對針點',
  original_exam: '原題模式',
  same_image_alt_structure: '同圖換構造',
  reverse_locate: '反向定位 · 看名稱點位置',
  mixed_bidirectional: '混合練習',
};

function playStationBeep(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => {
      osc.stop();
      ctx.close().catch(() => {});
    }, 180);
  } catch {
    // ignore audio autoplay restrictions
  }
}

function buildStationFromExtendedPoint(
  pt: LabExtendedSpotterPoint,
  spec: LabSlideSpecimen,
  reverseLocate: boolean
): ActiveStationItem {
  const chosenSpot =
    pt.points.length > 0
      ? pt.points[Math.floor(Math.random() * pt.points.length)]
      : undefined;
  const accepted = [pt.nameZh, pt.nameEn, ...pt.aliases]
    .map((s) => s.trim())
    .filter(Boolean);
  const displayName = [pt.nameZh, pt.nameEn].filter(Boolean).join(' / ');
  const syntheticQuestion: LabOspeQuestion = {
    id: `${reverseLocate ? 'ext_rev' : 'ext_alt'}_${pt.id}`,
    specimenId: spec.id,
    courseId: pt.courseId,
    unitName: pt.unitName,
    questionType: reverseLocate ? 'click_target_structure' : 'identify_arrow_structure',
    subQuestions: [
      {
        id: `sq_${pt.id}`,
        arrowLabel: reverseLocate ? undefined : '針指位置',
        promptZh: reverseLocate
          ? `請在圖上點選「${displayName}」所在位置`
          : `請辨認標示處所指之構造名稱（中英文皆可）`,
        acceptedAnswers: accepted,
        acceptedRegions: pt.acceptedRegions,
        verifiedByUser: pt.verificationStatus === 'verified',
        explanation: [
          pt.identificationClues ? `辨認線索：${pt.identificationClues}` : '',
          pt.differentialPoints ? `易混淆鑑別：${pt.differentialPoints}` : '',
          pt.functionAndExtension ? `功能延伸：${pt.functionAndExtension}` : '',
        ]
          .filter(Boolean)
          .join(' ｜ '),
      },
    ],
    sourceRef: `${SPOTTER_ORIGIN_LABELS[pt.origin]}（${pt.sourceRef}${pt.sourcePageNum ? ` p.${pt.sourcePageNum}` : ''}）`,
    createdAt: pt.createdAt,
    updatedAt: pt.updatedAt,
  };

  return {
    question: syntheticQuestion,
    specimen: spec,
    extendedPoint: pt,
    activeLocationSpot: reverseLocate ? undefined : chosenSpot,
    stationOrigin: pt.origin,
    isReverseLocate: reverseLocate,
  };
}

// Both the inventory and the exam must apply exactly the same eligibility rules.
export function stationPool({questions,extendedPoints,specMap,courseConfig,drillMode,selectedScopeId='all',selectedTopics=null,
  single=false,cross=false,practiceFocus='all',priorAttempts=[]}:{
  questions:LabOspeQuestion[];extendedPoints:LabExtendedSpotterPoint[];specMap:Map<string,LabSlideSpecimen>;
  courseConfig:Pick<LabCourseConfig,'id'>;drillMode:OspePracticeDrillMode;selectedScopeId?:string;selectedTopics?:string[]|null;
  single?:boolean;cross?:boolean;practiceFocus?:'all'|'unseen_only'|'wrong_only'|'confusable_only';priorAttempts?:LabPracticeAttempt[]
}){
    const ok: ActiveStationItem[] = [];
    const byImage=new Map<string,LabExtendedSpotterPoint[]>()
    for(const p of extendedPoints){
      const list=byImage.get(p.specimenId)||[]
      list.push(p);byImage.set(p.specimenId,list)
    }
    const blocked: string[] = [];

    if (selectedTopics?.length===0) return {eligiblePool:ok,blockedReasons:blocked};
    const validMasks=(spec:LabSlideSpecimen)=>!!spec.sha256&&!!spec.imageBlob?.size&&spec.annotations.filter(a=>a.kind==='answer_mask').every(a=>validBox({u:a.u,v:a.v,w:a.w||0,h:a.h||0}))&&(!spec.hasEmbeddedAnswerText||
      (spec.answerMaskConfirmed&&spec.annotations.some(a=>a.kind==='answer_mask'&&validBox({u:a.u,v:a.v,w:a.w||0,h:a.h||0}))))
    const includeOriginal =
      drillMode === 'original_exam' || drillMode === 'mixed_bidirectional';
    const includeAltStructure =
      drillMode === 'verified_pins' || drillMode === 'same_image_alt_structure' || drillMode === 'mixed_bidirectional';
    const includeReverse =
      drillMode === 'reverse_locate' || drillMode === 'mixed_bidirectional';

    if (includeOriginal || drillMode === 'reverse_locate') {
      for (const q of questions) {
        if (selectedScopeId !== 'all' && q.examScopeId !== selectedScopeId) continue;
        if (drillMode === 'reverse_locate' && q.questionType !== 'click_target_structure') continue;
        const spec = specMap.get(q.specimenId);
        if (!spec || q.courseId!==courseConfig.id || spec.courseId!==courseConfig.id) continue;
        if((q.imageVersionHash&&q.imageVersionHash!==spec.sha256)||spec.spotterSafety?.safe===false){blocked.push('原題圖檔版本不符');continue}
        if(q.questionType==='click_target_structure'&&(!safeForNewTarget(spec)||q.subQuestions.some(x=>!x.acceptedRegions?.some(validRegion)&&!validBox(x.targetBox)))){
          blocked.push('反向題缺少已核對區域或尚未檢查舊標記');continue
        }
        if(q.subQuestions.some(x=>x.locationSpots?.some(p=>!validPin(p)||maskBlocks(spec,p)))){
          blocked.push('原題針點無效或遭遮擋');continue
        }
        const check = isSpecimenEligibleForFormalOspe(spec);
        if (!check.eligible||!validMasks(spec)) {
          blocked.push(`${q.unitName}: ${check.reason||'缺少有效遮罩'}`);
          continue;
        }
        if (selectedTopics||single) {
          const reverse=q.questionType==='click_target_structure';
          for(const sub of q.subQuestions) {
            if(!allowedSub({...sub,topic:assignedUnit(sub.topic,q.unitName,spec.unitName)},selectedTopics||[],reverse)||(!reverse&&sub.locationSpots?.some(p=>maskBlocks(spec,p))))continue
            const sq={...sub,arrowLabel:undefined,acceptedRegions:sub.acceptedRegions?.filter(validRegion),
              promptZh:reverse?sub.promptZh:'請辨認圓心所指的構造（中英文皆可）'};
            ok.push({question:{...q,subQuestions:[sq]},specimen:spec,stationOrigin:'teacher_original',
              isReverseLocate:reverse,activeLocationSpot:reverse?undefined:sq.locationSpots?.[0]});
          }
          continue;
        }
        if(!q.subQuestions.length||q.subQuestions.some(a=>!a.verifiedByUser)){
          blocked.push('原題尚未完成核對')
          continue
        }
        ok.push({
          question: q,
          specimen: spec,
          stationOrigin: 'teacher_original',
          isReverseLocate: q.questionType === 'click_target_structure',
        });
      }
    }

    if (includeAltStructure || includeReverse) {
      for (const pt of extendedPoints) {
        if (pt.courseId !== courseConfig.id) continue;
        if (selectedTopics && !matchesTopic(selectedTopics,assignedUnit(pt.topic,specMap.get(pt.specimenId)?.unitName))) continue;
        if (pt.verificationStatus !== 'verified') {
          blocked.push(`延伸考點「${pt.nameZh || pt.nameEn}」尚未核對通過`);
          continue;
        }
        const spec = specMap.get(pt.specimenId);
        if (!spec || spec.courseId!==courseConfig.id) continue;
        if (selectedScopeId!=='all' && spec.examScopeId!==selectedScopeId) continue;
        if (!pt.imageVersionHash || pt.imageVersionHash!==spec.sha256 || !(pt.nameZh.trim()||pt.nameEn.trim())) {
          blocked.push('針點版本或名稱不符')
          continue
        }
        const specCheck = isSpecimenEligibleForFormalOspe(spec);
        if (!specCheck.eligible||!validMasks(spec)) {
          blocked.push(`延伸考點「${pt.nameZh || pt.nameEn}」：${specCheck.reason||'缺少有效遮罩'}`);
          continue;
        }
        const verCheck = checkSpotterVersionAlignment(pt, spec);
        if (!verCheck.aligned) {
          blocked.push(`延伸考點「${pt.nameZh || pt.nameEn}」：底圖版本已變更需重新核對`);
          continue;
        }
        const local=byImage.get(spec.id)||[]
        if(!eligiblePoints(spec,local).includes(pt)){
          if (legacyPracticePoints(spec,[pt]).length){blocked.push('舊版針點可自測，正式計分前須補核對原圖及舊箭頭');continue}
          blocked.push('請先核對針點、倍率、洩題文字及舊箭頭');continue
        }
        const original=questions.filter(q=>q.specimenId===spec.id&&q.courseId===spec.courseId&&q.imageVersionHash===spec.sha256&&
          q.questionType.startsWith('identify_')).flatMap(q=>q.subQuestions.filter(x=>x.verifiedByUser&&x.locationSpots?.length).flatMap(x=>x.acceptedAnswers))
        const choices=alternatives(spec,local,original)
        if(includeAltStructure&&drillMode!=='verified_pins'&&!cross&&!choices.includes(pt)){
          blocked.push('同圖沒有另一個合格構造，或與原題、已選構造重複')
        }else if(includeAltStructure&&(!pt.points.length||pt.points.some(p=>!validPin(p)||maskBlocks(spec,p)))){
          blocked.push((pt.nameZh||pt.nameEn)+' · 缺少有效座標或針尖被遮罩覆蓋')
        }else if(includeAltStructure){
          ok.push(buildStationFromExtendedPoint(pt, spec, false));
        }
        if (includeReverse) {
          const same=eligiblePoints(spec,local).filter(other=>namesOf(other).some(n=>namesOf(pt).includes(n)))
          const acceptedRegions=same.flatMap(p=>p.acceptedRegions.filter(validRegion))
          if(!acceptedRegions.length){blocked.push('看名稱點位置需要已核對的框或多邊形');continue}
          if(!ok.some(t=>t.isReverseLocate&&t.extendedPoint&&same.some(x=>x.id===t.extendedPoint?.id)))
            ok.push(buildStationFromExtendedPoint({...pt,acceptedRegions},spec,true))
        }
      }
    }

    const wrongSpecIds = new Set(
      priorAttempts.filter((a) => a.outcome !== 'correct').map((a) => a.specimenId)
    );
    const filteredOk = ok.filter((item) => {
      if (practiceFocus === 'unseen_only') {
        return isUnseenTransferSpecimen(item.specimen, priorAttempts);
      }
      if (practiceFocus === 'wrong_only') {
        return wrongSpecIds.has(item.specimen.id);
      }
      if (practiceFocus === 'confusable_only') {
        return Boolean(
          item.specimen.differentialPoints?.trim() || item.extendedPoint?.differentialPoints?.trim()
        );
      }
      return true;
    });

    return { eligiblePool: filteredOk, blockedReasons: blocked };
}

export const LabOspeSimulator: React.FC<Props> = ({
  courseConfig,jump,startVerified,
  practiceKey,reviewSlide,classifySlides,
  inventory,
  specimens,
  questions,
  extendedPoints = [],
  priorAttempts,
  onRecordAttempt,
}) => {
  // Configurable OSPE parameters
  const [mode, setMode] = useState<'ospe_practice' | 'ospe_exam'>(startVerified?'ospe_exam':'ospe_practice');
  const [manualDrill, setDrillMode] = useState<OspePracticeDrillMode | null>(null)
  const drillMode=manualDrill ?? (questions.length ? 'original_exam' : 'verified_pins');
  const [secondsPerStation, setSecondsPerStation] = useState<number>(30); // 0 = unlimited
  const [customSeconds, setCustomSeconds] = useState<string>('30');
  const [stationCount, setStationCount] = useState<number>(10);
  const [customStations, setCustomStations] = useState<string>('10');
  const [scanAll,requestAll]=useState(()=>new URLSearchParams(location.search).get('unit')==='HISTO-ALL')
  const [building,setBuilding]=useState(false)
  const [selectedTopics,setSelectedTopics]=useState<string[]|null>(()=>courseConfig.id==='histology'&&new URLSearchParams(location.search).get('unit')==='HISTO-BONE'?['軟骨與骨']:null);
  const topics=[...new Set([...(courseConfig.id==='histology'?HISTO_TOPICS:[]),
    ...questions.flatMap(q=>q.subQuestions.map(s=>s.topic)),...extendedPoints.filter(p=>p.courseId===courseConfig.id).map(p=>p.topic)
  ].filter((s):s is string=>!!assignedUnit(s)).map(canonicalUnit))];
  const [selectedScopeId, setSelectedScopeId] = useState<string>('all');
  const [practiceFocus, setPracticeFocus] = useState<
    'all' | 'unseen_only' | 'wrong_only' | 'confusable_only'
  >('all');
  const [randomizeOrder, setRandomizeOrder] = useState<boolean>(true);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);

  // Live exam session state
  const [unitRound,startUnit]=useState<LabSlideSpecimen[]>([])
  const [practice,setPractice]=useState<'free'|'ai'|'formal'>('formal')
  const [phase, setPhase] = useState<'setup' | 'running' | 'summary'>('setup');
  const [stations, setStations] = useState<ActiveStationItem[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [remainingSec, setRemainingSec] = useState(30);
  const [paused, setPaused] = useState(false);
  const [preview, setStationImgUrl] = useState<{blob:Blob;url:string} | null>(null);
  const [subInputs, setSubInputs] = useState<Record<string, string>>({});
  const [subClickCoords, setSubClickCoords] = useState<Record<string, { u: number; v: number }>>({});
  const [activeSubQuestionId, setActiveSubQuestionId] = useState<string | null>(null);
  const [confidence, setConfidence] = useState<1 | 2 | 3>(2);
  const [results, setResults] = useState<StationAnswerRecord[]>([]);
  const stationStartMsRef = useRef<number>(Date.now());
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [manualSandbox,setSandbox]=useState(false)
  const [legacyRound,setLegacyRound]=useState(false)
  const sandbox=legacyRound||manualSandbox
  const [single,setSingle]=useState(false)
  const [cross,setCross]=useState(false)
  const [structure,choose]=useState('')
  const [wrongOnly,filterErrors]=useState(false)
  const [zoom,setZoom]=useState(1)
  const [wide,full]=useState(false)
  const [failed,setFailed]=useState(0)
  const screen=useRef<HTMLDivElement>(null)
  const advanceLock=useRef(false)
  const examWrites=useRef<Array<{attempt:LabPracticeAttempt;specimen:LabSlideSpecimen}>>([])
  const latest=useRef<()=>void>(()=>{})
  const showWide=async()=>{
    if(wide){
      if(document.fullscreenElement===screen.current&&screen.current)await document.exitFullscreen().catch(()=>{})
      full(false)
    }else{
      full(true)
      try{await screen.current?.requestFullscreen?.()}catch{/* Fixed viewport fallback */}
    }
  }
  useEffect(()=>{
    if(!wide)return
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape')full(false)}
    const exit=()=>{if(!document.fullscreenElement)full(false)}
    document.addEventListener('keydown',escape)
    document.addEventListener('fullscreenchange',exit)
    return ()=>{document.removeEventListener('keydown',escape);document.removeEventListener('fullscreenchange',exit)}
  },[wide])
  const specMap = useMemo(() => new Map(specimens.map((s) => [s.id, s])), [specimens]);

  // Build eligible question pool according to drillMode
  const legacyPool = useMemo(()=>extendedPoints.flatMap(pt=>{
    const spec=specMap.get(pt.specimenId)
    if(!spec||spec.courseId!==courseConfig.id||!legacyPracticePoints(spec,[pt]).length||
       (selectedScopeId!=='all'&&spec.examScopeId!==selectedScopeId)||
       (selectedTopics&&(!selectedTopics.length||!matchesTopic(selectedTopics,assignedUnit(pt.topic,spec.unitName)))))return []
    if(practiceFocus==='unseen_only'&&!isUnseenTransferSpecimen(spec,priorAttempts))return []
    if(practiceFocus==='wrong_only'&&!priorAttempts.some(a=>a.specimenId===spec.id&&a.outcome!=='correct'))return []
    if(practiceFocus==='confusable_only'&&!spec.differentialPoints?.trim()&&!pt.differentialPoints?.trim())return []
    return [buildStationFromExtendedPoint(pt,spec,false)]
  }),[extendedPoints,specMap,courseConfig.id,selectedScopeId,selectedTopics,practiceFocus,priorAttempts])
  const legacyImages=[...new Set(legacyPool.map(item=>item.specimen.id))]
  const { eligiblePool:basePool, blockedReasons } = useMemo(() => stationPool({
    questions,extendedPoints,specMap,courseConfig:{id:courseConfig.id},drillMode,selectedScopeId,selectedTopics,single,cross,practiceFocus,priorAttempts
  }), [cross,questions, extendedPoints, specMap, selectedScopeId, selectedTopics, single, drillMode, practiceFocus, priorAttempts, courseConfig.id]);
  const groups=useMemo(()=>independentGroups(basePool.filter(item=>!item.isReverseLocate)),[basePool])
  const target=groups.has(structure)?structure:[...groups.keys()][0]||''
  const eligiblePool=cross?groups.get(target)||[]:basePool
  const universe=useMemo(()=>specimens.filter(s=>s.courseId===courseConfig.id&&practiceImage(s)&&(selectedScopeId==='all'||s.examScopeId===selectedScopeId))
    .filter(s=>practiceFocus==='all'||(practiceFocus==='unseen_only'?isUnseenTransferSpecimen(s,priorAttempts):practiceFocus==='wrong_only'?priorAttempts.some(a=>a.specimenId===s.id&&a.outcome!=='correct'):!!s.differentialPoints?.trim()||extendedPoints.some(p=>p.specimenId===s.id&&p.differentialPoints?.trim())))
    ,[specimens,courseConfig.id,selectedScopeId,practiceFocus,priorAttempts,extendedPoints])
  const unitPool=useMemo(()=>selectedTopics===null&&scanAll?universe.map(s=>({s,inferred:false})):selectedTopics?.length?unitImages(specimens,courseConfig.id,selectedScopeId,selectedTopics,questions,extendedPoints)
    .filter(({s})=>{
      if(practiceFocus==='unseen_only')return isUnseenTransferSpecimen(s,priorAttempts)
      if(practiceFocus==='wrong_only')return priorAttempts.some(a=>a.specimenId===s.id&&a.outcome!=='correct')
      if(practiceFocus==='confusable_only')return !!s.differentialPoints?.trim()||extendedPoints.some(p=>p.specimenId===s.id&&p.differentialPoints?.trim())
      return true
    }):[],[scanAll,universe,specimens,courseConfig.id,selectedScopeId,selectedTopics,questions,extendedPoints,practiceFocus,priorAttempts])
  const pinCount=useMemo(()=>selectedTopics?.length&&!eligiblePool.length&&drillMode!=='verified_pins'?stationPool({
    questions,extendedPoints,specMap,courseConfig:{id:courseConfig.id},drillMode:'verified_pins',selectedScopeId,selectedTopics,single,cross:false,practiceFocus,priorAttempts
  }).eligiblePool.length:0,[eligiblePool.length,questions,extendedPoints,specMap,courseConfig.id,selectedScopeId,selectedTopics,single,practiceFocus,priorAttempts,drillMode])
  const alternateCount=useMemo(()=>selectedTopics?.length&&!eligiblePool.length?stationPool({
    questions,extendedPoints,specMap,courseConfig:{id:courseConfig.id},drillMode:'mixed_bidirectional',selectedScopeId,selectedTopics,single,cross:false,practiceFocus,priorAttempts
  }).eligiblePool.length:0,[eligiblePool.length,questions,extendedPoints,specMap,courseConfig.id,selectedScopeId,selectedTopics,single,practiceFocus,priorAttempts])
  const activeStation = stations[currentIdx];

  // Ensure activeSubQuestionId always points to a valid sub-question on station change
  useEffect(() => {
    if (phase === 'running' && activeStation) {
      setActiveSubQuestionId(activeStation.question.subQuestions[0]?.id ?? null);
    }
  }, [phase, currentIdx, activeStation?.question.id]);

  const [sealed,setSealed]=useState<Blob[]>([])
  const [auditNote,auditMessage]=useState('')
  const starting=useRef(false)
  // One URL per active raster. Consecutive stations may point to the same
  // blob. Invalidate the old preview on exit before another run can reuse it.
  const activeRaster=phase==='running'?sealed[currentIdx]:undefined
  const stationImgUrl=activeRaster&&preview?.blob===activeRaster?preview.url:null
  useEffect(() => {
    if(!activeRaster){setStationImgUrl(null);return}
    const url=URL.createObjectURL(activeRaster)
    setStationImgUrl({blob:activeRaster,url})
    return ()=>URL.revokeObjectURL(url)
  }, [activeRaster]);

  useEffect(()=>{
    advanceLock.current=false
    setZoom(1)
    if(phase!=='running')full(false)
  },[currentIdx,phase])
  useEffect(()=>{
    if(phase!=='running'||paused||secondsPerStation<=0)return
    const id=window.setInterval(()=>setRemainingSec(sec=>Math.max(0,sec-1)),1000)
    return ()=>window.clearInterval(id)
  },[phase,paused,currentIdx,secondsPerStation])

  const began=useRef(false)
  useEffect(()=>{
    if(startVerified&&!began.current&&drillMode==='verified_pins'&&eligiblePool.length){
      began.current=true
      void handleStartExam()
    }
  },[startVerified,drillMode,eligiblePool])
  async function startUnits(ready:LabSlideSpecimen[],others:LabSlideSpecimen[]){
    if(starting.current||stationCount<2)return
    starting.current=true
    setBuilding(true)
    const frames=new Map<string,Blob>()
    const wanted=others.length?Math.min(Math.floor(stationCount/2),ready.length):stationCount
    const collect=async(list:LabSlideSpecimen[],limit:number)=>{
      const found:LabSlideSpecimen[]=[]
      const groups=new Set<string>()
      let pos=0
      while(pos<list.length&&found.length<limit){
        auditMessage('正在核對圖版與遮字 · 已備妥 '+frames.size+' 張')
        const batch=list.slice(pos,pos+Math.min(3,limit-found.length))
        pos+=batch.length
        const images=await Promise.all(batch.map(s=>unitRaster(s,{questions,points:extendedPoints}).catch(()=>undefined)))
        for(const [j,s] of batch.entries()){
          const blob=images[j],id=s.originImageGroupId||s.sha256
          if(!blob||groups.has(id))continue
          frames.set(s.id,blob);groups.add(id);found.push(s)
        }
      }
      return found
    }
    try{
      const candidates=others.length?chooseRound(ready,ready.length,true):balanced(ready,ready.length)
      const targets=await collect(candidates,wanted)
      const grouped=new Set(targets.map(s=>s.originImageGroupId||s.sha256))
      const distractors=await collect(chooseRound(others,others.length,true).filter(s=>!grouped.has(s.originImageGroupId||s.sha256)),targets.length)
      const n=Math.min(targets.length,distractors.length)
      const chosen=others.length?chooseRound([...targets.slice(0,n),...distractors.slice(0,n)],n*2,true):chooseRound(targets,targets.length,true)
      const options=unitChoices(chosen)
      if(options.length<2){auditMessage('沒有兩個通過檢查的不同單元，請擴大範圍。');return}
      const items:ActiveStationItem[]=chosen.map(s=>({
        specimen:s,isReverseLocate:false,unitOptions:options,
        question:{id:'unit_'+s.id,specimenId:s.id,courseId:s.courseId,unitName:unitKey(s),questionType:'identify_tissue',
          imageVersionHash:s.sha256,createdAt:s.createdAt,updatedAt:s.updatedAt,
          subQuestions:[{id:'unit_'+s.id,promptZh:'依圖庫分類，這張實驗圖屬於哪個單元？',
            acceptedAnswers:[unitKey(s)],verifiedByUser:false,explanation:'依出題時的圖庫單元計分，不代表個別構造已核答。'}]}
      }))
      setMode('ospe_exam');setLegacyRound(false);setFailed(0);filterErrors(false)
      setSealed(chosen.map(s=>frames.get(s.id)!));auditMessage('');examWrites.current=[]
      setStations(items);setCurrentIdx(0);setRemainingSec(secondsPerStation);setPaused(false)
      setSubInputs({});setSubClickCoords({});setActiveSubQuestionId(items[0].question.subQuestions[0].id)
      setConfidence(2);setResults([]);stationStartMsRef.current=Date.now();setPhase('running')
      window.scrollTo(0,0)
    }finally{starting.current=false;setBuilding(false)}
  }
  const handleStartExam = async (again?:ActiveStationItem,legacy=false) => {
    const source=again?[again]:legacy?legacyPool:eligiblePool
    if (!source.length) return
    setLegacyRound(legacy)
    const pool=source.map(a=>a.extendedPoint?
      buildStationFromExtendedPoint(a.extendedPoint,a.specimen,a.isReverseLocate):a)
    filterErrors(false)
    setFailed(0)
    if (randomizeOrder) {
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
    }
    const dispersed = spreadSameSpecimenStations(pool);
    const chosen = dispersed.slice(0, Math.min(stationCount, dispersed.length));
    if(starting.current)return
    starting.current=true
    const baked:Blob[]=[]
    try{
     for(const x of chosen){
      auditMessage('檢查遮字與箭尖 '+(baked.length+1)+' / '+chosen.length)
      baked.push(await seal(x.specimen,x.extendedPoint?.points||x.question.subQuestions.flatMap(q=>q.locationSpots||[])))
     }
    }catch(e){auditMessage('未開卷 · '+(e as Error).message+'。請回圖庫修正後重測或改自由練習。');return}
    finally{starting.current=false}
    setSealed(baked);auditMessage('')
    examWrites.current=[]
    setStations(chosen);
    setCurrentIdx(0);
    setRemainingSec(secondsPerStation);
    setPaused(false);
    setSubInputs({});
    setSubClickCoords({});
    setActiveSubQuestionId(chosen[0]?.question.subQuestions[0]?.id ?? null);
    setConfidence(2);
    setResults([]);
    stationStartMsRef.current = Date.now();
    setPhase('running');
  };

  const handleCommitAndAdvance = async (timedOut: boolean) => {
    const st = stations[currentIdx];
    if (!st||advanceLock.current)return
    advanceLock.current=true
    if (soundEnabled) playStationBeep();

    const elapsedMs = Math.max(500, Date.now() - stationStartMsRef.current);
    const stationRecords: StationAnswerRecord[] = [];
    const unseen = isUnseenTransferSpecimen(st.specimen, priorAttempts)&&!results.some(r=>r.station.specimen.originImageGroupId===st.specimen.originImageGroupId||r.station.specimen.sha256===st.specimen.sha256);

    for (const sq of st.question.subQuestions) {
      let outcome: LabPracticeAttempt['outcome'];
      let needsManualReview = false;
      let selfEvalNote: string | undefined;
      let userText = (subInputs[sq.id] ?? '').trim();

      if (st.isReverseLocate || st.question.questionType === 'click_target_structure') {
        const clickPt = subClickCoords[sq.id];
        if (!clickPt) {
          outcome = timedOut ? 'timeout' : 'blank';
          userText = '（未點選座標）';
        } else {
          const evalRes = evaluateReverseLocateClick(
            clickPt.u,
            clickPt.v,
            sq.acceptedRegions?.filter(validRegion),
            validBox(sq.targetBox)?sq.targetBox:undefined
          );
          userText = `座標 (${(clickPt.u * 100).toFixed(0)}%, ${(clickPt.v * 100).toFixed(0)}%)`;
          if (!evalRes.autoGradable) {
            // NEVER auto-mark wrong when no confirmed hit region exists!
            outcome = 'partial';
            needsManualReview = true;
            selfEvalNote = evalRes.reason;
          } else {
            outcome = evalRes.outcome === 'correct' ? 'correct' : 'incorrect';
          }
        }
      } else {
        const graded = st.unitOptions?{outcome:!userText?'blank' as const:userText===sq.acceptedAnswers[0]?'correct' as const:'incorrect' as const,needsManualReview:false}:gradeOspeTextAnswer(userText, sq.acceptedAnswers);
        outcome = graded.outcome === 'blank' && timedOut ? 'timeout' : graded.outcome;
        needsManualReview = graded.needsManualReview;
      }

      const rec: StationAnswerRecord = {
        station: st,click:subClickCoords[sq.id],
        questionId: st.question.id,
        specimenId: st.specimen.id,
        subQuestionId: sq.id,
        promptZh: sq.promptZh,
        userAnswer: userText,
        expectedAnswers: sq.acceptedAnswers,
        outcome,
        needsManualReview,
        selfEvalNote,
        confidence,
        durationMs: elapsedMs,
        timedOut,
        explanation: sq.explanation,
        originLabel: st.stationOrigin ? SPOTTER_ORIGIN_LABELS[st.stationOrigin]+(st.extendedPoint?' · 已核對':'') : undefined,
      };
      stationRecords.push(rec);

      const attempt: LabPracticeAttempt = {
        id: `ospe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        specimenId: st.specimen.id,
        originImageGroupId: st.specimen.originImageGroupId,
        structureKey: st.unitOptions?st.specimen.courseId+'::unit::'+sq.acceptedAnswers[0]:st.extendedPoint
          ? `${st.specimen.courseId}::${st.extendedPoint.nameEn || st.extendedPoint.nameZh || st.extendedPoint.id}`
          : `${st.specimen.courseId}::${st.specimen.nameEn || st.specimen.nameZh || st.specimen.id}`,
        questionId: st.question.id,
        extendedSpotterPointId: st.extendedPoint?.id,
        reviewSnapshot:snapshotOf(rec),
        courseId: st.specimen.courseId,
        unitName: st.extendedPoint?.topic || sq.topic || st.specimen.unitName,
        mode,
        drillMode:st.unitOptions?undefined:drillMode,
        assessmentKind:
          mode === 'ospe_exam'
            ? 'formal_ospe'
            : st.isReverseLocate
              ? 'reverse_locate'
              : 'naming',
        origin: st.stationOrigin,
        isUnseenImage: unseen&&stationRecords.length===1,
        userAnswer: userText,
        expectedAnswer: sq.acceptedAnswers[0] ?? st.specimen.nameZh ?? '',
        confusedWithLabel: outcome === 'incorrect' ? userText : undefined,
        outcome,
        needsManualReview,
        confidence,
        usedHintsCount: 0,
        durationMs: elapsedMs,
        createdAt: new Date().toISOString(),
      };
      examWrites.current.push({attempt,specimen:st.specimen})
    }
    // Keep answers out of history, SRS and wrong-review screens until the mock is submitted.
    if(mode!=='ospe_exam'||currentIdx+1>=stations.length){
      for(const item of examWrites.current.splice(0)){
        try{await recordIfLearning(sandbox,a=>onRecordAttempt(a,item.specimen),item.attempt)}
        catch{setFailed(n=>n+1)}
      }
    }

    setResults((prev) => [...prev, ...stationRecords]);
    setSubInputs({});
    setSubClickCoords({});
    setConfidence(2);

    if (currentIdx + 1 >= stations.length) {
      setPhase('summary');
    } else {
      setCurrentIdx((i) => i + 1);
      setRemainingSec(secondsPerStation);
      stationStartMsRef.current = Date.now();
    }
  };
  useEffect(()=>{latest.current=()=>void handleCommitAndAdvance(true)})
  useEffect(()=>{
    if(phase==='running'&&!paused&&remainingSec===0&&secondsPerStation>0)latest.current()
  },[phase,paused,remainingSec,secondsPerStation,currentIdx])
  if(building)return <div className="card" role="status">{auditNote||'正在準備跨單元辨識…'}</div>
  if(phase==='setup'&&unitRound.length)return <SlidePractice fromGallery unitLimit={secondsPerStation} mode="free"
    specimens={unitRound} questions={questions} points={extendedPoints} inventory={inventory} answerSheet={practiceKey} exit={()=>startUnit([])}/>
  if(phase==='setup'&&supportsOspe(courseConfig.id)&&practice!=='formal'){
    return <SlidePractice points={extendedPoints} inventory={inventory} mode={practice} specimens={specimens} questions={questions} answerSheet={practiceKey} exit={()=>setPractice('formal')}/>
  }
  if (phase === 'setup') {
    return (
      <div className="card stack-md">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h2 className="section-title" style={{ margin: 0 }}>
              OSPE 模擬跑台系統 — {courseConfig.titleZh}
            </h2>
            <div className="small muted">
              正式模擬考嚴格防答案洩漏（不顯示檔名、網址、教材標題與原圖預設說明），可用已核對針點、原題、同圖換構造、反向定位與混合練習。
            </div>
          </div>
          <span className={`badge ${eligiblePool.length > 0 ? 'badge-ok' : 'badge-warn'}`}>
            {DRILL_MODE_LABELS[drillMode]} · 可計分 {eligiblePool.length} 站
          </span>
        {(() => {
          const diagMode =
            drillMode === 'reverse_locate'
              ? 'click_structure_by_name'
              : drillMode === 'same_image_alt_structure'
                ? 'same_image_switch_structure'
                : 'verified_pin';
          const diag = diagnoseOspeZeroQuestions(
            specimens.map((s) => {
              const pts = eligiblePoints(s, extendedPoints);
              return {
                id: s.id,
                hasReadableBlob: Boolean(s.imageBlob),
                isReferenceOnly: Boolean(s.isReferenceOnly) || s.imageAssetRole === 'answer_sheet' || s.imageAssetRole === 'frequency_table' || s.imageAssetRole === 'past_exam_screenshot',
                inSelectedScope: !selectedTopics?.length || matchesTopic(selectedTopics, s.unitName),
                verificationStatus: s.verificationStatus,
                verifiedPinCount: pts.length,
                verifiedRegionCount: pts.filter((p) => Boolean(p.acceptedRegions?.some(validRegion))).length,
              };
            }),
            diagMode,
            stationCount
          );
          const distinctStructures = new Set(
            eligiblePool.map((x) => {
              const q = x.question as { id: string; structureId?: string; canonicalName?: string; acceptedNames?: string[]; prompt?: string };
              return (
                q.structureId?.trim().toLowerCase() ||
                q.canonicalName?.trim().toLowerCase() ||
                q.acceptedNames?.[0]?.trim().toLowerCase() ||
                q.id
              );
            })
          ).size;
          const uniqueBlocked = [...new Set(blockedReasons)];
          const firstBlock =
            eligiblePool.length === 0
              ? uniqueBlocked[0] ?? diag.firstBlockingStage
              : eligiblePool.length < stationCount
                ? uniqueBlocked[0] ?? diag.firstBlockingStage
                : null;
          return (
            <details id="ospe-zero-diagnosis" className="card-subtle small" style={{ marginTop: 8, width: '100%' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
                為什麼沒有題目？（正式可抽 {eligiblePool.length} 站／需求 {stationCount} 站 · 原圖 {specimens.length} 張 · 相異構造 {distinctStructures} 個）
              </summary>
              <div className="stack-xs" style={{ marginTop: 6 }}>
                {firstBlock && (
                  <div className="badge badge-warn">第一個阻斷點：{firstBlock}</div>
                )}
                {uniqueBlocked.length > 0 && (
                  <div className="muted">排除原因：{uniqueBlocked.slice(0, 6).join('；')}</div>
                )}
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {diag.stages.map((st) => (
                    <li key={st.key}>
                      <strong>{st.label}</strong>：通過 {st.passed}、排除 {st.excluded}
                      {st.excluded > 0 && st.remediationHint ? `（建議：${st.remediationHint}）` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          );
        })()}
        </div>
        {selectedTopics===null&&!scanAll&&universe.length>0&&<button className="btn" onClick={()=>requestAll(true)}>檢查本範圍全部 {universe.length} 張 · 開啟單元辨識計分</button>}
        {auditNote&&<small role="status">{auditNote}</small>}
        {!!unitPool.length&&<UnitDeck other={distinctUnits(universe)} sandbox={sandbox} exam={startUnits} items={unitPool} count={stationCount} random={randomizeOrder}
          start={startUnit} review={reviewSlide} questions={questions} points={extendedPoints} topics={selectedTopics||[]}/>}
        {courseConfig.id==='histology'&&<VisionBenchmark specimens={specimens} points={extendedPoints}/>}
        {!!legacyPool.length&&<div className="card-subtle stack-sm">
          <div className="row" style={{gap:8,flexWrap:'wrap'}}>
            <button className="btn btn-primary" id="btn-legacy-round" onClick={()=>handleStartExam(undefined,true)}>
              開始舊版針點自測 · {Math.min(stationCount,legacyPool.length)} 站
            </button>
            {reviewSlide&&legacyImages.map((id,i)=><button className="btn btn-sm" key={id}
              onClick={()=>reviewSlide(id)}>複核第 {i+1} 張</button>)}
          </div>
          <small>有 {legacyPool.length} 個針點已核對答案和遮罩，但缺少新版原圖與舊箭頭檢查。自測保留原遮罩，僅顯示本輪結果，不寫入成績。正式計分前請逐圖檢查並儲存核對。</small>
        </div>}
        {supportsOspe(courseConfig.id)&&<div className="card-subtle stack-sm">
          <div className="row" style={{flexWrap:'wrap',gap:8}}>
            <button className="btn" onClick={()=>setPractice('free')}>AI 自由練習 · 全圖庫</button>
            <button className="btn" onClick={()=>setPractice('ai')}>AI 模擬（待核對）</button>
            <span className="badge badge-navy">目前 · 正式題庫</span>
          </div>
          <small>圖庫有 {specimens.filter(practiceImage).length} 張可讀圖片。未核對切片可直接自由練習，不計分。</small>
          {!eligiblePool.length&&<div role="status">
            {drillMode==='original_exam'&&!questions.length?'此科尚未建立原題。':'目前針點／原題模式沒有合格題目，另可查看上方單元辨識。'}
            {drillMode!=='verified_pins'&&<button className="btn btn-sm" onClick={()=>{setCross(false);setDrillMode('verified_pins')}}>改用已核對針點</button>}
            <button className="btn btn-sm" onClick={()=>{setCross(false);setSelectedScopeId('all');setSelectedTopics(null);setPracticeFocus('all');setSingle(false)}}>清除出題篩選</button>
          </div>}
        </div>}
        <label className="card-subtle"><input type="checkbox" checked={sandbox} onChange={e=>setSandbox(e.target.checked)}/>
          測試模式 · 本輪不寫入成績、錯題、已見圖片或複習排程（含空白、超時）
        </label>
        <label><input type="checkbox" checked={single} onChange={e=>setSingle(e.target.checked)}/>原題也採單針出題（限具核對座標的題目，反向題隱藏目標）</label>
        {/* 4 Drill Modes Selector */}
        <div className="card-subtle stack-xs small">
          <strong>練習／出題模式（同圖換考點 &amp; 雙向辨識）</strong>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {(
              [
                'verified_pins',
                'original_exam',
                'same_image_alt_structure',
                'reverse_locate',
                'mixed_bidirectional',
              ] as OspePracticeDrillMode[]
            ).map((dm) => (
              <button
                key={dm}
                className={'btn btn-sm '+(!cross&&drillMode===dm?'btn-primary':'')}
                onClick={() => {setCross(false);setDrillMode(dm)}}
              >
                {DRILL_MODE_LABELS[dm]}
              </button>
            ))}
            <button className={'btn btn-sm '+(cross?'btn-primary':'')} onClick={()=>{setDrillMode('same_image_alt_structure');setCross(true)}}>同構造換玻片</button>
            {cross&&(groups.size?<label>構造 <select value={target} onChange={e=>choose(e.target.value)}>
              {[...groups].map(([k,g])=><option value={k} key={k}>{k} · {g.length} 張</option>)}
            </select></label>:<span>此範圍需要同名構造位於至少兩個已核對的不同原圖群組。相同底圖與同組裁切只算一次。</span>)}
          </div>
          <div className="muted">
            {drillMode === 'verified_pins' && '每個符合遮罩與座標檢查的已核對針點都能單獨出題，不需另建原題或第二個構造。'}
            {drillMode === 'original_exam' && '使用已核對之正式 OSPE 原題與多小題考題。'}
            {!cross&&drillMode==='same_image_alt_structure'&&'在同一張真實切片上抽選已核對的構造，每站只顯示一個針點。'}
            {drillMode === 'mixed_bidirectional' && '混合原題、同圖換構造與反向定位，並自動分散同張切片避免連續出現。'}
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', paddingTop: 4 }}>
            <span className="muted">強化篩選：</span>
            {(
              [
                ['all', '全部合格題'],
                ['unseen_only', '陌生圖片辨識'],
                ['wrong_only', '個人錯題強化跑台'],
                ['confusable_only', '易混淆構造比較'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                className={`btn btn-sm ${practiceFocus === k ? 'btn-primary' : ''}`}
                onClick={() => setPracticeFocus(k)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid-2 small">
          <div className="card-subtle stack-sm">
            <strong>1. 考試模式與換站計時</strong>
            <div className="row" style={{ gap: 8 }}>
              <label className="row" style={{ gap: 4 }}>
                <input
                  type="radio"
                  checked={mode === 'ospe_practice'}
                  onChange={() => setMode('ospe_practice')}
                />
                練習模式（可暫停）
              </label>
              <label className="row" style={{ gap: 4 }}>
                <input
                  type="radio"
                  checked={mode === 'ospe_exam'}
                  onChange={() => setMode('ospe_exam')}
                />
                正式模擬考（不可返回，結束統一公布答案）
              </label>
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span>每站秒數：</span>
              {[20, 30, 60, 0].map((s) => (
                <button
                  key={s}
                  className={`btn btn-sm ${secondsPerStation === s ? 'btn-primary' : ''}`}
                  onClick={() => {
                    setSecondsPerStation(s);
                    setCustomSeconds(String(s));
                  }}
                >
                  {s === 0 ? '不限時' : `${s}s`}
                </button>
              ))}
              <input
                className="input"
                type="number"
                min={0}
                max={300}
                style={{ width: 72 }}
                value={customSeconds}
                onChange={(e) => {
                  setCustomSeconds(e.target.value);
                  const n = Number(e.target.value);
                  if (n === 0 || (n >= 5 && n <= 300)) setSecondsPerStation(n);
                }}
              />
            </div>
          </div>

          <div className="card-subtle stack-sm">
            <strong>2. 站數、範圍與音效</strong>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span>站數：</span>
              {[10, 20, 30, 50].map((n) => (
                <button
                  key={n}
                  className={`btn btn-sm ${stationCount === n ? 'btn-primary' : ''}`}
                  onClick={() => {
                    setStationCount(n);
                    setCustomStations(String(n));
                  }}
                >
                  {n} 站
                </button>
              ))}
              <input
                className="input"
                type="number"
                min={1}
                max={100}
                style={{ width: 72 }}
                value={customStations}
                onChange={(e) => {
                  setCustomStations(e.target.value);
                  const n = Number(e.target.value);
                  if (n >= 1 && n <= 100) setStationCount(n);
                }}
              />
            </div>
            <fieldset className="stack-sm" style={{border:'1px solid var(--border)',borderRadius:12,minWidth:0}}>
              <legend>針指範圍 · 可複選</legend>
              <div className="row" style={{flexWrap:'wrap',gap:12}}>
                <button className="btn btn-sm" onClick={()=>setSelectedTopics(null)}>不限單元</button>
                {courseConfig.id==='histology' && <button className="btn btn-sm" onClick={()=>setSelectedTopics(['消化道','心臟'])}>消化道＋心臟</button>}
                {topics.map(t=><label key={t}><input type="checkbox" checked={selectedTopics?.includes(t)??false}
                  onChange={e=>setSelectedTopics(e.currentTarget.checked?[...(selectedTopics??[]),t]:(selectedTopics??[]).filter(x=>x!==t))}/> {t}</label>)}
              </div>
              <small aria-live="polite">{selectedTopics===null?'不限單元，沿用原始題庫。':!selectedTopics.length?'請勾選至少一個單元或按不限單元。':
                selectedTopics.join('、')+' · 圖片自測候選 '+unitPool.length+' 張 · '+DRILL_MODE_LABELS[drillMode]+'可計分 '+eligiblePool.length+' 站'}</small>
              {!!selectedTopics?.length&&<div className="stack-sm">
                {!!pinCount&&<button className="btn" onClick={()=>{setCross(false);setDrillMode('verified_pins')}}>改用已核對針點 · 可計分 {pinCount} 站</button>}
                {!!alternateCount&&<button className="btn" onClick={()=>{setCross(false);setDrillMode('mixed_bidirectional')}}>改用混合練習 · 可計分 {alternateCount} 站</button>}
                {courseConfig.id==='histology'&&selectedTopics.includes('軟骨與骨')&&<details><summary>軟骨與骨 · 立即看圖辨認（教學示意題）</summary><PairQuiz/></details>}
                {!!unitPool.length?<><button className="btn btn-primary" onClick={()=>document.getElementById('unit-deck')?.scrollIntoView({block:'center'})}>查看可自測張數與開始練習</button>
                  {reviewSlide&&<button className="btn btn-sm" onClick={()=>reviewSlide(unitPool[0].s.id)}>到圖庫核對首張圖片</button>}</>:
                  <small>目前的單元、範圍與練習條件下找不到相符圖片。可清除篩選，或到切片圖庫批次指定單元。</small>}
                {classifySlides&&selectedTopics.length===1&&<button className="btn btn-sm" onClick={()=>classifySlides(selectedTopics[0])}>到圖庫勾選圖片並指定「{selectedTopics[0]}」</button>}
                {!eligiblePool.length&&!alternateCount&&!pinCount&&<small>針點計分須有符合範圍的已核對考點、有效座標及安全圖面。自測不會變更核對狀態。</small>}
              </div>}
            </fieldset>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <select
                className="select"
                style={{ width: 200 }}
                value={selectedScopeId}
                onChange={(e) => setSelectedScopeId(e.target.value)}
              >
                <option value="all">全部考試範圍</option>
                {courseConfig.examScopes.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.name}
                  </option>
                ))}
              </select>
              <label className="row" style={{ gap: 4 }}>
                <input
                  type="checkbox"
                  checked={randomizeOrder}
                  onChange={(e) => setRandomizeOrder(e.target.checked)}
                />
                隨機排序並分散同圖
              </label>
              <label className="row" style={{ gap: 4 }}>
                <input
                  type="checkbox"
                  checked={soundEnabled}
                  onChange={(e) => setSoundEnabled(e.target.checked)}
                />
                換站提示音
              </label>
            </div>
          </div>
        </div>

        {blockedReasons.length > 0 && (
          <div className="notice-banner notice-warn small">
            <ShieldAlert size={14} style={{ verticalAlign: 'middle' }} /> 有 {blockedReasons.length}{' '}
            筆題目或延伸考點未納入跑台。
            <details><summary>查看未納入原因（可能顯示構造名稱）</summary>
             {blockedReasons.map((reason,i)=><div key={i}>{reason}</div>)}
            </details>
          </div>
        )}

        <div>
          {auditNote&&<p role="status">{auditNote}</p>}
          <button
            id="btn-start-ospe-run"
            className="btn btn-primary"
            disabled={eligiblePool.length === 0}
            onClick={()=>handleStartExam()}
          >
            <Play size={15} /> 開始 OSPE {DRILL_MODE_LABELS[drillMode]}（
            {Math.min(stationCount, eligiblePool.length)} 站 ·{' '}
            {secondsPerStation === 0 ? '不限時' : `每站 ${secondsPerStation} 秒`}）
          </button>
        </div>
      </div>
    );
  }

  if (phase === 'running' && activeStation) {
    const sanitized = sanitizeSpecimenForFormalOspe(activeStation.specimen, currentIdx + 1);
    const isClickStation =
      activeStation.isReverseLocate ||
      activeStation.question.questionType === 'click_target_structure';

    return (
      <div className="card stack-md" ref={screen} style={wide?{position:'fixed',inset:0,zIndex:2147483000,overflow:'auto',maxWidth:'none',margin:0,background:'Canvas',color:'CanvasText',borderRadius:0}:undefined}>
        <div className="row" style={{gap:8,flexWrap:'wrap'}}>
          <b>{sandbox?'測試模式 · 不留紀錄':'學習紀錄開啟'}</b>
          <button className="btn btn-sm" onClick={()=>void showWide()}>{wide?'離開全螢幕':'全螢幕'}</button>
          {[1,1.5,2,3].map(x=><button key={x} className={'btn btn-sm '+(x===zoom?'btn-primary':'')} onClick={()=>setZoom(x)}>{x===1?'還原':x+'×'}</button>)}
        </div>
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className="badge badge-navy">
              第 {sanitized.stationNumber} / {stations.length} 站
            </span>
            <span className="badge">{activeStation.unitOptions?'圖庫單元辨識':legacyRound?'舊版針點自測':DRILL_MODE_LABELS[drillMode]}</span>
            <span className="badge">
              {activeStation.unitOptions?'依既有分類計分':OSPE_QUESTION_TYPE_LABELS[activeStation.question.questionType]}
            </span>
            <span className="badge">🔬 光學倍率：{sanitized.opticalMagnification}</span>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <span
              className={`badge ${
                secondsPerStation === 0
                  ? 'badge-ok'
                  : remainingSec <= 5
                    ? 'badge-danger'
                    : 'badge-ok'
              }`}
              style={{ fontSize: 15, fontFamily: 'var(--font-mono)' }}
            >
              <Clock size={14} /> {secondsPerStation === 0 ? '不限時' : `${remainingSec}s`}
            </span>
            <button className="btn btn-sm" onClick={() => setSoundEnabled((v) => !v)}>
              {soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
            </button>
            {mode === 'ospe_practice' && secondsPerStation > 0 && (
              <button className="btn btn-sm" onClick={() => setPaused((p) => !p)}>
                {paused ? (
                  <>
                    <Play size={13} /> 繼續
                  </>
                ) : (
                  <>
                    <Pause size={13} /> 暫停
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Sanitized Image Canvas with Confirmed Answer Masks, Exam Arrows & Active Extended Pin */}
        <div key={currentIdx} style={{overflow:'auto',maxHeight:wide?'66vh':'55vh',background:'#0f172a',borderRadius:8}}>
          <div style={{position:'relative',width:zoom*100+'%'}}>
            {stationImgUrl && (
              <img
                ref={imgRef}
                src={stationImgUrl}
                alt={`OSPE 第 ${sanitized.stationNumber} 站影像`}
                style={{
                  display: 'block',
                  width:'100%',height:'auto',maxHeight:'none',
                  cursor: isClickStation ? 'crosshair' : 'default',
                }}
                onClick={(e) => {
                  if (!isClickStation || !imgRef.current) return;
                  const rect = imgRef.current.getBoundingClientRect();
                  const pt = clientPointToNormalizedImageCoords({
                    clientX: e.clientX,
                    clientY: e.clientY,
                    imgRect: rect,
                    naturalWidth: imgRef.current.naturalWidth,
                    naturalHeight: imgRef.current.naturalHeight,
                  });
                  if (!pt) return;
                  const targetSqId =
                    activeSubQuestionId ?? activeStation.question.subQuestions[0]?.id;
                  if (targetSqId) {
                    setSubClickCoords((prev) => ({ ...prev, [targetSqId]: pt }));
                  }
                }}
              />
            )}
            <svg
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                pointerEvents: 'none',
              }}
            >
              {sanitized.examAnnotations.filter(a=>a.kind==='answer_mask'||(!activeStation.unitOptions&&!isClickStation&&!activeStation.extendedPoint&&!selectedTopics&&!single)).map((ann) =>
                ann.kind === 'answer_mask' ? (
                  <rect
                    key={ann.id}
                    x={ann.u * 1000}
                    y={ann.v * 1000}
                    width={(ann.w ?? 0.1) * 1000}
                    height={(ann.h ?? 0.05) * 1000}
                    fill="#0f172a"
                  />
                ) : (
                  <line
                    key={ann.id}
                    x1={ann.u * 1000}
                    y1={ann.v * 1000}
                    x2={(ann.u2 ?? ann.u) * 1000}
                    y2={(ann.v2 ?? ann.v) * 1000}
                    stroke={ann.color}
                    strokeWidth={7}
                    strokeLinecap="round"
                  />
                )
              )}

              {/* Active Extended Spotter Pin (for same_image_alt_structure mode) */}
              {activeStation.activeLocationSpot && (
                <g>
                  <circle
                    cx={activeStation.activeLocationSpot.u * 1000}
                    cy={activeStation.activeLocationSpot.v * 1000}
                    r={22}
                    fill="rgba(239, 68, 68, 0.35)"
                    stroke="#ef4444"
                    strokeWidth={6}
                  />
                  <circle
                    cx={activeStation.activeLocationSpot.u * 1000}
                    cy={activeStation.activeLocationSpot.v * 1000}
                    r={6}
                    fill="#ffffff"
                  />
                </g>
              )}

              {/* User click pins for EACH sub-question independently */}
              {isClickStation &&
                activeStation.question.subQuestions.map((sq, idx) => {
                  const pt = subClickCoords[sq.id];
                  if (!pt) return null;
                  const isActive = sq.id === activeSubQuestionId;
                  return (
                    <g key={`click_${sq.id}`}>
                      <circle
                        cx={pt.u * 1000}
                        cy={pt.v * 1000}
                        r={16}
                        fill={isActive ? '#38bdf8' : '#10b981'}
                        stroke="#ffffff"
                        strokeWidth={4}
                      />
                      <text
                        x={pt.u * 1000 + 20}
                        y={pt.v * 1000 + 7}
                        fill="#ffffff"
                        fontSize={24}
                        fontWeight={700}
                      >
                        #{idx + 1}
                      </text>
                    </g>
                  );
                })}
            </svg>
          </div>
        </div>

        {/* Sub-questions (Supports independent per-subquestion click targeting!) */}
        <div className="stack-sm">
          {activeStation.question.subQuestions.map((sq, i) => {
            const isSelected = sq.id === activeSubQuestionId;
            return (
              <div
                key={sq.id}
                className="card-subtle stack-xs"
                onClick={() => setActiveSubQuestionId(sq.id)}
                style={{
                  border:
                    isClickStation && isSelected
                      ? '2px solid var(--accent, #2563eb)'
                      : '1px solid var(--border)',
                  cursor: isClickStation ? 'pointer' : 'default',
                }}
              >
                <div className="row-between">
                  <strong className="small">
                    {sq.arrowLabel ? `[${sq.arrowLabel}] ` : `小題 ${i + 1}：`}
                    {sq.promptZh}
                  </strong>
                  {isClickStation && (
                    <span className={`badge ${isSelected ? 'badge-navy' : ''}`}>
                      <Crosshair size={11} /> {isSelected ? '目前點選目標' : '點擊切換至此小題'}
                    </span>
                  )}
                </div>
                {activeStation.unitOptions?<div className="row" style={{flexWrap:'wrap',gap:8}}>
                  {activeStation.unitOptions.map(option=><button key={option} aria-pressed={subInputs[sq.id]===option}
                    className={'btn '+(subInputs[sq.id]===option?'btn-primary':'')} onClick={()=>setSubInputs({[sq.id]:option})}>{option}</button>)}
                </div>:isClickStation ? (
                  <div className="small muted">
                    {subClickCoords[sq.id]
                      ? `已點選座標：(${(subClickCoords[sq.id].u * 100).toFixed(0)}%, ${(subClickCoords[sq.id].v * 100).toFixed(0)}%)`
                      : '請先點選此小題卡片，再點擊上方切片影像中的指定構造位置。'}
                  </div>
                ) : (
                  <input
                    className="input"
                    value={subInputs[sq.id] ?? ''}
                    onChange={(e) =>
                      setSubInputs((prev) => ({ ...prev, [sq.id]: e.target.value }))
                    }
                    placeholder="輸入中文、英文或中英混合答案..."
                  />
                )}
              </div>
            );
          })}
        </div>

        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <select
            className="select"
            style={{ width: 150 }}
            value={confidence}
            onChange={(e) => setConfidence(Number(e.target.value) as 1 | 2 | 3)}
          >
            <option value={1}>信心 1：猜測</option>
            <option value={2}>信心 2：中等</option>
            <option value={3}>信心 3：非常確定</option>
          </select>
          <button className="btn btn-primary" onClick={() => void handleCommitAndAdvance(false)}>
            {currentIdx + 1 >= stations.length ? '交卷並統一公布答案' : '送出並進入下一站 →'}
          </button>
        </div>
      </div>
    );
  }

  // Summary & Manual Review (Unified Answer Reveal after Exam Ends)
  const correctCount = results.filter((r) => (r.manualOverride ?? r.outcome) === 'correct').length;
  return (
    <div className="card stack-md">
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h2 className="section-title" style={{ margin: 0 }}>
            <CheckCircle2 size={18} style={{ verticalAlign: 'middle' }} /> OSPE 模擬跑台成績與答案揭曉
          </h2>
          <div className="small muted">
            {legacyRound?<>本輪自測 {correctCount} / {results.length} · 未寫入學習紀錄</>:sandbox?'測試完成 · 本輪不計分、不寫入學習紀錄':<>得分 {correctCount} / {results.length} ｜ {failed?'有 '+failed+' 筆紀錄或排程未完整儲存':stations[0]?.unitOptions?'已記錄單元辨識成績，未變更針點排程':'已記錄作答及複習排程'}</>}
            <label><input type="checkbox" checked={wrongOnly} onChange={e=>filterErrors(e.target.checked)}/>只看錯題、空白及待覆核</label>
          </div>
        </div>
        <button className="btn btn-sm btn-primary" onClick={() => {setLegacyRound(false);setPhase('setup')}}>
          <RotateCcw size={14} /> 重新設定跑台
        </button>
      </div>

      <div className="stack-xs">
        {results.map((r, i) => {
          const effective = r.manualOverride ?? r.outcome;
          const st=r.station,s=st.specimen,sub=st.question.subQuestions.find(x=>x.id===r.subQuestionId)!
          const again=alternatives(s,extendedPoints,st.extendedPoint?namesOf(st.extendedPoint):st.question.subQuestions.flatMap(x=>x.acceptedAnswers))
          const snap=snapshotOf(r)
          if(wrongOnly&&effective==='correct')return null
          return (
            <div key={`${r.questionId}_${r.subQuestionId}_${i}`} className="card-subtle stack-xs small">
              <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                <strong>
                  #{i + 1} {r.promptZh}
                  {r.originLabel && <span className="badge" style={{ marginLeft: 6 }}>{r.originLabel}</span>}
                </strong>
                <span
                  className={`badge ${
                    effective === 'correct'
                      ? 'badge-ok'
                      : effective === 'partial'
                        ? 'badge-warn'
                        : 'badge-danger'
                  }`}
                >
                  {effective === 'correct'
                    ? '正確'
                    : effective === 'partial'
                      ? '待自評／人工覆核'
                      : r.timedOut
                        ? '超時'
                        : effective === 'blank'
                          ? '空白'
                          : '錯誤'}
                </span>
              </div>
              <div>
                你的作答：<code>{r.userAnswer || '（空白）'}</code> ｜ 標準答案：
                <strong>{r.expectedAnswers.join(' / ')}</strong> ｜ 耗時：
                {(r.durationMs / 1000).toFixed(1)}s
              </div>
              {r.selfEvalNote && <div className="notice-banner notice-warn small">{r.selfEvalNote}</div>}
              <StationReview s={s} r={snap}/>
              {st.unitOptions?<p>{sub.explanation}</p>:<ExplanationCard jump={jump} lesson={stationLesson(s,st.question,sub,st.extendedPoint,snap,r.userAnswer)}/>} 
              {!legacyRound&&again.length?<button className="btn btn-sm" onClick={()=>{setDrillMode('same_image_alt_structure');handleStartExam(buildStationFromExtendedPoint(again[0],s,false))}}>再考同圖其他位置</button>:
               <small>略過換題 · 同圖沒有另一個已核對且可安全出題的構造。</small>}
              {(r.needsManualReview || r.outcome === 'partial' || r.outcome === 'incorrect') && (
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <span className="muted">同義詞申覆／自評（本輪顯示，不覆寫紀錄）：</span>
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      setResults((prev) =>
                        prev.map((item, idx) =>
                          idx === i ? { ...item, manualOverride: 'correct' } : item
                        )
                      )
                    }
                  >
                    答對且能解釋
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      setResults((prev) =>
                        prev.map((item, idx) =>
                          idx === i ? { ...item, manualOverride: 'incorrect' } : item
                        )
                      )
                    }
                  >
                    需要複習
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
