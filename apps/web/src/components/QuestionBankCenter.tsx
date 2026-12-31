import {PageEvidence} from './PageEvidence'
import {CoachHub} from './CoachHub'
import {QuickNotes,useJournal} from './CoachNotes'
import {ConceptReturn} from './ConceptReturn'
const PublicStudy=React.lazy(()=>import('./PublicStudy'))
import {ExplanationCard} from './ExplanationCard'
import {questionLesson} from '../engines/lesson'
import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Download,
  ExternalLink,
  Timer,
  BarChart3,
  Plus,
} from 'lucide-react';
import type {
  AttemptRecord,
  ErrorReason,
  ExamPaper,
  ExposureType,
  KnowledgePoint,
  Question,
  QuestionSourceCategory,
  RealExamRecord,
  SrsState,
  SubjectCode,
  VideoBookmark,
} from '../types/models';
import {
  computeHighFrequencyStats,
  computePerformanceReport,
  evaluateAnswer,
  filterRoutinePracticeQuestions,
} from '../engines/scoringEngine';
import {
  exportKnowledgePointsToAnkiTsv,
  overrideSrsDueDays,
  scheduleKnowledgePointReview,
} from '../engines/srsEngine';
import { generateEventId } from '../engines/syncEngine';
import { classifyAttempt } from '../engines/attemptRules';
import { deriveConfirmationQueue } from '../engines/confirmationQueue';
import { MOEX_MIN_ROC_YEAR, getCurrentTaipeiRocYear } from '../engines/moexExamEngine';
import { MoexOfficialImportPanel } from './MoexOfficialImportPanel';

export interface Props {
  openMedia?:(id:string,at:number)=>void;
  stationCourse?:(id:string,specimen?:string)=>void;
  route?:{page:number;cardQuestion?:string;status?:string;material?:string;at?:number;video?:string;slide?:string;digest?:string};
  questions: Question[];
  examPapers: ExamPaper[];
  knowledgePoints: KnowledgePoint[];
  attempts: AttemptRecord[];
  srsStates: SrsState[];
  realExamRecords: RealExamRecord[];
  bookmarks: VideoBookmark[];
  deviceId: string;
  initialMode?: 'study' | 'mock_exam' | 'wrong_review' | 'uncertain_review' | 'analytics' | 'moex_import';
  initialSubject?: 'ALL' | SubjectCode;
  onRecordAttempt: (attempt: AttemptRecord, nextSrs?: SrsState) => Promise<void>;
  onUpdateSrs: (state: SrsState) => Promise<void>;
  onAddRealExamRecord: (rec: RealExamRecord) => Promise<void>;
  onRefreshFromDb?: () => Promise<void>;
  onJumpToMaterial: (materialId: string, pageNum: number) => void;
  onJumpToBookmark: (bmk: VideoBookmark) => void;
  onJumpToLab: (lab: 'mus' | 'int' | 'immuno') => void;
}

const SOURCE_LABELS: Record<QuestionSourceCategory, string> = {
  school_past: '校內考古',
  school_recall: '回憶重建題',
  school_variant: '校內考點變化題',
  note_concept: '共筆觀念題',
  moex_official: '國考官方原題',
  moex_extension: '國考高頻觀念延伸',
  clinical_integrated: '臨床整合題',
  image_spotter: '圖片與跑台題',
};

const ERROR_REASON_LABELS: Record<ErrorReason, string> = {
  unread: '未讀',
  forgetting: '遺忘',
  confusion: '概念混淆',
  misread: '誤解題意',
  careless: '粗心',
  english_term: '英文術語',
  visual_spatial: '影像辨識困難',
  application: '應用困難',
  clinical_reasoning: '臨床推論',
  speed: '速度不足',
  disputed: '試題爭議',
};

export const QuestionBankCenter: React.FC<Props> = props=>{
 const {j,error}=useJournal()
 const [sample,see]=useState(false)
 const [page,open]=useState<number|undefined>(props.route?.page??(props.initialMode==='mock_exam'?3:undefined))
 React.useEffect(()=>{if(j?.runs.some(r=>!r.finished)&&page===undefined)open(7)},[j,page])
 if(error)return <div role="alert">無法確認進行中的考試 · {error}</div>
 if(!j)return <p>載入題庫…</p>
 if(page!==undefined||j.runs.some(r=>!r.finished))return <CoachHub props={{...props,route:{...props.route,page:page??0}}} classic={()=>open(undefined)}/>
 return <><button className="btn btn-sm" onClick={()=>see(!sample)}>公開範例</button>{sample&&<React.Suspense fallback="載入中"><PublicStudy/></React.Suspense>}<div className="coach card cbar" style={{display:'flex',gap:8,flexWrap:'wrap'}}>
 {['智慧組卷','章節複習','題庫搜尋','模擬考','我的錯題本','我的標籤','學習分析','歷次考試','題庫管理與匯出'].map((v,i)=><button key={v} onClick={()=>open(i)}>{v}</button>)}
 </div><Classic {...props} initialMode={props.initialMode==='mock_exam'?'study':props.initialMode} launch={()=>open(3)}/></>
}
const Classic: React.FC<Props&{launch:()=>void}> = ({
  launch,
  questions,
  examPapers,
  knowledgePoints,
  attempts,
  srsStates,
  realExamRecords,
  bookmarks,
  deviceId,
  initialMode = 'study',
  initialSubject = 'ALL',
  onRecordAttempt,
  onUpdateSrs,
  onAddRealExamRecord,
  onRefreshFromDb,
  onJumpToMaterial,
  onJumpToBookmark,
  openMedia,onJumpToLab,
}) => {
  const latestRocYear = useMemo(() => getCurrentTaipeiRocYear(), []);
  const [mode, setMode] = useState<'study' | 'mock_exam' | 'wrong_review' | 'uncertain_review' | 'analytics' | 'moex_import'>(initialMode);
  const [subjectFilter, setSubjectFilter] = useState<'ALL' | SubjectCode>(initialSubject);
  const [sourceFilter, setSourceFilter] = useState<'ALL' | QuestionSourceCategory>('ALL');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [sittingFilter, setSittingFilter] = useState<string>('ALL');
  const [kpFilter, setKpFilter] = useState<string>('ALL');
  const [freqSourceScope, setFreqSourceScope] = useState<'moex_official' | 'school_past'>('moex_official');
  const [unseenOnly, setUnseenOnly] = useState(false);

  const [currentIdx, setCurrentIdx] = useState(0);
  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
  const [confidence, setConfidence] = useState<1 | 2 | 3 | null>(null);
  const [usedHint, setUsedHint] = useState(false);
  const [isStarred, setIsStarred] = useState(false);
  const [isGuessed, setIsGuessed] = useState(false);
  const [reviewed, setReviewed] = useState<Question>();
  const [boundConfirmationTaskId, setBoundConfirmationTaskId] = useState<string | null>(null);
  const [directQuestionId, setDirectQuestionId] = useState<string | null>(null);
  const submitted=!!reviewed;
  const [selectedErrorReasons, setSelectedErrorReasons] = useState<ErrorReason[]>([]);
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);
  // Real exam score entry form
  const [realTitle, setRealTitle] = useState('');
  const [realScore, setRealScore] = useState('');
  const [realMax, setRealMax] = useState('100');
  const [realRank, setRealRank] = useState('');

  const seenQuestionIds = useMemo(() => new Set(attempts.map((a) => a.questionId)), [attempts]);
  const wrongQuestionIds = useMemo(
    () => new Set(attempts.filter((a) => a.creditType === 'incorrect').map((a) => a.questionId)),
    [attempts]
  );
  const confirmationQueue = useMemo(
    () => deriveConfirmationQueue(attempts, questions),
    [attempts, questions]
  );
  const uncertainQuestionIds = useMemo(
    () => new Set(confirmationQueue.pending.map((t) => t.questionId)),
    [confirmationQueue]
  );

  const paperMap = useMemo(() => new Map(examPapers.map((p) => [p.id, p])), [examPapers]);

  // Routine practice strictly excludes holdout mock exam papers
  const routineQuestions = useMemo(
    () => filterRoutinePracticeQuestions(questions, examPapers),
    [questions, examPapers]
  );
  const routineQuestionMap = useMemo(
    () => new Map(routineQuestions.map((q) => [q.id, q])),
    [routineQuestions]
  );
  const eligibleVariantIdSet = useMemo(() => {
    const ids = new Set<string>();
    for (const task of confirmationQueue.pending) {
      for (const vid of task.eligibleVariantIds) {
        if (routineQuestionMap.has(vid)) ids.add(vid);
      }
    }
    return ids;
  }, [confirmationQueue.pending, routineQuestionMap]);

  const filteredQuestions = useMemo(() => {
    const base = mode === 'mock_exam' ? questions : routineQuestions;
    return base.filter((q) => {
      if (q.sourceCategory === 'moex_official' && (q.reviewStatus !== 'approved' || q.isTestFixture)) return false;
      if (subjectFilter !== 'ALL' && q.subject !== subjectFilter) return false;
      if (sourceFilter !== 'ALL' && q.sourceCategory !== sourceFilter) return false;
      if (kpFilter !== 'ALL' && !q.knowledgePointIds.includes(kpFilter)) return false;
      if (yearFilter !== 'ALL') {
        const paper = q.examPaperId ? paperMap.get(q.examPaperId) : undefined;
        const targetYear = Number(yearFilter);
        const matchPaperYear = paper?.year === targetYear;
        const matchLabel = q.stem.includes(String(targetYear));
        if (paper ? !matchPaperYear : !matchLabel) return false;
      }
      if (sittingFilter !== 'ALL') {
        const paper = q.examPaperId ? paperMap.get(q.examPaperId) : undefined;
        const targetSitting = String(sittingFilter);
        const matchPaperSitting = Boolean(paper?.termOrSession?.includes(targetSitting));
        const matchLabel = q.stem.includes(`第${targetSitting}次`) || q.stem.includes(`-${targetSitting}`);
        if (paper ? !matchPaperSitting : !matchLabel) return false;
      }
      if (mode === 'wrong_review' && !wrongQuestionIds.has(q.id)) return false;
      if (mode === 'uncertain_review') {
        const isPendingOrigin = uncertainQuestionIds.has(q.id);
        const isEligibleVariant = eligibleVariantIdSet.has(q.id);
        if (!isPendingOrigin && !isEligibleVariant) return false;
      }
      if (unseenOnly && seenQuestionIds.has(q.id)) return false;
      return true;
    });
  }, [
    mode,
    questions,
    routineQuestions,
    subjectFilter,
    sourceFilter,
    kpFilter,
    yearFilter,
    sittingFilter,
    paperMap,
    unseenOnly,
    seenQuestionIds,
    wrongQuestionIds,
    uncertainQuestionIds,
    eligibleVariantIdSet,
  ]);

  const activeQuestion =
    reviewed ??
    (directQuestionId ? routineQuestionMap.get(directQuestionId) : undefined) ??
    filteredQuestions[currentIdx] ??
    filteredQuestions[0];
  const clock=React.useRef({ms:0,opened:Date.now(),last:0})
  const updateTime=()=>{const t=clock.current,now=Date.now()
    if(t.last&&now-t.last<5000)t.ms+=Math.max(0,now-t.last)
    t.last=document.hidden?0:now
  }
  React.useEffect(()=>{
    if(submitted||!activeQuestion||!['study','wrong_review'].includes(mode))return
    clock.current={ms:0,opened:Date.now(),last:document.hidden?0:Date.now()}
    setConfidence(null);setSelectedLabels([])
    const timer=setInterval(updateTime,1000)
    document.addEventListener('visibilitychange',updateTime)
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',updateTime)}
  },[activeQuestion?.id,mode,submitted])
  const saving=React.useRef(false)
  const report = useMemo(
    () => computePerformanceReport(attempts, questions, knowledgePoints),
    [attempts, questions, knowledgePoints]
  );

  const handleToggleOption = (label: string, allowMulti: boolean) => {
    if (submitted) return;
    if (allowMulti) {
      setSelectedLabels((prev) =>
        prev.includes(label) ? prev.filter((x) => x !== label) : [...prev, label]
      );
    } else {
      setSelectedLabels([label]);
    }
  };

  const handleSubmitSingle = async () => {
    if (!activeQuestion || selectedLabels.length === 0) return;
    if(saving.current||submitted)return
    updateTime()
    const evalRes = evaluateAnswer(
      activeQuestion.scoringRule,
      selectedLabels,
      activeQuestion.pointsWeight ?? 1.25
    );
    const hasSeenExact = seenQuestionIds.has(activeQuestion.id);
    const hasSeenParent = Boolean(
      activeQuestion.parentQuestionId && seenQuestionIds.has(activeQuestion.parentQuestionId)
    );
    const exposureType: ExposureType = hasSeenExact
      ? 'seen_exact'
      : hasSeenParent
        ? 'seen_similar'
        : 'unseen';

    const clsPreview = classifyAttempt({
      creditType: evalRes.creditType,
      confidence,
      usedHint,
      isStarred,
      isGuessed,
      measured: true,
    });
    const attempt: AttemptRecord = {
      id: generateEventId('att'),
      eventId: generateEventId('evt_att'),
      deviceId,
      questionId: activeQuestion.id,
      knowledgePointIds: activeQuestion.knowledgePointIds,
      selectedLabels,
      isCorrect: evalRes.isCorrectForScore,
      creditType: evalRes.creditType,
      pointsEarned: evalRes.pointsEarned,
      pointsPossible: evalRes.pointsPossible,
      confidence,
      usedHint,
      isStarred: clsPreview.isStarred,
      isGuessed: clsPreview.isGuessed,
      exposureType,
      errorReasons: evalRes.creditType === 'incorrect' ? selectedErrorReasons : [],
      durationMs: clock.current.ms, measured:true,firstOpened:clock.current.opened,
      questionVersion: 'v1',
      mode: mode === 'wrong_review' ? 'wrong_review' : 'study',
      createdAt: new Date().toISOString(),
      ...(boundConfirmationTaskId ? { targetConfirmationQuestionId: boundConfirmationTaskId } : {}),
    } as AttemptRecord;

    const primaryKpId = activeQuestion.knowledgePointIds[0];
    let nextSrs: SrsState | undefined;
    let feedbackMsg = '';

    if (primaryKpId) {
      const prevSrs = srsStates.find((s) => s.knowledgePointId === primaryKpId);
      const wasHighConfWrongBefore = attempts.some(
        (a) =>
          a.knowledgePointIds.includes(primaryKpId) &&
          a.creditType === 'incorrect' &&
          a.confidence === 3
      );
      const srsRes = scheduleKnowledgePointReview(prevSrs, {
        knowledgePointId: primaryKpId,
        recallPassed: clsPreview.isEarnedCorrect,
        variantQuestionCorrect: clsPreview.isEarnedCorrect,
        usedHint: clsPreview.usedHint,
        isStarred: clsPreview.isStarred,
        isGuessed: clsPreview.isGuessed,
        exposureType,
        creditType: evalRes.creditType,
        wasHighConfidenceMisconception: wasHighConfWrongBefore && evalRes.creditType === 'earned',
      });
      nextSrs = srsRes.nextState;
      feedbackMsg =
        srsRes.masteryAdvancementBlockedReason ??
        (srsRes.needsConfirmation ? srsRes.reviewReason : undefined) ??
        srsRes.rewardMessage ??
        `已更新知識點排程：下次複習間隔 ${srsRes.nextState.stabilityDays} 天`;
    }

    saving.current=true;try{await onRecordAttempt(attempt, nextSrs)}finally{saving.current=false}
    setReviewed(activeQuestion);
    setLastFeedback(feedbackMsg);
  };

  const handleExportAnki = () => {
    const tsv = exportKnowledgePointsToAnkiTsv(knowledgePoints, srsStates);
    const blob = new Blob([tsv], { type: 'text/tab-separated-values;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'MedAtlas_v2_Anki_Export.tsv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const moveNext = () => {
    setCurrentIdx((i) => (i + 1 < filteredQuestions.length ? i + 1 : 0));
    setSelectedLabels([]);
    setUsedHint(false);
    setIsStarred(false);
    setIsGuessed(false);
    setReviewed(undefined);
    setSelectedErrorReasons([]);
    setLastFeedback(null);
    setConfidence(null);
  };

  return (
    <div className="stack-lg">
      {/* Mode Switcher */}
      <div className="card row-between">
        <div className="row" style={{ gap: 6 }}>
          <button
            className={`btn btn-sm ${mode === 'study' ? 'btn-primary' : ''}`}
            onClick={() => {
              setMode('study');
              setCurrentIdx(0);
              setReviewed(undefined);
            }}
          >
            智慧練習（排除保留模考卷）
          </button>
          <button
            className={`btn btn-sm ${mode === 'mock_exam' ? 'btn-primary' : ''}`}
            onClick={() => {
              launch();
            }}
          >
            <Timer size={15} /> 計時模考（交卷前隱藏提示）
          </button>
          <button
            className={`btn btn-sm ${mode === 'wrong_review' ? 'btn-primary' : ''}`}
            onClick={() => {
              setMode('wrong_review');
              setCurrentIdx(0);
              setReviewed(undefined);
            }}
          >
            錯題分析與補強
          </button>
          <button
            id="btn-qbank-uncertain-review"
            className={`btn btn-sm ${mode === 'uncertain_review' ? 'btn-primary' : ''}`}
            onClick={() => {
              setMode('uncertain_review');
              setCurrentIdx(0);
              setReviewed(undefined);
            }}
          >
            答對但不確定 ({uncertainQuestionIds.size})
          </button>
          <button
            className={`btn btn-sm ${mode === 'analytics' ? 'btn-primary' : ''}`}
            onClick={() => setMode('analytics')}
          >
            <BarChart3 size={15} /> 成績儀表板、高頻與 SRS
          </button>
          <button
            id="btn-qbank-moex-import"
            className={`btn btn-sm ${mode === 'moex_import' ? 'btn-primary' : ''}`}
            onClick={() => setMode('moex_import')}
          >
            國考歷屆匯入與補缺 (民國 {MOEX_MIN_ROC_YEAR} 年起)
          </button>
        </div>

        <button className="btn btn-sm" onClick={handleExportAnki}>
          <Download size={15} /> 匯出 Anki (TSV)
        </button>
      </div>

      {/* MOEX 100+ Official Catalog & Missing-Paper Importer */}
      {mode === 'moex_import' && (
        <MoexOfficialImportPanel
          examPapers={examPapers}
          questions={questions}
          knowledgePoints={knowledgePoints}
          onRefreshFromDb={onRefreshFromDb}
          onStartQuickPractice={() => {
            setSourceFilter('moex_official');
            setSubjectFilter('ALL');
            setCurrentIdx(0);
            setMode('study');
          }}
        />
      )}

      {/* Filters (Study / Wrong Review / Mock) */}
      {mode !== 'analytics' && mode !== 'moex_import' && (
        <div onChangeCapture={()=>{setReviewed(undefined);setSelectedLabels([]);setConfidence(null);setUsedHint(false);setIsStarred(false);setIsGuessed(false)}} className="card row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <select
            className="select"
            style={{ width: 140 }}
            value={subjectFilter}
            onChange={(e) => {
              setSubjectFilter(e.target.value as 'ALL' | SubjectCode);
              setCurrentIdx(0);
            }}
          >
            <option value="ALL">全部科目</option>
            <option value="MUS">MUS 肌骨</option>
            <option value="INT">INT 人導</option>
            <option value="IMMUNO_MICRO">微免</option>
          </select>

          <select
            className="select"
            style={{ width: 185 }}
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value as 'ALL' | QuestionSourceCategory);
              setCurrentIdx(0);
            }}
          >
            <option value="ALL">全部 8 類題源</option>
            {Object.entries(SOURCE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>

          <select
            className="select"
            style={{ width: 140 }}
            value={yearFilter}
            onChange={(e) => {
              setYearFilter(e.target.value);
              setCurrentIdx(0);
            }}
          >
            <option value="ALL">全部年度</option>
            {Array.from(
              { length: latestRocYear - MOEX_MIN_ROC_YEAR + 1 },
              (_, i) => latestRocYear - i
            ).map((yr) => (
              <option key={yr} value={String(yr)}>
                民國 {yr} 年 ({yr + 1911})
              </option>
            ))}
          </select>

          <select
            className="select"
            style={{ width: 120 }}
            value={sittingFilter}
            onChange={(e) => {
              setSittingFilter(e.target.value);
              setCurrentIdx(0);
            }}
          >
            <option value="ALL">全部考次</option>
            <option value="1">第 1 次</option>
            <option value="2">第 2 次</option>
          </select>

          <select
            className="select"
            style={{ width: 180 }}
            value={kpFilter}
            onChange={(e) => {
              setKpFilter(e.target.value);
              setCurrentIdx(0);
            }}
          >
            <option value="ALL">全部知識點</option>
            {knowledgePoints.map((kp) => (
              <option key={kp.id} value={kp.id}>
                [{kp.subject}] {kp.titleZh}
              </option>
            ))}
          </select>

          <label className="row small" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={unseenOnly}
              onChange={(e) => {
                setUnseenOnly(e.target.checked);
                setCurrentIdx(0);
              }}
            />
            僅顯示未見題
          </label>

          <span className="badge badge-navy">符合條件：{filteredQuestions.length} 題</span>
        </div>
      )}

      {/* Single Question Practice / Wrong Review */}
      {(mode === 'study' || mode === 'wrong_review' || mode === 'uncertain_review') && (
        <section className="card stack-md">
          {mode === 'uncertain_review' && (
            <div className="card-subtle stack-sm small" id="qbank-confirmation-summary">
              <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <span className="badge badge-warn">待確認：{confirmationQueue.pending.length}</span>
                  <span className="badge badge-navy">其中已到期（≥24h UTC）：{confirmationQueue.due.length}</span>
                  <span className="badge badge-ok">已解除：{confirmationQueue.resolved.length}</span>
                  <span className="badge">全部歷史：{confirmationQueue.all.length}</span>
                  {confirmationQueue.ambiguousEventIds.length > 0 && (
                    <span className="badge badge-danger">
                      歸屬不明待核對：{confirmationQueue.ambiguousEventIds.length}
                    </span>
                  )}
                </div>
                <span className="muted">
                  {confirmationQueue.pending.some((t) => t.eligibleVariantIds.length === 0)
                    ? '部分任務尚無可驗證的變化題（可先回查原頁或建立待審題）'
                    : '滿 24h UTC 後獨立答對核准變化題可自動解除'}
                </span>
              </div>
              {confirmationQueue.pending.length > 0 && (
                <div className="stack-xs">
                  {confirmationQueue.pending.map((task) => {
                    const unseenVariants = task.eligibleVariantIds.filter(
                      (vid) => routineQuestionMap.has(vid) && !seenQuestionIds.has(vid)
                    );
                    const isBound = boundConfirmationTaskId === task.questionId;
                    return (
                      <div
                        key={task.questionId}
                        className="row-between"
                        style={{ gap: 6, flexWrap: 'wrap', padding: '4px 0', borderTop: '1px solid var(--border-subtle, #e2e8f0)' }}
                      >
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <span className={`badge ${task.isDue ? 'badge-warn' : ''}`}>
                            {task.isDue ? '已到期 ≥24h' : '等待 24h 中'}
                          </span>
                          <strong>{task.questionId}</strong>
                          <span className="muted">
                            可用未見變化題：{unseenVariants.length} 題
                            {isBound ? '（目前綁定此任務）' : ''}
                          </span>
                        </div>
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          {unseenVariants.slice(0, 2).map((vid) => (
                            <button
                              key={vid}
                              type="button"
                              id={`btn-start-variant-${task.questionId}-${vid}`}
                              className="btn btn-sm btn-primary"
                              onClick={() => {
                                setBoundConfirmationTaskId(task.questionId);
                                setDirectQuestionId(vid);
                                setReviewed(undefined);
                                setSelectedLabels([]);
                                setConfidence(null);
                                setUsedHint(false);
                                setIsStarred(false);
                                setIsGuessed(false);
                                setLastFeedback(null);
                                clock.current = { ms: 0, opened: Date.now(), last: document.hidden ? 0 : Date.now() };
                              }}
                            >
                              開始變化題（{vid}）
                            </button>
                          ))}
                          <button
                            type="button"
                            id={`btn-retry-origin-${task.questionId}`}
                            className="btn btn-sm"
                            onClick={() => {
                              setBoundConfirmationTaskId(null);
                              setDirectQuestionId(task.questionId);
                              setReviewed(undefined);
                              setSelectedLabels([]);
                              setConfidence(null);
                              setUsedHint(false);
                              setIsStarred(false);
                              setIsGuessed(false);
                              setLastFeedback(null);
                              clock.current = { ms: 0, opened: Date.now(), last: document.hidden ? 0 : Date.now() };
                            }}
                          >
                            重做原題（檢討）
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          {!activeQuestion ? (
            <div className="notice-banner row-between" style={{ gap: 8, flexWrap: 'wrap' }} id="qbank-empty-state">
              <span>
                目前篩選條件（科目：{subjectFilter}）下無題目（若剛切換錯題／待確認模式，請先練習作答幾題）。
              </span>
              {subjectFilter !== 'ALL' && (
                <button
                  type="button"
                  id="btn-qbank-view-all"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    setSubjectFilter('ALL');
                    setKpFilter('ALL');
                    setMode('study');
                    setCurrentIdx(0);
                  }}
                >
                  查看全部
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="row-between">
                <div className="row">
                  <span className="badge badge-navy">{activeQuestion.isTestFixture?'示範練習':activeQuestion.yearSessionLabel}</span>
                  <span className="badge">{SOURCE_LABELS[activeQuestion.sourceCategory]}</span>
                  {submitted && activeQuestion.scoringRule.type !== 'single' && (
                    <span className="badge badge-warn">
                      特殊給分規則：{activeQuestion.scoringRule.type}
                    </span>
                  )}
                  {seenQuestionIds.has(activeQuestion.id) ? (
                    <span className="badge">已見過原題（重刷不加精熟度）</span>
                  ) : (
                    <span className="badge badge-ok">未見題</span>
                  )}
                </div>
                <span className="small muted">
                  第 {currentIdx + 1} / {filteredQuestions.length} 題
                </span>
              </div>

              <div style={{ fontSize: '1.04rem', fontWeight: 600 }}>{activeQuestion.isTestFixture?activeQuestion.stem.replace('[測試資料]',''):activeQuestion.stem}</div>

              {activeQuestion.scoringRule.type === 'any_or_combo' && (
                <div className="small muted">本題支援單選及複選組合。</div>
              )}

              <div className="stack-sm">
                {activeQuestion.options.map((opt) => {
                  const isSel = selectedLabels.includes(opt.label);
                  const isAccepted = evaluateAnswer(activeQuestion.scoringRule,[opt.label]).isCorrectForScore;
                  let cls = 'option-btn';
                  if (submitted) {
                    if (isAccepted || (isSel&&evaluateAnswer(activeQuestion.scoringRule,selectedLabels).isCorrectForScore)) cls += ' correct';
                    else if (isSel) cls += ' wrong';
                  } else if (isSel) {
                    cls += ' selected';
                  }

                  return (
                    <button
                      key={opt.optionId}
                      className={cls}
                      disabled={submitted}
                      onClick={() =>
                        handleToggleOption(opt.label, activeQuestion.scoringRule.type === 'any_or_combo')
                      }
                    >
                      <strong>({opt.label})</strong>
                      <div className="stack-sm" style={{ gap: 2 }}>
                        <span>{opt.text}</span>
                        {submitted && (
                          <span className="small muted">解析：{opt.explanation}</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              <QuickNotes key={activeQuestion.id} id={activeQuestion.id}/>
              {/* Pre-answer Confidence + Hint (Study mode only) */}
              {!submitted && (
                <div className="row-between card-subtle">
                  <div className="row">
                    <span className="small">作答前信心：</span>
                    {([1, 2, 3] as const).map((lvl) => (
                      <button
                        key={lvl}
                        className={`btn btn-sm ${confidence === lvl ? 'btn-active' : ''}`}
                        onClick={() => setConfidence(lvl)}
                      >
                        {lvl === 1 ? '低（猜測）' : lvl === 2 ? '中（有印象）' : '高（很確定）'}
                      </button>
                    ))}
                  </div>
                  <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <button
                      type="button"
                      id="btn-qbank-star"
                      className={`btn btn-sm ${isStarred ? 'btn-active' : ''}`}
                      onClick={() => setIsStarred((s) => !s)}
                    >
                      {isStarred ? '★ 已打星號（待確認）' : '☆ 打星號'}
                    </button>
                    <button
                      type="button"
                      id="btn-qbank-guess"
                      className={`btn btn-sm ${isGuessed ? 'btn-active' : ''}`}
                      onClick={() => setIsGuessed((g) => !g)}
                    >
                      {isGuessed ? '？已標記猜答' : '標記猜答'}
                    </button>
                    <button
                      className={`btn btn-sm ${usedHint ? 'btn-active' : ''}`}
                      onClick={() => setUsedHint(true)}
                    >
                      {usedHint ? '已使用提示（計入求助）' : '看知識點提示'}
                    </button>
                    <button
                      className="btn btn-primary"
                      disabled={selectedLabels.length === 0}
                      onClick={handleSubmitSingle}
                    >
                      確認送出
                    </button>
                  </div>
                </div>
              )}

              {usedHint && !submitted && (
                <div className="notice-banner small">
                  提示：
                  {knowledgePoints.find((kp) => kp.id === activeQuestion.knowledgePointIds[0])
                    ?.confusablePoints[0] ?? '先回想主要神經支配與解剖位置。'}
                </div>
              )}

              {/* Post-submit Review, Error Tagging & 1-click Jump Back */}
              {submitted && (
                <div className="card-subtle stack-md">
                  <div className="row-between">
                    <div className="row">
                      {evaluateAnswer(activeQuestion.scoringRule, selectedLabels).isCorrectForScore ? (
                        <span className="badge badge-ok">
                          <CheckCircle2 size={14} />{' '}
                          {activeQuestion.scoringRule.type === 'all_credit'
                            ? '一律給分（模考加分，不計入精熟）'
                            : '答對'}
                        </span>
                      ) : (
                        <span className="badge badge-danger">
                          <XCircle size={14} /> 答錯
                          {confidence === 3 ? '（高信心答錯：已列為優先追蹤迷思）' : ''}
                        </span>
                      )}
                      {activeQuestion.scoringRule.officialNote && (
                        <span className="small muted">{activeQuestion.scoringRule.officialNote}</span>
                      )}
                    </div>
                    <button className="btn btn-primary btn-sm" onClick={moveNext}>
                      下一題 →
                    </button>
                  </div>

                  {activeQuestion.sourceCategory==='moex_official'&&<PageEvidence question={activeQuestion} jump={onJumpToMaterial}/>}
                  <ExplanationCard concept={<ConceptReturn openMedia={openMedia} key={activeQuestion.id} q={activeQuestion} bank={questions} points={knowledgePoints} jump={onJumpToMaterial}/>} lesson={questionLesson(activeQuestion,selectedLabels,SOURCE_LABELS[activeQuestion.sourceCategory])} jump={onJumpToMaterial}/>
                  {lastFeedback && <div className="notice-banner small">{lastFeedback}</div>}

                  {/* Error reason selection when wrong */}
                  {!evaluateAnswer(activeQuestion.scoringRule, selectedLabels).isCorrectForScore && (
                    <div className="stack-sm">
                      <span className="small">標記錯因以安排對症補強：</span>
                      <div className="row" style={{ gap: 6 }}>
                        {(Object.entries(ERROR_REASON_LABELS) as [ErrorReason, string][]).map(
                          ([code, label]) => (
                            <button
                              key={code}
                              className={`btn btn-sm ${
                                selectedErrorReasons.includes(code) ? 'btn-active' : ''
                              }`}
                              onClick={() =>
                                setSelectedErrorReasons((prev) =>
                                  prev.includes(code)
                                    ? prev.filter((x) => x !== code)
                                    : [...prev, code]
                                )
                              }
                            >
                              {label}
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  )}

                  {/* Jump Back Links: Original Page, Interactive Lab, or Video Bookmark (-10s) */}
                  <div className="row" style={{ gap: 8 }}>
                    {activeQuestion.sourceMaterialId && (
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          onJumpToMaterial(
                            activeQuestion.sourceMaterialId!,
                            activeQuestion.sourcePageNum ?? 1
                          )
                        }
                      >
                        <ExternalLink size={14} /> 跳回原教材 p.{activeQuestion.sourcePageNum ?? 1}
                      </button>
                    )}
                    {activeQuestion.linkedInteractiveModule && (
                      <button
                        className="btn btn-sm"
                        onClick={() => {
                          const m = activeQuestion.linkedInteractiveModule!;
                          if (m.startsWith('mus')) onJumpToLab('mus');
                          else if (m.startsWith('int')) onJumpToLab('int');
                          else onJumpToLab('immuno');
                        }}
                      >
                        <ExternalLink size={14} /> 開啟對應解剖／機轉模型
                      </button>
                    )}
                    {activeQuestion.linkedBookmarkId &&
                      bookmarks.find((b) => b.id === activeQuestion.linkedBookmarkId) && (
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() =>
                            onJumpToBookmark(
                              bookmarks.find((b) => b.id === activeQuestion.linkedBookmarkId)!
                            )
                          }
                        >
                          <ExternalLink size={14} /> 跳回影片書籤（提前 10 秒播放）
                        </button>
                      )}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* Analytics, High-Frequency Table, SRS & Real Exam Recorder */}
      {mode === 'analytics' && (
        <div className="stack-lg">
          <div className="notice-banner small">
            <AlertTriangle size={14} style={{ verticalAlign: 'middle' }} /> {report.passRateNotice}
          </div>

          <section className="grid-4">
            <div className="card stack-sm">
              <span className="small muted">模考累計原始分數</span>
              <div className="metric-value">
                {report.mockMaxScore > 0
                  ? `${report.mockRawScore} / ${report.mockMaxScore}`
                  : '資料不足'}
              </div>
              <span className="small muted">
                送分題計分次數：{report.bonusAllCreditCount}（不計精熟）
              </span>
            </div>
            <div className="card stack-sm">
              <span className="small muted">未見題首答率（不含提示與送分）</span>
              <div className="metric-value">{report.unseenFirstAttemptRate.display}</div>
              <span className="small muted">時間窗：{report.unseenFirstAttemptRate.windowLabel}</span>
            </div>
            <div className="card stack-sm">
              <span className="small muted">重做答對率 / 延遲保留率 (≥24h)</span>
              <div className="small">
                <strong>重做：</strong>
                {report.redoAccuracyRate.display}
              </div>
              <div className="small">
                <strong>延遲：</strong>
                {report.delayedRetentionRate.display}
              </div>
            </div>
            <div className="card stack-sm">
              <span className="small muted">求助後答對率 / 高信心錯題</span>
              <div className="small">
                <strong>求助答對：</strong>
                {report.hintAssistedAccuracyRate.display}
              </div>
              <div className="small" style={{ color: 'var(--med-artery)' }}>
                <strong>高信心錯題：</strong>
                {report.highConfidenceWrongCount} 題 · 低信心猜對：{report.lowConfidenceCorrectCount} 題
              </div>
            </div>
          </section>

          {/* Top 3 Weak Knowledge Points */}
          <section className="card stack-sm">
            <h3 className="section-title" style={{ margin: 0 }}>
              錯失分數最多的三個可補強考點
            </h3>
            {report.top3WeakKnowledgePoints.length === 0 ? (
              <span className="small muted">目前尚無錯題紀錄。</span>
            ) : (
              <div className="grid-3">
                {report.top3WeakKnowledgePoints.map((w, idx) => (
                  <div key={w.knowledgePointId} className="card-subtle stack-sm">
                    <span className="badge badge-danger">優先補強 #{idx + 1}</span>
                    <strong>{w.title}</strong>
                    <span className="small muted">
                      累計失分：{w.lostPoints} 分（錯 {w.wrongCount} 次）
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Historical High-Frequency Table (Strict Numerator/Denominator + Missing Years) */}
          <section className="card stack-sm">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <h3 className="section-title" style={{ margin: 0 }}>
                歷屆高頻統計（民國 {MOEX_MIN_ROC_YEAR}–{latestRocYear} 年動態範圍 · 嚴格去重同一試卷副本、排除 AI 與跑台延伸題）
              </h3>
              <div className="row" style={{ gap: 6 }}>
                <button
                  className={`btn btn-sm ${freqSourceScope === 'moex_official' ? 'btn-primary' : ''}`}
                  onClick={() => setFreqSourceScope('moex_official')}
                >
                  醫師國考官方原題
                </button>
                <button
                  className={`btn btn-sm ${freqSourceScope === 'school_past' ? 'btn-primary' : ''}`}
                  onClick={() => setFreqSourceScope('school_past')}
                >
                  校內考古題
                </button>
              </div>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>知識點</th>
                    <th>已配對卷數／可練卷數</th>
                    <th>至少有一卷可練</th>
                    <th>無可練試卷年份</th>
                    <th>SRS 下次複習排程（可手調）</th>
                  </tr>
                </thead>
                <tbody>
                  {knowledgePoints.map((kp) => {
                    const freq = computeHighFrequencyStats(
                      kp.id,
                      examPapers,
                      questions,
                      {
                        startYear: MOEX_MIN_ROC_YEAR,
                        endYear: latestRocYear,
                      },
                      {
                        sourceCategory: freqSourceScope,
                        excludeTestFixtures: freqSourceScope === 'moex_official',
                        verifiedOnly: freqSourceScope === 'moex_official',
                      }
                    );
                    const srs = srsStates.find((s) => s.knowledgePointId === kp.id);
                    return (
                      <tr key={kp.id}>
                        <td>
                          <strong>[{kp.subject}]</strong> {kp.titleZh}
                        </td>
                        <td>{freqSourceScope === 'moex_official'
                          ? (freq.numeratorSittings ? `${freq.numeratorSittings} / ${freq.denominatorSittings}（配對未必完整）` : '尚無配對，不能推定未考')
                          : freq.rateDisplay}</td>
                        <td>{freq.coveredYears.join(', ') || '無'}</td>
                        <td>
                          {freq.missingYears.length ? freq.missingYears.join('、') + '（共 ' + freq.missingYears.length + ' 年）' : '各年皆有可練卷，完整性請看補缺頁'}
                        </td>
                        <td>
                          {srs ? (
                            <div className="row" style={{ gap: 6 }}>
                              <span className="small">
                                間隔 {srs.stabilityDays} 天（到期：{srs.dueAt.slice(0, 10)}）
                              </span>
                              <button
                                className="btn btn-sm"
                                onClick={() => onUpdateSrs(overrideSrsDueDays(srs, 1))}
                              >
                                改明天
                              </button>
                              <button
                                className="btn btn-sm"
                                onClick={() => onUpdateSrs(overrideSrsDueDays(srs, 7))}
                              >
                                改 7 天後
                              </button>
                            </div>
                          ) : (
                            '尚未排程'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Private Real Exam Score Log */}
          <section className="card stack-md">
            <h3 className="section-title" style={{ margin: 0 }}>
              校內實考成績與本人實際名次私人紀錄（追蹤模考落差，絕不推測班級分布）
            </h3>
            <div className="row">
              <input
                className="input"
                style={{ maxWidth: 220 }}
                placeholder="考試名稱（如：大二下肌骨期中）"
                value={realTitle}
                onChange={(e) => setRealTitle(e.target.value)}
              />
              <input
                className="input"
                style={{ maxWidth: 110 }}
                type="number"
                placeholder="實考分數"
                value={realScore}
                onChange={(e) => setRealScore(e.target.value)}
              />
              <input
                className="input"
                style={{ maxWidth: 90 }}
                type="number"
                placeholder="滿分"
                value={realMax}
                onChange={(e) => setRealMax(e.target.value)}
              />
              <input
                className="input"
                style={{ maxWidth: 120 }}
                type="number"
                placeholder="實際名次（選填）"
                value={realRank}
                onChange={(e) => setRealRank(e.target.value)}
              />
              <button
                className="btn btn-primary btn-sm"
                onClick={async () => {
                  if (!realTitle || !realScore) return;
                  await onAddRealExamRecord({
                    id: generateEventId('real'),
                    title: realTitle,
                    examDate: new Date().toISOString().slice(0, 10),
                    subject: 'MUS',
                    actualScore: Number(realScore),
                    maxScore: Number(realMax) || 100,
                    actualRank: realRank ? Number(realRank) : undefined,
                    relatedMockScore: report.mockScorePercentage ?? undefined,
                  });
                  setRealTitle('');
                  setRealScore('');
                  setRealRank('');
                }}
              >
                <Plus size={14} /> 新增實考紀錄
              </button>
            </div>
            {realExamRecords.length > 0 && (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>日期</th>
                      <th>考試名稱</th>
                      <th>實考分數</th>
                      <th>本人實際名次</th>
                      <th>當時模考率</th>
                    </tr>
                  </thead>
                  <tbody>
                    {realExamRecords.map((r) => (
                      <tr key={r.id}>
                        <td>{r.examDate}</td>
                        <td>{r.title}</td>
                        <td>
                          {r.actualScore} / {r.maxScore}
                        </td>
                        <td>{r.actualRank ? `第 ${r.actualRank} 名` : '未填'}</td>
                        <td>{r.relatedMockScore !== undefined ? `${r.relatedMockScore}%` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
