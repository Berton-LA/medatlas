import { allowedSub, HISTO_TOPICS, matchesTopic, validPin, validRegion } from '../engines/ospeScope';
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

interface Props {
  courseConfig: LabCourseConfig;
  specimens: LabSlideSpecimen[];
  questions: LabOspeQuestion[];
  extendedPoints?: LabExtendedSpotterPoint[];
  priorAttempts: LabPracticeAttempt[];
  onRecordAttempt: (attempt: LabPracticeAttempt, specimen: LabSlideSpecimen) => Promise<void>;
}

interface ActiveStationItem {
  question: LabOspeQuestion;
  specimen: LabSlideSpecimen;
  extendedPoint?: LabExtendedSpotterPoint;
  activeLocationSpot?: { id: string; u: number; v: number; label?: string };
  stationOrigin?: LabSpotterOrigin;
  isReverseLocate: boolean;
}

interface StationAnswerRecord {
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

const DRILL_MODE_LABELS: Record<OspePracticeDrillMode, string> = {
  original_exam: '原題模式',
  same_image_alt_structure: '同圖換構造',
  reverse_locate: '反向定位',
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
          ? `請在切片影像上點選「${displayName}」所在位置`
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

export const LabOspeSimulator: React.FC<Props> = ({
  courseConfig,
  specimens,
  questions,
  extendedPoints = [],
  priorAttempts,
  onRecordAttempt,
}) => {
  // Configurable OSPE parameters
  const [mode, setMode] = useState<'ospe_practice' | 'ospe_exam'>('ospe_practice');
  const [drillMode, setDrillMode] = useState<OspePracticeDrillMode>('original_exam');
  const [secondsPerStation, setSecondsPerStation] = useState<number>(30); // 0 = unlimited
  const [customSeconds, setCustomSeconds] = useState<string>('30');
  const [stationCount, setStationCount] = useState<number>(10);
  const [customStations, setCustomStations] = useState<string>('10');
  const [selectedTopics,setSelectedTopics]=useState<string[]|null>(null);
  const topics=[...new Set([...(courseConfig.id==='histology'?HISTO_TOPICS:[]),
    ...questions.flatMap(q=>q.subQuestions.map(s=>s.topic)),...extendedPoints.filter(p=>p.courseId===courseConfig.id).map(p=>p.topic)
  ].filter((s):s is string=>!!s))];
  const [selectedScopeId, setSelectedScopeId] = useState<string>('all');
  const [practiceFocus, setPracticeFocus] = useState<
    'all' | 'unseen_only' | 'wrong_only' | 'confusable_only'
  >('all');
  const [randomizeOrder, setRandomizeOrder] = useState<boolean>(true);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);

  // Live exam session state
  const [phase, setPhase] = useState<'setup' | 'running' | 'summary'>('setup');
  const [stations, setStations] = useState<ActiveStationItem[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [remainingSec, setRemainingSec] = useState(30);
  const [paused, setPaused] = useState(false);
  const [stationImgUrl, setStationImgUrl] = useState<string | null>(null);
  const [subInputs, setSubInputs] = useState<Record<string, string>>({});
  const [subClickCoords, setSubClickCoords] = useState<Record<string, { u: number; v: number }>>({});
  const [activeSubQuestionId, setActiveSubQuestionId] = useState<string | null>(null);
  const [confidence, setConfidence] = useState<1 | 2 | 3>(2);
  const [results, setResults] = useState<StationAnswerRecord[]>([]);
  const stationStartMsRef = useRef<number>(Date.now());
  const imgRef = useRef<HTMLImageElement | null>(null);

  const specMap = useMemo(() => new Map(specimens.map((s) => [s.id, s])), [specimens]);

  // Build eligible question pool according to drillMode
  const { eligiblePool, blockedReasons } = useMemo(() => {
    const ok: ActiveStationItem[] = [];
    const blocked: string[] = [];

    if (selectedTopics?.length===0) return {eligiblePool:ok,blockedReasons:blocked};
    const includeOriginal =
      drillMode === 'original_exam' || drillMode === 'mixed_bidirectional';
    const includeAltStructure =
      drillMode === 'same_image_alt_structure' || drillMode === 'mixed_bidirectional';
    const includeReverse =
      drillMode === 'reverse_locate' || drillMode === 'mixed_bidirectional';

    if (includeOriginal || drillMode === 'reverse_locate') {
      for (const q of questions) {
        if (selectedScopeId !== 'all' && q.examScopeId !== selectedScopeId) continue;
        if (drillMode === 'reverse_locate' && q.questionType !== 'click_target_structure') continue;
        const spec = specMap.get(q.specimenId);
        if (!spec || q.courseId!==courseConfig.id || spec.courseId!==courseConfig.id) continue;
        const check = isSpecimenEligibleForFormalOspe(spec);
        if (!check.eligible) {
          blocked.push(`${q.unitName}: ${check.reason}`);
          continue;
        }
        if (selectedTopics) {
          const reverse=q.questionType==='click_target_structure';
          for(const sub of q.subQuestions) {
            if(!allowedSub(sub,selectedTopics,reverse)) continue;
            const sq={...sub,arrowLabel:undefined,acceptedRegions:sub.acceptedRegions?.filter(validRegion),
              promptZh:reverse?sub.promptZh:'請辨認圓心所指的構造（中英文皆可）'};
            ok.push({question:{...q,subQuestions:[sq]},specimen:spec,stationOrigin:'teacher_original',
              isReverseLocate:reverse,activeLocationSpot:reverse?undefined:sq.locationSpots?.[0]});
          }
          continue;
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
        if (selectedTopics && !matchesTopic(selectedTopics,pt.topic)) continue;
        if (pt.verificationStatus !== 'verified') {
          blocked.push(`延伸考點「${pt.nameZh || pt.nameEn}」尚未核對通過`);
          continue;
        }
        const spec = specMap.get(pt.specimenId);
        if (!spec || spec.courseId!==courseConfig.id) continue;
        if (selectedScopeId!=='all' && spec.examScopeId!==selectedScopeId) continue;
        if (selectedTopics && (!pt.imageVersionHash || pt.imageVersionHash!==spec.sha256 || !(pt.nameZh.trim()||pt.nameEn.trim()))) continue;
        const specCheck = isSpecimenEligibleForFormalOspe(spec);
        if (!specCheck.eligible) {
          blocked.push(`延伸考點「${pt.nameZh || pt.nameEn}」：${specCheck.reason}`);
          continue;
        }
        const verCheck = checkSpotterVersionAlignment(pt, spec);
        if (!verCheck.aligned) {
          blocked.push(`延伸考點「${pt.nameZh || pt.nameEn}」：底圖版本已變更需重新核對`);
          continue;
        }
        if (includeAltStructure && pt.points.length > 0 && (!selectedTopics || pt.points.every(validPin))) {
          ok.push(buildStationFromExtendedPoint(pt, spec, false));
        }
        if (includeReverse && (!selectedTopics || pt.acceptedRegions.some(validRegion))) {
          ok.push(buildStationFromExtendedPoint(selectedTopics?{...pt,acceptedRegions:pt.acceptedRegions.filter(validRegion)}:pt, spec, true));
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
  }, [questions, extendedPoints, specMap, selectedScopeId, selectedTopics, drillMode, practiceFocus, priorAttempts, courseConfig.id]);

  const activeStation = stations[currentIdx];

  // Ensure activeSubQuestionId always points to a valid sub-question on station change
  useEffect(() => {
    if (phase === 'running' && activeStation) {
      setActiveSubQuestionId(activeStation.question.subQuestions[0]?.id ?? null);
    }
  }, [phase, currentIdx, activeStation?.question.id]);

  // Safely manage object URL for current station image
  useEffect(() => {
    if (phase !== 'running' || !activeStation?.specimen.imageBlob) {
      setStationImgUrl(null);
      return;
    }
    const url = URL.createObjectURL(activeStation.specimen.imageBlob);
    setStationImgUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [phase, activeStation?.specimen.id]);

  // Countdown timer & auto-advance station (disabled when secondsPerStation === 0)
  useEffect(() => {
    if (phase !== 'running' || paused || secondsPerStation <= 0) return;
    const id = window.setInterval(() => {
      setRemainingSec((sec) => {
        if (sec <= 1) {
          void handleCommitAndAdvance(true);
          return secondsPerStation;
        }
        return sec - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [phase, paused, currentIdx, stations, subInputs, subClickCoords, confidence, secondsPerStation]);

  const handleStartExam = () => {
    if (eligiblePool.length === 0) return;
    const pool = [...eligiblePool];
    if (randomizeOrder) {
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
    }
    const dispersed = spreadSameSpecimenStations(pool);
    const chosen = dispersed.slice(0, Math.min(stationCount, dispersed.length));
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
    if (!st) return;
    if (soundEnabled) playStationBeep();

    const elapsedMs = Math.max(500, Date.now() - stationStartMsRef.current);
    const stationRecords: StationAnswerRecord[] = [];
    const unseen = isUnseenTransferSpecimen(st.specimen, priorAttempts);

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
            sq.acceptedRegions,
            sq.targetBox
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
        const graded = gradeOspeTextAnswer(userText, sq.acceptedAnswers);
        outcome = graded.outcome === 'blank' && timedOut ? 'timeout' : graded.outcome;
        needsManualReview = graded.needsManualReview;
      }

      const rec: StationAnswerRecord = {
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
        originLabel: st.stationOrigin ? SPOTTER_ORIGIN_LABELS[st.stationOrigin] : undefined,
      };
      stationRecords.push(rec);

      const attempt: LabPracticeAttempt = {
        id: `ospe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        specimenId: st.specimen.id,
        originImageGroupId: st.specimen.originImageGroupId,
        structureKey: st.extendedPoint
          ? `${st.specimen.courseId}::${st.extendedPoint.nameEn || st.extendedPoint.nameZh || st.extendedPoint.id}`
          : `${st.specimen.courseId}::${st.specimen.nameEn || st.specimen.nameZh || st.specimen.id}`,
        questionId: st.question.id,
        extendedSpotterPointId: st.extendedPoint?.id,
        courseId: st.specimen.courseId,
        unitName: st.extendedPoint?.topic || sq.topic || st.specimen.unitName,
        mode,
        drillMode,
        assessmentKind:
          mode === 'ospe_exam'
            ? 'formal_ospe'
            : st.isReverseLocate
              ? 'reverse_locate'
              : 'naming',
        origin: st.stationOrigin,
        isUnseenImage: unseen,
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
      await onRecordAttempt(attempt, st.specimen);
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

  if (phase === 'setup') {
    return (
      <div className="card stack-md">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h2 className="section-title" style={{ margin: 0 }}>
              OSPE 模擬跑台系統 — {courseConfig.titleZh}
            </h2>
            <div className="small muted">
              正式模擬考嚴格防答案洩漏（不顯示檔名、網址、教材標題與原圖預設說明），支援原題、同圖換構造、反向定位與混合練習四種模式。
            </div>
          </div>
          <span className={`badge ${eligiblePool.length > 0 ? 'badge-ok' : 'badge-warn'}`}>
            合格跑台題數：{eligiblePool.length} 題
          </span>
        </div>

        {/* 4 Drill Modes Selector */}
        <div className="card-subtle stack-xs small">
          <strong>練習／出題模式（同圖換考點 &amp; 雙向辨識）</strong>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {(
              [
                'original_exam',
                'same_image_alt_structure',
                'reverse_locate',
                'mixed_bidirectional',
              ] as OspePracticeDrillMode[]
            ).map((dm) => (
              <button
                key={dm}
                className={`btn btn-sm ${drillMode === dm ? 'btn-primary' : ''}`}
                onClick={() => setDrillMode(dm)}
              >
                {DRILL_MODE_LABELS[dm]}
              </button>
            ))}
          </div>
          <div className="muted">
            {drillMode === 'original_exam' && '使用已核對之正式 OSPE 原題與多小題考題。'}
            {drillMode === 'same_image_alt_structure' && '在同一張真實切片上，隨機抽選已核對的其他構造考點與位置出題。'}
            {drillMode === 'reverse_locate' && '反向定位：給定構造名稱，由你直接在切片影像上點選正確位置（無確認命中區時自動轉人工覆核）。'}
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
                '只考 '+selectedTopics.join('、')+'。符合 '+eligiblePool.length+' 站。未指定單元、未核對或缺少有效針點的題目已排除。'}</small>
              {!!selectedTopics?.length && !eligiblePool.length ? <small>請在圖庫核對原圖、遮罩和考點，再選「同圖換構造」或混合模式。</small>:null}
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
            筆題目或延伸考點因「尚未核對通過」、「原圖內嵌答案遮罩未確認」或「底圖版本變更」被安全攔截，不納入正式跑台。
          </div>
        )}

        <div>
          <button
            id="btn-start-ospe-run"
            className="btn btn-primary"
            disabled={eligiblePool.length === 0}
            onClick={handleStartExam}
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
      <div className="card stack-md">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className="badge badge-navy">
              第 {sanitized.stationNumber} / {stations.length} 站
            </span>
            <span className="badge">{DRILL_MODE_LABELS[drillMode]}</span>
            <span className="badge">
              {OSPE_QUESTION_TYPE_LABELS[activeStation.question.questionType]}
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
        <div
          style={{
            position: 'relative',
            background: '#0f172a',
            borderRadius: 10,
            display: 'flex',
            justifyContent: 'center',
            padding: 8,
          }}
        >
          <div style={{ position: 'relative', maxWidth: '100%' }}>
            {stationImgUrl && (
              <img
                ref={imgRef}
                src={stationImgUrl}
                alt={`OSPE 第 ${sanitized.stationNumber} 站影像`}
                style={{
                  display: 'block',
                  maxWidth: '100%',
                  maxHeight: 420,
                  objectFit: 'contain',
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
              {sanitized.examAnnotations.filter(a=>!selectedTopics||a.kind==='answer_mask').map((ann) =>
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
                {isClickStation ? (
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
            得分：{correctCount} / {results.length}（
            {results.length > 0 ? Math.round((correctCount / results.length) * 100) : 0}%）｜
            所有錯題、超時與空白均已自動寫入個人錯題本與 FSRS 間隔排程（延伸考點與正式原題分開統計）。
          </div>
        </div>
        <button className="btn btn-sm btn-primary" onClick={() => setPhase('setup')}>
          <RotateCcw size={14} /> 重新設定跑台
        </button>
      </div>

      <div className="stack-xs">
        {results.map((r, i) => {
          const effective = r.manualOverride ?? r.outcome;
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
              {r.explanation && <div className="muted">解析：{r.explanation}</div>}
              {(r.needsManualReview || r.outcome === 'partial' || r.outcome === 'incorrect') && (
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <span className="muted">本人覆核／自評：</span>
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
