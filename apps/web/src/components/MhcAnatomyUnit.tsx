import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  HelpCircle,
  Layers,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import {
  MHC_AUTHORITY_SOURCES,
  MHC_DIAGRAM_DISCLAIMER,
  MHC_INTERACTIVE_STAGES,
  MHC_MAX_QUIZ_QUESTIONS,
  MHC_RECALL_QUIZ,
  findLocalAuthorizedMhcMatches,
  type LocalMhcPageMatch,
  type MhcViewMode,
} from '../engines/mhcAnatomyUnitData';
import { db } from '../db/medatlasDb';

interface Props {
  onReturnToOrigin?: () => void;
  returnLabel?: string;
}

export const MhcAnatomyUnit: React.FC<Props> = ({
  onReturnToOrigin,
  returnLabel = '返回原頁／閱讀進度',
}) => {
  const [viewMode, setViewMode] = useState<MhcViewMode>('compare');
  const [stepIdx, setStepIdx] = useState(0); // 0..3
  const [hideLabels, setHideLabels] = useState(false);
  const [showQuiz, setShowQuiz] = useState(false);
  const [quizIdx, setQuizIdx] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, string>>({});
  const [localMatches, setLocalMatches] = useState<LocalMhcPageMatch[]>([]);
  const [localScanDone, setLocalScanDone] = useState(false);

  const stage = MHC_INTERACTIVE_STAGES[stepIdx] ?? MHC_INTERACTIVE_STAGES[0];
  const quizQuestions = useMemo(() => MHC_RECALL_QUIZ.slice(0, MHC_MAX_QUIZ_QUESTIONS), []);
  const currentQuiz = quizQuestions[quizIdx] ?? quizQuestions[0];

  // Query ONLY the user's local IndexedDB authorized page-text index (never fabricate pages!)
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const indices = await db.materialKnowledgeIndices.toArray();
        const indexedPages: Array<{ materialTitle: string; pageNum: number; text: string }> = [];
        for (const rec of indices) {
          if (rec.status !== 'indexed' || !rec.pageTextIndex) continue;
          if (rec.materialId.startsWith('mat_immuno_mhc_slides')) continue;
          for (const [pageKey, entry] of Object.entries(rec.pageTextIndex)) {
            const pageNum = Number(pageKey);
            if (!Number.isInteger(pageNum) || pageNum < 1 || !entry?.text) continue;
            indexedPages.push({
              materialTitle: rec.name || rec.materialId,
              pageNum,
              text: entry.text,
            });
          }
        }
        const found = findLocalAuthorizedMhcMatches(indexedPages, [
          'TAP1',
          'TAP2',
          'HLA-DM',
          'CD74',
          'CLIP',
          'cross-presentation',
          '交叉呈現',
          'MHC',
        ]);
        if (alive) {
          setLocalMatches(found);
          setLocalScanDone(true);
        }
      } catch {
        if (alive) {
          setLocalMatches([]);
          setLocalScanDone(true);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const isHighlighted = (nodeId: string) => stage.highlightNodeIds.includes(nodeId);
  const dimMhc1 = viewMode === 'mhc2';
  const dimMhc2 = viewMode === 'mhc1';
  const highlightCross = viewMode === 'cross_presentation' || isHighlighted('cross_bridge');

  const answeredCount = Object.keys(selectedAnswers).length;
  const correctCount = quizQuestions.filter((q) => selectedAnswers[q.id] === q.correctOptionId).length;
  const currentSelected = selectedAnswers[currentQuiz.id];

  const labelText = (full: string, hiddenPlaceholder: string) => (hideLabels ? hiddenPlaceholder : full);

  return (
    <div className="stack-md" id="mhc-anatomy-unit">
      {/* Top Action & Teaching Schematic Disclaimer */}
      <div className="card stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {onReturnToOrigin && (
              <button
                id="btn-mhc-return-origin"
                className="btn btn-sm"
                style={{ minHeight: 40 }}
                onClick={onReturnToOrigin}
              >
                <ArrowLeft size={14} /> {returnLabel}
              </button>
            )}
            <h2 className="section-title" style={{ margin: 0 }}>
              <Layers size={18} /> MHC 與抗原呈現互動學習單元
            </h2>
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button
              id="btn-mhc-toggle-labels"
              className={`btn btn-sm ${hideLabels ? 'btn-primary' : ''}`}
              style={{ minHeight: 40 }}
              onClick={() => setHideLabels((v) => !v)}
            >
              {hideLabels ? <Eye size={14} /> : <EyeOff size={14} />}
              {hideLabels ? '顯示圖上標籤' : '隱藏標籤（自我回想）'}
            </button>
            <button
              id="btn-mhc-toggle-quiz"
              className={`btn btn-sm ${showQuiz ? 'btn-primary' : ''}`}
              style={{ minHeight: 40 }}
              onClick={() => setShowQuiz((v) => !v)}
            >
              <HelpCircle size={14} /> {showQuiz ? '返回互動圖' : `自我回想測驗（${quizQuestions.length} 題）`}
            </button>
          </div>
        </div>

        <div
          className="small"
          style={{
            padding: '0.5rem 0.75rem',
            borderRadius: 8,
            background: 'rgba(15, 118, 110, 0.08)',
            border: '1px solid var(--brand-mist, #0f766e)',
          }}
        >
          <strong>{MHC_DIAGRAM_DISCLAIMER}</strong>
        </div>

        {/* Pathway Mode Selector & 4-Step Controls */}
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} role="group" aria-label="抗原呈現路徑切換">
            {([
              ['compare', '雙路徑對照（MHC I vs II）'],
              ['mhc1', '聚焦 MHC Class I（胞內→CD8+）'],
              ['mhc2', '聚焦 MHC Class II（外源→CD4+）'],
              ['cross_presentation', '例外路徑：交叉呈現（cDC1）'],
            ] as const).map(([modeKey, label]) => (
              <button
                key={modeKey}
                className={`btn btn-sm ${viewMode === modeKey ? 'btn-primary' : ''}`}
                style={{ minHeight: 38 }}
                onClick={() => setViewMode(modeKey)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }} role="group" aria-label="逐步顯示步驟">
            {MHC_INTERACTIVE_STAGES.map((st, idx) => (
              <button
                key={st.step}
                className={`btn btn-sm ${stepIdx === idx ? 'btn-primary' : ''}`}
                style={{ minHeight: 38 }}
                onClick={() => setStepIdx(idx)}
              >
                步驟 {st.step}
              </button>
            ))}
            <button
              className="btn btn-sm"
              style={{ minHeight: 38 }}
              onClick={() => {
                setStepIdx(0);
                setViewMode('compare');
                setHideLabels(false);
              }}
              title="重設步驟與標籤"
            >
              <RotateCcw size={13} /> 重設
            </button>
          </div>
        </div>
      </div>

      {/* Interactive Scalable Vector Schematic OR Self-Recall Quiz */}
      {!showQuiz ? (
        <div className="stack-md">
          {/* Original Scalable Vector Diagram (Zero External Assets, Dark-Mode & Reduced-Motion Friendly) */}
          <section className="card stack-sm" aria-label="MHC 抗原呈現教學示意圖">
            <div className="row-between small" style={{ flexWrap: 'wrap', gap: 6 }}>
              <strong>
                步驟 {stage.step} / {MHC_INTERACTIVE_STAGES.length}：{stage.titleZh}（{stage.titleEn}）
              </strong>
              <span className="muted">參考依據：{stage.authorityRef}</span>
            </div>

            <div style={{ width: '100%', overflowX: 'auto' }}>
              <svg
                viewBox="0 0 860 430"
                role="img"
                aria-label="MHC Class I 與 Class II 抗原呈現路徑及交叉呈現教學示意圖"
                style={{
                  width: '100%',
                  minWidth: 320,
                  height: 'auto',
                  display: 'block',
                  borderRadius: 12,
                  background: 'var(--bg-subtle, #f8fafc)',
                  border: '1px solid var(--border, #cbd5e1)',
                }}
              >
                <defs>
                  <marker id="mhc-arrow-teal" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#0f766e" />
                  </marker>
                  <marker id="mhc-arrow-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#b45309" />
                  </marker>
                  <marker id="mhc-arrow-violet" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="#6d28d9" />
                  </marker>
                </defs>

                {/* Cell Membrane Boundary */}
                <rect x="24" y="68" width="812" height="340" rx="26" fill="none" stroke="#64748b" strokeWidth="2.5" strokeDasharray="8 5" />
                <text x="42" y="92" fontSize="12" fontWeight="700" fill="currentColor" opacity="0.7">
                  {labelText('抗原呈現細胞（APC）細胞膜與胞質區隔 · 教學示意圖', '細胞區隔（已隱藏標籤）')}
                </text>

                {/* Top T-Cell Recognition Zone */}
                <g opacity={dimMhc1 ? 0.25 : 1}>
                  <rect
                    x="95"
                    y="12"
                    width="240"
                    height="46"
                    rx="12"
                    fill={isHighlighted('surface_mhc1') ? '#0f766e' : '#ccfbf1'}
                    stroke="#0f766e"
                    strokeWidth="2"
                  />
                  <text
                    x="215"
                    y="33"
                    textAnchor="middle"
                    fontSize="13"
                    fontWeight="700"
                    fill={isHighlighted('surface_mhc1') ? '#ffffff' : '#134e4a'}
                  >
                    {labelText('MHC Class I → CD8+ 胞殺性 T 細胞', '??? → CD? T 細胞')}
                  </text>
                  <text
                    x="215"
                    y="49"
                    textAnchor="middle"
                    fontSize="10.5"
                    fill={isHighlighted('surface_mhc1') ? '#e2e8f0' : '#115e59'}
                  >
                    {labelText('幾乎所有有核細胞 · CD8 結合 α3 區', '（點擊上方顯示標籤）')}
                  </text>
                </g>

                <g opacity={dimMhc2 ? 0.25 : 1}>
                  <rect
                    x="525"
                    y="12"
                    width="245"
                    height="46"
                    rx="12"
                    fill={isHighlighted('surface_mhc2') ? '#b45309' : '#fef3c7'}
                    stroke="#b45309"
                    strokeWidth="2"
                  />
                  <text
                    x="647"
                    y="33"
                    textAnchor="middle"
                    fontSize="13"
                    fontWeight="700"
                    fill={isHighlighted('surface_mhc2') ? '#ffffff' : '#78350f'}
                  >
                    {labelText('MHC Class II → CD4+ 輔助性 T 細胞', '??? → CD? T 細胞')}
                  </text>
                  <text
                    x="647"
                    y="49"
                    textAnchor="middle"
                    fontSize="10.5"
                    fill={isHighlighted('surface_mhc2') ? '#fef3c7' : '#92400e'}
                  >
                    {labelText('專業 APC（DC / 巨噬 / B）· CD4 結合 β2 區', '（點擊上方顯示標籤）')}
                  </text>
                </g>

                {/* LEFT: MHC Class I Endogenous Pathway */}
                <g opacity={dimMhc1 ? 0.22 : 1}>
                  {/* Proteasome */}
                  <rect
                    x="65"
                    y="305"
                    width="190"
                    height="78"
                    rx="14"
                    fill={isHighlighted('proteasome') ? '#0f766e' : '#e0f2fe'}
                    stroke="#0369a1"
                    strokeWidth={isHighlighted('proteasome') ? 3 : 1.5}
                  />
                  <text x="160" y="335" textAnchor="middle" fontSize="13" fontWeight="700" fill={isHighlighted('proteasome') ? '#fff' : '#0c4a6e'}>
                    {labelText('1. 蛋白酶體 (Proteasome)', '1. [胞質降解酵素複合體]')}
                  </text>
                  <text x="160" y="357" textAnchor="middle" fontSize="11" fill={isHighlighted('proteasome') ? '#e0f2fe' : '#075985'}>
                    {labelText('胞內病毒／異常蛋白 → 短胜肽', '（待自我回想）')}
                  </text>

                  {/* TAP1/2 */}
                  <rect
                    x="95"
                    y="218"
                    width="130"
                    height="50"
                    rx="10"
                    fill={isHighlighted('tap') ? '#0d9488' : '#ccfbf1'}
                    stroke="#0f766e"
                    strokeWidth={isHighlighted('tap') ? 3 : 1.5}
                  />
                  <text x="160" y="242" textAnchor="middle" fontSize="13" fontWeight="700" fill={isHighlighted('tap') ? '#fff' : '#134e4a'}>
                    {labelText('2. TAP1 / TAP2', '2. [ER 膜轉運體]')}
                  </text>
                  <text x="160" y="258" textAnchor="middle" fontSize="10.5" fill={isHighlighted('tap') ? '#ccfbf1' : '#115e59'}>
                    {labelText('ATP 依賴運入 ER', '???')}
                  </text>

                  {/* ER MHC Class I Loading */}
                  <rect
                    x="65"
                    y="112"
                    width="240"
                    height="78"
                    rx="14"
                    fill={isHighlighted('er_mhc1') ? '#0f766e' : '#f0fdfa'}
                    stroke="#0f766e"
                    strokeWidth={isHighlighted('er_mhc1') ? 3 : 1.5}
                  />
                  <text x="185" y="140" textAnchor="middle" fontSize="13" fontWeight="700" fill={isHighlighted('er_mhc1') ? '#fff' : '#134e4a'}>
                    {labelText('3. 內質網 ER · MHC I + Tapasin', '3. [ER 裝載複合體]')}
                  </text>
                  <text x="185" y="160" textAnchor="middle" fontSize="11" fill={isHighlighted('er_mhc1') ? '#e2e8f0' : '#115e59'}>
                    {labelText('兩端封閉溝槽 · 結合 8–10 aa 胜肽', '溝槽特徵：???')}
                  </text>

                  {/* Arrows MHC I */}
                  <line x1="160" y1="305" x2="160" y2="272" stroke="#0f766e" strokeWidth="2.5" markerEnd="url(#mhc-arrow-teal)" />
                  <line x1="160" y1="218" x2="160" y2="194" stroke="#0f766e" strokeWidth="2.5" markerEnd="url(#mhc-arrow-teal)" />
                  <line x1="185" y1="112" x2="185" y2="62" stroke="#0f766e" strokeWidth="2.5" markerEnd="url(#mhc-arrow-teal)" />
                </g>

                {/* RIGHT: MHC Class II Exogenous Pathway */}
                <g opacity={dimMhc2 ? 0.22 : 1}>
                  {/* Endosome / Phagolysosome */}
                  <rect
                    x="590"
                    y="305"
                    width="210"
                    height="78"
                    rx="14"
                    fill={isHighlighted('endosome') ? '#b45309' : '#fef3c7'}
                    stroke="#b45309"
                    strokeWidth={isHighlighted('endosome') ? 3 : 1.5}
                  />
                  <text x="695" y="335" textAnchor="middle" fontSize="13" fontWeight="700" fill={isHighlighted('endosome') ? '#fff' : '#78350f'}>
                    {labelText('1. 內體／吞噬溶小體', '1. [外源抗原降解隔室]')}
                  </text>
                  <text x="695" y="357" textAnchor="middle" fontSize="11" fill={isHighlighted('endosome') ? '#fef3c7' : '#92400e'}>
                    {labelText('外源抗原經 Cathepsins 酸性降解', '（待自我回想）')}
                  </text>

                  {/* ER MHC II + Ii (CD74) */}
                  <rect
                    x="365"
                    y="214"
                    width="185"
                    height="62"
                    rx="12"
                    fill={isHighlighted('er_mhc2_ii') ? '#d97706' : '#fffbeb'}
                    stroke="#d97706"
                    strokeWidth={isHighlighted('er_mhc2_ii') ? 3 : 1.5}
                  />
                  <text x="457" y="240" textAnchor="middle" fontSize="12.5" fontWeight="700" fill={isHighlighted('er_mhc2_ii') ? '#fff' : '#78350f'}>
                    {labelText('2. ER：MHC II + Ii (CD74)', '2. [ER 保護鏈]')}
                  </text>
                  <text x="457" y="258" textAnchor="middle" fontSize="10.5" fill={isHighlighted('er_mhc2_ii') ? '#fef3c7' : '#92400e'}>
                    {labelText('保護溝槽、防提早結合內源肽', '???')}
                  </text>

                  {/* MIIC + CLIP + HLA-DM */}
                  <rect
                    x="555"
                    y="112"
                    width="245"
                    height="78"
                    rx="14"
                    fill={isHighlighted('miic_hladm') ? '#b45309' : '#fffbeb'}
                    stroke="#b45309"
                    strokeWidth={isHighlighted('miic_hladm') ? 3 : 1.5}
                  />
                  <text x="677" y="140" textAnchor="middle" fontSize="13" fontWeight="700" fill={isHighlighted('miic_hladm') ? '#fff' : '#78350f'}>
                    {labelText('3. MIIC · HLA-DM 移除 CLIP', '3. [胜肽交換催化分子]')}
                  </text>
                  <text x="677" y="160" textAnchor="middle" fontSize="11" fill={isHighlighted('miic_hladm') ? '#fef3c7' : '#92400e'}>
                    {labelText('兩端開放溝槽 · 結合 13–25 aa 胜肽', '溝槽特徵：???')}
                  </text>

                  {/* Arrows MHC II */}
                  <line x1="695" y1="305" x2="695" y2="194" stroke="#b45309" strokeWidth="2.5" markerEnd="url(#mhc-arrow-amber)" />
                  <line x1="550" y1="226" x2="588" y2="192" stroke="#b45309" strokeWidth="2.5" markerEnd="url(#mhc-arrow-amber)" />
                  <line x1="677" y1="112" x2="677" y2="62" stroke="#b45309" strokeWidth="2.5" markerEnd="url(#mhc-arrow-amber)" />
                </g>

                {/* EXCEPTION BRIDGE: Cross-Presentation (cDC1) */}
                <g opacity={highlightCross ? 1 : 0.55}>
                  <path
                    d="M 590 344 C 460 344, 385 344, 260 344"
                    fill="none"
                    stroke="#6d28d9"
                    strokeWidth={highlightCross ? 3 : 2}
                    strokeDasharray="6 4"
                    markerEnd="url(#mhc-arrow-violet)"
                  />
                  <rect x="335" y="316" width="185" height="46" rx="10" fill={highlightCross ? '#ede9fe' : '#f5f3ff'} stroke="#6d28d9" strokeWidth="1.5" />
                  <text x="427" y="336" textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#4c1d95">
                    {labelText('例外：交叉呈現 (cDC1)', '例外路徑：[???]')}
                  </text>
                  <text x="427" y="352" textAnchor="middle" fontSize="10" fill="#5b21b6">
                    {labelText('外源抗原 → 胞質／ER → MHC I', '（非絕對二分）')}
                  </text>
                </g>
              </svg>
            </div>

            {/* Step Narrative Comparison Cards */}
            <div className="grid-2">
              <div className="card-subtle stack-xs small" style={{ borderLeft: '4px solid #0f766e', opacity: dimMhc1 ? 0.55 : 1 }}>
                <strong>MHC Class I（胞內路徑）</strong>
                <div>{stage.mhc1Summary}</div>
              </div>
              <div className="card-subtle stack-xs small" style={{ borderLeft: '4px solid #b45309', opacity: dimMhc2 ? 0.55 : 1 }}>
                <strong>MHC Class II（外源路徑）</strong>
                <div>{stage.mhc2Summary}</div>
              </div>
            </div>

            <div className="card-subtle small" style={{ borderLeft: '4px solid #6d28d9' }}>
              <strong>例外與臨床補充：</strong> {stage.crossPresentationNote}
            </div>

            <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <button
                className="btn btn-sm"
                style={{ minHeight: 40 }}
                disabled={stepIdx === 0}
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
              >
                ← 上一步
              </button>
              <button
                className="btn btn-primary btn-sm"
                style={{ minHeight: 40 }}
                onClick={() => {
                  if (stepIdx + 1 < MHC_INTERACTIVE_STAGES.length) setStepIdx((i) => i + 1);
                  else setShowQuiz(true);
                }}
              >
                {stepIdx + 1 < MHC_INTERACTIVE_STAGES.length ? '下一步 →' : '完成 4 步驟 → 進入自我回想測驗'}
              </button>
            </div>
          </section>

          {/* Local-Only Authorized Material Page Cross-Reference (Zero Fabricated Pages) */}
          <section className="card stack-xs small">
            <div className="row" style={{ gap: 6, alignItems: 'center' }}>
              <BookOpen size={15} />
              <strong>本機已授權教材頁碼比對（僅於您裝置本機檢索，絕不偽造頁碼）</strong>
            </div>
            {!localScanDone ? (
              <div className="muted">正在檢索本機已授權教材全文索引...</div>
            ) : localMatches.length > 0 ? (
              <div className="stack-xs">
                {localMatches.map((m, i) => (
                  <div key={`${m.materialTitle}-${m.pageNum}-${i}`} className="card-subtle">
                    <strong>
                      {m.materialTitle} · 第 {m.pageNum} 頁
                    </strong>{' '}
                    <span className="badge badge-ok">命中：{m.matchedKeyword}</span>
                    <div className="muted" style={{ marginTop: 2 }}>
                      …{m.excerpt}…
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="muted">
                本機目前尚未建立授權微免簡報／共筆的逐頁文字索引（系統不會代填或猜測頁碼）。請先於「課程知識庫」對您的真實微免 PDF 建立全文索引後，此處將自動顯示可驗證頁碼。
              </div>
            )}
            <div className="muted" style={{ marginTop: 4 }}>
              權威參考來源：{MHC_AUTHORITY_SOURCES.join(' ｜ ')}
            </div>
          </section>
        </div>
      ) : (
        /* Self-Recall Quiz (Max 10 Questions, Answer-Before-Explanation Strictly Enforced) */
        <section className="card stack-md" id="mhc-self-recall-quiz">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <strong>
              自我回想測驗 · 第 {quizIdx + 1} / {quizQuestions.length} 題（每回上限 {MHC_MAX_QUIZ_QUESTIONS} 題）
            </strong>
            <span className="badge badge-navy">
              已作答 {answeredCount} / {quizQuestions.length} ｜ 答對 {correctCount} 題
            </span>
          </div>

          <div style={{ fontWeight: 600, fontSize: '1rem', lineHeight: 1.5 }}>{currentQuiz.prompt}</div>

          <div className="stack-sm">
            {currentQuiz.options.map((opt) => {
              const isPicked = currentSelected === opt.id;
              const isCorrect = opt.id === currentQuiz.correctOptionId;
              const showResult = Boolean(currentSelected);
              return (
                <button
                  key={opt.id}
                  className="option-btn"
                  style={{
                    minHeight: 44,
                    textAlign: 'left',
                    borderColor: showResult
                      ? isCorrect
                        ? 'var(--med-ok)'
                        : isPicked
                          ? 'var(--med-danger)'
                          : undefined
                      : undefined,
                    background: showResult && isCorrect ? 'rgba(16,185,129,0.08)' : undefined,
                  }}
                  onClick={() => {
                    if (!currentSelected) {
                      setSelectedAnswers((prev) => ({ ...prev, [currentQuiz.id]: opt.id }));
                    }
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Strictly hidden until the user answers! */}
          {!currentSelected ? (
            <div className="small muted">請先作答，作答後才會顯示權威解析與參考來源。</div>
          ) : (
            <div
              className={`notice-banner small ${
                currentSelected === currentQuiz.correctOptionId ? 'notice-ok' : 'notice-warn'
              }`}
            >
              <div>
                {currentSelected === currentQuiz.correctOptionId ? (
                  <CheckCircle2 size={15} style={{ verticalAlign: 'middle' }} />
                ) : (
                  <XCircle size={15} style={{ verticalAlign: 'middle' }} />
                )}{' '}
                <strong>
                  {currentSelected === currentQuiz.correctOptionId
                    ? '答對！'
                    : `參考答案：${currentQuiz.correctOptionId}`}
                </strong>
              </div>
              <div style={{ marginTop: 4 }}>{currentQuiz.explanation}</div>
              <div className="muted" style={{ marginTop: 4 }}>
                來源依據：{currentQuiz.authorityRef}（此題為自我回想練習，不計入正式國考或跑台成績）
              </div>
            </div>
          )}

          <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div className="row" style={{ gap: 6 }}>
              <button
                className="btn btn-sm"
                style={{ minHeight: 40 }}
                disabled={quizIdx === 0}
                onClick={() => setQuizIdx((i) => Math.max(0, i - 1))}
              >
                ← 上一題
              </button>
              <button
                className="btn btn-sm btn-primary"
                style={{ minHeight: 40 }}
                disabled={quizIdx + 1 >= quizQuestions.length}
                onClick={() => setQuizIdx((i) => Math.min(quizQuestions.length - 1, i + 1))}
              >
                下一題 →
              </button>
            </div>
            <button
              className="btn btn-sm"
              style={{ minHeight: 40 }}
              onClick={() => {
                setSelectedAnswers({});
                setQuizIdx(0);
              }}
            >
              <RotateCcw size={13} /> 重新作答
            </button>
          </div>
        </section>
      )}
    </div>
  );
};
