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
  ShieldAlert,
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
import { MOEX_MIN_ROC_YEAR, getCurrentTaipeiRocYear } from '../engines/moexExamEngine';
import { MoexOfficialImportPanel } from './MoexOfficialImportPanel';

interface Props {
  questions: Question[];
  examPapers: ExamPaper[];
  knowledgePoints: KnowledgePoint[];
  attempts: AttemptRecord[];
  srsStates: SrsState[];
  realExamRecords: RealExamRecord[];
  bookmarks: VideoBookmark[];
  deviceId: string;
  initialMode?: 'study' | 'mock_exam' | 'wrong_review' | 'analytics' | 'moex_import';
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
  forgetting: '遺忘',
  confusion: '觀念混淆',
  english_term: '英文術語',
  visual_spatial: '圖像空間',
  clinical_reasoning: '臨床推論',
  careless: '粗心',
  disputed: '試題爭議',
};

export const QuestionBankCenter: React.FC<Props> = ({
  questions,
  examPapers,
  knowledgePoints,
  attempts,
  srsStates,
  realExamRecords,
  bookmarks,
  deviceId,
  initialMode = 'study',
  onRecordAttempt,
  onUpdateSrs,
  onAddRealExamRecord,
  onRefreshFromDb,
  onJumpToMaterial,
  onJumpToBookmark,
  onJumpToLab,
}) => {
  const latestRocYear = useMemo(() => getCurrentTaipeiRocYear(), []);
  const [mode, setMode] = useState<'study' | 'mock_exam' | 'wrong_review' | 'analytics' | 'moex_import'>(initialMode);
  const [subjectFilter, setSubjectFilter] = useState<'ALL' | SubjectCode>('ALL');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | QuestionSourceCategory>('ALL');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [sittingFilter, setSittingFilter] = useState<string>('ALL');
  const [kpFilter, setKpFilter] = useState<string>('ALL');
  const [freqSourceScope, setFreqSourceScope] = useState<'moex_official' | 'school_past'>('moex_official');
  const [unseenOnly, setUnseenOnly] = useState(false);

  const [currentIdx, setCurrentIdx] = useState(0);
  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
  const [confidence, setConfidence] = useState<1 | 2 | 3>(2);
  const [usedHint, setUsedHint] = useState(false);
  const [reviewed, setReviewed] = useState<Question>();
  const submitted=!!reviewed;
  const [selectedErrorReasons, setSelectedErrorReasons] = useState<ErrorReason[]>([]);
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);
  const [startedAtMs, setStartedAtMs] = useState(Date.now());

  // Mock Exam state (hides all hints & answers before submit)
  const [mockAnswers, setMockAnswers] = useState<Record<string, string[]>>({});
  const [mockReview, setMockReview] = useState<Question[]>();
  const mockSubmitted=!!mockReview;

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

  const paperMap = useMemo(() => new Map(examPapers.map((p) => [p.id, p])), [examPapers]);

  // Routine practice strictly excludes holdout mock exam papers
  const routineQuestions = useMemo(
    () => filterRoutinePracticeQuestions(questions, examPapers),
    [questions, examPapers]
  );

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
  ]);

  const activeQuestion = reviewed ?? filteredQuestions[currentIdx] ?? filteredQuestions[0];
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
      exposureType,
      errorReasons: evalRes.creditType === 'incorrect' ? selectedErrorReasons : [],
      durationMs: Math.max(1000, Date.now() - startedAtMs),
      questionVersion: 'v1',
      mode: mode === 'wrong_review' ? 'wrong_review' : 'study',
      createdAt: new Date().toISOString(),
    };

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
        recallPassed: evalRes.creditType === 'earned',
        variantQuestionCorrect: evalRes.creditType === 'earned',
        usedHint,
        exposureType,
        creditType: evalRes.creditType,
        wasHighConfidenceMisconception: wasHighConfWrongBefore && evalRes.creditType === 'earned',
      });
      nextSrs = srsRes.nextState;
      feedbackMsg =
        srsRes.masteryAdvancementBlockedReason ??
        srsRes.rewardMessage ??
        `已更新知識點排程：下次複習間隔 ${srsRes.nextState.stabilityDays} 天`;
    }

    await onRecordAttempt(attempt, nextSrs);
    setReviewed(activeQuestion);
    setLastFeedback(feedbackMsg);
  };

  const handleSubmitMockExam = async () => {
    const sessionId = generateEventId('mock');
    for (const q of filteredQuestions) {
      const chosen = mockAnswers[q.id] ?? [];
      const evalRes = evaluateAnswer(q.scoringRule, chosen, q.pointsWeight ?? 1.25);
      const exposureType: ExposureType = seenQuestionIds.has(q.id) ? 'seen_exact' : 'unseen';
      await onRecordAttempt({
        id: generateEventId('att'),
        eventId: generateEventId('evt_mock_att'),
        deviceId,
        questionId: q.id,
        knowledgePointIds: q.knowledgePointIds,
        selectedLabels: chosen,
        isCorrect: evalRes.isCorrectForScore,
        creditType: evalRes.creditType,
        pointsEarned: evalRes.pointsEarned,
        pointsPossible: evalRes.pointsPossible,
        confidence: 2,
        usedHint: false,
        exposureType,
        errorReasons: [],
        durationMs: 30_000,
        questionVersion: 'v1',
        mode: 'mock_exam',
        mockSessionId: sessionId,
        createdAt: new Date().toISOString(),
      });
    }
    setMockReview(filteredQuestions);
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
    setReviewed(undefined);
    setSelectedErrorReasons([]);
    setLastFeedback(null);
    setStartedAtMs(Date.now());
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
              setMode('mock_exam');
              setMockReview(undefined);
              setMockAnswers({});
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
        <div onChangeCapture={()=>{setReviewed(undefined);setSelectedLabels([]);setMockReview(undefined);setUsedHint(false)}} className="card row" style={{ flexWrap: 'wrap', gap: 8 }}>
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
      {(mode === 'study' || mode === 'wrong_review') && (
        <section className="card stack-md">
          {!activeQuestion ? (
            <div className="notice-banner">
              目前篩選條件下無題目（若剛切換錯題模式，請先練習作答幾題）。
            </div>
          ) : (
            <>
              <div className="row-between">
                <div className="row">
                  <span className="badge badge-navy">{activeQuestion.yearSessionLabel}</span>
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

              <div style={{ fontSize: '1.04rem', fontWeight: 600 }}>{activeQuestion.stem}</div>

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
                  <div className="row">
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

                  <ExplanationCard lesson={questionLesson(activeQuestion,selectedLabels,SOURCE_LABELS[activeQuestion.sourceCategory])} jump={onJumpToMaterial}/>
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

      {/* Timed Mock Exam Mode */}
      {mode === 'mock_exam' && (
        <section className="card stack-md">
          <div className="row-between">
            <div className="stack-sm" style={{ gap: 2 }}>
              <h2 className="section-title" style={{ margin: 0 }}>
                <ShieldAlert size={18} /> 計時模考模式（含保留模考卷；交卷前嚴格隱藏解答與家教提示）
              </h2>
              <span className="small muted">
                共 {filteredQuestions.length} 題 · 已作答 {Object.keys(mockAnswers).length} 題
              </span>
            </div>
            {!mockSubmitted ? (
              <button className="btn btn-primary" onClick={handleSubmitMockExam}>
                正式交卷並依申覆規則計分
              </button>
            ) : (
              <span className="badge badge-ok">已交卷，成績已寫入分析儀表板</span>
            )}
          </div>

          {(mockReview??filteredQuestions).map((q, idx) => {
            const chosen = mockAnswers[q.id] ?? [];
            const evalRes = mockSubmitted
              ? evaluateAnswer(q.scoringRule, chosen, q.pointsWeight ?? 1.25)
              : null;
            return (
              <div key={q.id} className="card-subtle stack-sm">
                <div className="row-between">
                  <strong>
                    第 {idx + 1} 題 · {q.yearSessionLabel}
                  </strong>
                  {evalRes && (
                    <span
                      className={`badge ${
                        evalRes.creditType === 'earned'
                          ? 'badge-ok'
                          : evalRes.creditType === 'bonus_all_credit'
                            ? 'badge-warn'
                            : 'badge-danger'
                      }`}
                    >
                      {evalRes.pointsEarned} / {evalRes.pointsPossible} 分（{evalRes.creditType}）
                    </span>
                  )}
                </div>
                <div>{q.stem}</div>
                <div className="row" style={{ gap: 8 }}>
                  {q.options.map((opt) => {
                    const active = chosen.includes(opt.label);
                    return (
                      <button
                        key={opt.optionId}
                        disabled={mockSubmitted}
                        className={`btn btn-sm ${active ? 'btn-active' : ''}`}
                        onClick={() => {
                          setMockAnswers((prev) => {
                            const cur = prev[q.id] ?? [];
                            const next =
                              q.scoringRule.type === 'any_or_combo'
                                ? cur.includes(opt.label)
                                  ? cur.filter((x) => x !== opt.label)
                                  : [...cur, opt.label]
                                : [opt.label];
                            return { ...prev, [q.id]: next };
                          });
                        }}
                      >
                        ({opt.label}) {opt.text}
                      </button>
                    );
                  })}
                </div>
                {evalRes&&<ExplanationCard lesson={questionLesson(q,chosen,SOURCE_LABELS[q.sourceCategory])} jump={onJumpToMaterial}/>}
              </div>
            );
          })}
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
