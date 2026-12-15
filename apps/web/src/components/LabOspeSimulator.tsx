import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  LabCourseConfig,
  LabOspeQuestion,
  LabPracticeAttempt,
  LabSlideSpecimen,
} from '../types/labModels';
import {
  OSPE_QUESTION_TYPE_LABELS,
  gradeOspeTextAnswer,
  isPointInsideNormalizedBox,
  isSpecimenEligibleForFormalOspe,
  isUnseenTransferSpecimen,
  sanitizeSpecimenForFormalOspe,
} from '../engines/labAtlasEngine';

interface Props {
  courseConfig: LabCourseConfig;
  specimens: LabSlideSpecimen[];
  questions: LabOspeQuestion[];
  priorAttempts: LabPracticeAttempt[];
  onRecordAttempt: (attempt: LabPracticeAttempt, specimen: LabSlideSpecimen) => Promise<void>;
}

interface ActiveStationItem {
  question: LabOspeQuestion;
  specimen: LabSlideSpecimen;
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
  confidence: 1 | 2 | 3;
  durationMs: number;
  timedOut: boolean;
  explanation: string;
  manualOverride?: 'correct' | 'incorrect';
}

function playStationBeep(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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

export const LabOspeSimulator: React.FC<Props> = ({
  courseConfig,
  specimens,
  questions,
  priorAttempts,
  onRecordAttempt,
}) => {
  // Configurable OSPE parameters
  const [mode, setMode] = useState<'ospe_practice' | 'ospe_exam'>('ospe_practice');
  const [secondsPerStation, setSecondsPerStation] = useState<number>(30);
  const [customSeconds, setCustomSeconds] = useState<string>('30');
  const [stationCount, setStationCount] = useState<number>(10);
  const [customStations, setCustomStations] = useState<string>('10');
  const [selectedScopeId, setSelectedScopeId] = useState<string>('all');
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
  const [confidence, setConfidence] = useState<1 | 2 | 3>(2);
  const [results, setResults] = useState<StationAnswerRecord[]>([]);
  const stationStartMsRef = useRef<number>(Date.now());
  const imgRef = useRef<HTMLImageElement | null>(null);

  const specMap = useMemo(() => new Map(specimens.map((s) => [s.id, s])), [specimens]);

  // Build eligible question pool (strictly blocks unverified or unmasked embedded-answer specimens in formal mode!)
  const { eligiblePool, blockedReasons } = useMemo(() => {
    const ok: ActiveStationItem[] = [];
    const blocked: string[] = [];
    for (const q of questions) {
      if (selectedScopeId !== 'all' && q.examScopeId !== selectedScopeId) continue;
      const spec = specMap.get(q.specimenId);
      if (!spec) continue;
      const check = isSpecimenEligibleForFormalOspe(spec);
      if (!check.eligible) {
        blocked.push(`${q.unitName}: ${check.reason}`);
        continue;
      }
      ok.push({ question: q, specimen: spec });
    }
    return { eligiblePool: ok, blockedReasons: blocked };
  }, [questions, specMap, selectedScopeId]);

  const activeStation = stations[currentIdx];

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

  // Countdown timer & auto-advance station
  useEffect(() => {
    if (phase !== 'running' || paused) return;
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
    const chosen = pool.slice(0, Math.min(stationCount, pool.length));
    setStations(chosen);
    setCurrentIdx(0);
    setRemainingSec(secondsPerStation);
    setPaused(false);
    setSubInputs({});
    setSubClickCoords({});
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
      let userText = (subInputs[sq.id] ?? '').trim();

      if (st.question.questionType === 'click_target_structure' && sq.targetBox) {
        const clickPt = subClickCoords[sq.id];
        if (!clickPt) {
          outcome = timedOut ? 'timeout' : 'blank';
          userText = '（未點選座標）';
        } else {
          const hit = isPointInsideNormalizedBox(clickPt.u, clickPt.v, sq.targetBox);
          outcome = hit ? 'correct' : 'incorrect';
          userText = `座標 (${(clickPt.u * 100).toFixed(0)}%, ${(clickPt.v * 100).toFixed(0)}%)`;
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
        confidence,
        durationMs: elapsedMs,
        timedOut,
        explanation: sq.explanation,
      };
      stationRecords.push(rec);

      const attempt: LabPracticeAttempt = {
        id: `ospe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        specimenId: st.specimen.id,
        originImageGroupId: st.specimen.originImageGroupId,
        structureKey: `${st.specimen.courseId}::${st.specimen.nameEn || st.specimen.nameZh || st.specimen.id}`,
        questionId: st.question.id,
        courseId: st.specimen.courseId,
        unitName: st.specimen.unitName,
        mode,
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
              正式模擬考嚴格防答案洩漏（不顯示檔名、網址、教材標題與原圖預設說明），且僅納入手動核對完成與確認答案遮罩的真實切片。
            </div>
          </div>
          <span className={`badge ${eligiblePool.length > 0 ? 'badge-ok' : 'badge-warn'}`}>
            合格跑台題數：{eligiblePool.length} 題
          </span>
        </div>

        <div className="grid-2 small">
          <div className="card-subtle stack-sm">
            <strong>1. 考試模式與換站計時</strong>
            <div className="row" style={{ gap: 8 }}>
              <label className="row" style={{ gap: 4 }}>
                <input type="radio" checked={mode === 'ospe_practice'} onChange={() => setMode('ospe_practice')} />
                練習模式（可暫停）
              </label>
              <label className="row" style={{ gap: 4 }}>
                <input type="radio" checked={mode === 'ospe_exam'} onChange={() => setMode('ospe_exam')} />
                正式模擬考（不可返回，結束統一公布答案）
              </label>
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span>每站秒數：</span>
              {[15, 20, 30, 45, 60, 90].map((s) => (
                <button
                  key={s}
                  className={`btn btn-sm ${secondsPerStation === s ? 'btn-primary' : ''}`}
                  onClick={() => { setSecondsPerStation(s); setCustomSeconds(String(s)); }}
                >
                  {s}s
                </button>
              ))}
              <input
                className="input"
                type="number"
                min={5}
                max={300}
                style={{ width: 72 }}
                value={customSeconds}
                onChange={(e) => {
                  setCustomSeconds(e.target.value);
                  const n = Number(e.target.value);
                  if (n >= 5 && n <= 300) setSecondsPerStation(n);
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
                  onClick={() => { setStationCount(n); setCustomStations(String(n)); }}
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
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <select
                className="select"
                style={{ width: 200 }}
                value={selectedScopeId}
                onChange={(e) => setSelectedScopeId(e.target.value)}
              >
                <option value="all">全部考試範圍</option>
                {courseConfig.examScopes.map((sc) => (
                  <option key={sc.id} value={sc.id}>{sc.name}</option>
                ))}
              </select>
              <label className="row" style={{ gap: 4 }}>
                <input type="checkbox" checked={randomizeOrder} onChange={(e) => setRandomizeOrder(e.target.checked)} />
                隨機排序
              </label>
              <label className="row" style={{ gap: 4 }}>
                <input type="checkbox" checked={soundEnabled} onChange={(e) => setSoundEnabled(e.target.checked)} />
                換站提示音
              </label>
            </div>
          </div>
        </div>

        {blockedReasons.length > 0 && (
          <div className="notice-banner notice-warn small">
            <ShieldAlert size={14} style={{ verticalAlign: 'middle' }} /> 有 {blockedReasons.length} 題因「尚未核對圖片與答案」或「原圖內嵌答案遮罩未確認」被安全攔截，不納入正式跑台。
          </div>
        )}

        <div>
          <button
            id="btn-start-ospe-run"
            className="btn btn-primary"
            disabled={eligiblePool.length === 0}
            onClick={handleStartExam}
          >
            <Play size={15} /> 開始 OSPE {mode === 'ospe_exam' ? '正式模擬考' : '練習跑台'}（{Math.min(stationCount, eligiblePool.length)} 站 · 每站 {secondsPerStation} 秒）
          </button>
        </div>
      </div>
    );
  }

  if (phase === 'running' && activeStation) {
    // Strictly sanitized view — ZERO filename, URL, title, or answer leakage!
    const sanitized = sanitizeSpecimenForFormalOspe(activeStation.specimen, currentIdx + 1);
    return (
      <div className="card stack-md">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="row" style={{ gap: 8 }}>
            <span className="badge badge-navy">
              第 {sanitized.stationNumber} / {stations.length} 站
            </span>
            <span className="badge">
              {OSPE_QUESTION_TYPE_LABELS[activeStation.question.questionType]}
            </span>
            <span className="badge">🔬 光學倍率：{sanitized.opticalMagnification}</span>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <span
              className={`badge ${remainingSec <= 5 ? 'badge-danger' : 'badge-ok'}`}
              style={{ fontSize: 15, fontFamily: 'var(--font-mono)' }}
            >
              <Clock size={14} /> {remainingSec}s
            </span>
            <button className="btn btn-sm" onClick={() => setSoundEnabled((v) => !v)}>
              {soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
            </button>
            {mode === 'ospe_practice' && (
              <button className="btn btn-sm" onClick={() => setPaused((p) => !p)}>
                {paused ? <><Play size={13} /> 繼續</> : <><Pause size={13} /> 暫停</>}
              </button>
            )}
          </div>
        </div>

        {/* Sanitized Image Canvas with Confirmed Answer Masks & Exam Arrows ONLY */}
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
                style={{ display: 'block', maxWidth: '100%', maxHeight: 420, cursor: activeStation.question.questionType === 'click_target_structure' ? 'crosshair' : 'default' }}
                onClick={(e) => {
                  if (activeStation.question.questionType !== 'click_target_structure' || !imgRef.current) return;
                  const rect = imgRef.current.getBoundingClientRect();
                  const u = (e.clientX - rect.left) / rect.width;
                  const v = (e.clientY - rect.top) / rect.height;
                  const firstSq = activeStation.question.subQuestions[0];
                  if (firstSq) {
                    setSubClickCoords((prev) => ({ ...prev, [firstSq.id]: { u, v } }));
                  }
                }}
              />
            )}
            <svg
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
            >
              {sanitized.examAnnotations.map((ann) =>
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
            </svg>
          </div>
        </div>

        {/* Sub-questions (Supports multiple arrows & multiple questions per station!) */}
        <div className="stack-sm">
          {activeStation.question.subQuestions.map((sq, i) => (
            <div key={sq.id} className="card-subtle stack-xs">
              <strong className="small">
                {sq.arrowLabel ? `[${sq.arrowLabel}] ` : `小題 ${i + 1}：`}
                {sq.promptZh}
              </strong>
              {activeStation.question.questionType === 'click_target_structure' ? (
                <div className="small muted">
                  {subClickCoords[sq.id]
                    ? `已點選座標：(${(subClickCoords[sq.id].u * 100).toFixed(0)}%, ${(subClickCoords[sq.id].v * 100).toFixed(0)}%)`
                    : '請直接點擊上方切片影像中的指定構造位置。'}
                </div>
              ) : (
                <input
                  className="input"
                  value={subInputs[sq.id] ?? ''}
                  onChange={(e) => setSubInputs((prev) => ({ ...prev, [sq.id]: e.target.value }))}
                  placeholder="輸入中文、英文或中英混合答案..."
                />
              )}
            </div>
          ))}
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
          <button
            className="btn btn-primary"
            onClick={() => void handleCommitAndAdvance(false)}
          >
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
            得分：{correctCount} / {results.length}（{results.length > 0 ? Math.round((correctCount / results.length) * 100) : 0}%）｜ 所有錯題、超時與空白均已自動寫入個人錯題本與 FSRS 間隔排程。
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
                      ? '部分正確（待覆核）'
                      : r.timedOut
                        ? '超時'
                        : effective === 'blank'
                          ? '空白'
                          : '錯誤'}
                </span>
              </div>
              <div>
                你的作答：<code>{r.userAnswer || '（空白）'}</code> ｜ 標準答案：<strong>{r.expectedAnswers.join(' / ')}</strong> ｜ 耗時：{(r.durationMs / 1000).toFixed(1)}s
              </div>
              {r.explanation && <div className="muted">解析：{r.explanation}</div>}
              {(r.needsManualReview || r.outcome === 'partial' || r.outcome === 'incorrect') && (
                <div className="row" style={{ gap: 6 }}>
                  <span className="muted">本人覆核：</span>
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      setResults((prev) =>
                        prev.map((item, idx) => (idx === i ? { ...item, manualOverride: 'correct' } : item))
                      )
                    }
                  >
                    判定正確
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() =>
                      setResults((prev) =>
                        prev.map((item, idx) => (idx === i ? { ...item, manualOverride: 'incorrect' } : item))
                      )
                    }
                  >
                    判定錯誤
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
