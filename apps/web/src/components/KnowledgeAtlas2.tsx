import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Compass,
  Layers,
  List,
  Grid2x2,
  Search,
  ChevronRight,
  Microscope,
  Box,
  Gamepad2,
  ClipboardCheck,
  AlertTriangle,
} from 'lucide-react';
import type { AttemptRecord, KnowledgePoint, SrsState, SubjectCode } from '../types/models';
import {
  KNOWLEDGE_ATLAS_SYSTEMS,
  CONFUSABLE_CONCEPT_PAIRS,
  evaluateKpMastery6,
  MASTERY_LABELS,
  type AtlasSystemDef,
} from '../engines/knowledgeAtlas2Engine';
import { PulsoAvatar } from './MedAtlasMascot';

const SYSTEM_TO_SUBJECT: Partial<Record<string, SubjectCode>> = {
  immune: 'IMMUNO_MICRO',
  musculoskeletal: 'MUS',
  integumentary: 'INT',
  cell_mol: 'INT',
};

interface Props {
  knowledgePoints: KnowledgePoint[];
  attempts: AttemptRecord[];
  srsStates: SrsState[];
  exploredNodeIds: string[];
  onMarkExplored: (nodeId: string) => void;
  onOpenCourses: () => void;
  onOpenQbank: (mode?: 'study' | 'wrong_review' | 'uncertain_review', subject?: SubjectCode) => void;
  onOpen3D: () => void;
  onOpenLabCenter: () => void;
  onOpenArcade: () => void;
}

/** Hotspot positions on the original SVG human silhouette (viewBox 0 0 280 440) */
const BODY_HOTSPOTS: Record<string, { cx: number; cy: number; view: 'body' | 'cell'; short: string; color: string }> = {
  nervous: { cx: 140, cy: 48, view: 'body', short: '神經', color: '#8b5cf6' },
  cardiovascular: { cx: 152, cy: 138, view: 'body', short: '心血', color: '#ef4444' },
  respiratory: { cx: 122, cy: 128, view: 'body', short: '呼吸', color: '#0ea5e9' },
  digestive: { cx: 140, cy: 196, view: 'body', short: '消化', color: '#f59e0b' },
  urinary: { cx: 118, cy: 230, view: 'body', short: '泌尿', color: '#06b6d4' },
  reproductive: { cx: 140, cy: 266, view: 'body', short: '生殖', color: '#ec4899' },
  endocrine: { cx: 140, cy: 90, view: 'body', short: '內分泌', color: '#a855f7' },
  musculoskeletal: { cx: 192, cy: 162, view: 'body', short: '肌骨', color: '#14b8a6' },
  immune: { cx: 92, cy: 156, view: 'body', short: '免疫', color: '#10b981' },
  hematology: { cx: 168, cy: 186, view: 'body', short: '血液', color: '#dc2626' },
  integumentary: { cx: 88, cy: 242, view: 'body', short: '皮膚', color: '#f97316' },
  cell_mol: { cx: 108, cy: 195, view: 'cell', short: '細胞/分子', color: '#0ea5e9' },
  biochem: { cx: 178, cy: 232, view: 'cell', short: '生化/代謝', color: '#10b981' },
};

export const KnowledgeAtlas2: React.FC<Props> = ({
  knowledgePoints,
  attempts,
  srsStates,
  exploredNodeIds,
  onMarkExplored,
  onOpenCourses,
  onOpenQbank,
  onOpen3D,
  onOpenLabCenter,
  onOpenArcade,
}) => {
  const [viewMode, setViewMode] = useState<'map' | 'grid' | 'list'>('map');
  const [mapLayer, setMapLayer] = useState<'body' | 'cell'>('body');
  const [query, setQuery] = useState('');
  const [selectedSystemId, setSelectedSystemId] = useState<string | null>(null);
  const [expandedConfusable, setExpandedConfusable] = useState<string | null>(null);

  const exploredSet = useMemo(() => new Set(exploredNodeIds), [exploredNodeIds]);

  const filteredSystems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return KNOWLEDGE_ATLAS_SYSTEMS;
    return KNOWLEDGE_ATLAS_SYSTEMS.filter(
      (s) =>
        s.nameZh.toLowerCase().includes(q) ||
        s.nameEn.toLowerCase().includes(q) ||
        s.defaultOrgans.some((o) => o.toLowerCase().includes(q)) ||
        s.description.toLowerCase().includes(q) ||
        s.relatedKeywords.some((k) => k.toLowerCase().includes(q))
    );
  }, [query]);

  const selectedSystem: AtlasSystemDef | undefined = useMemo(
    () => KNOWLEDGE_ATLAS_SYSTEMS.find((s) => s.id === selectedSystemId),
    [selectedSystemId]
  );

  const selectSystem = (sys: AtlasSystemDef) => {
    setSelectedSystemId(sys.id);
    if (!exploredSet.has(sys.id)) {
      onMarkExplored(sys.id);
    }
    const spot = BODY_HOTSPOTS[sys.id];
    if (spot) setMapLayer(spot.view);
  };

  const exploredCount = KNOWLEDGE_ATLAS_SYSTEMS.filter((s) => exploredSet.has(s.id)).length;

  const getSystemKps = (sys: AtlasSystemDef) =>
    knowledgePoints.filter((kp) => {
      const hay = `${kp.titleZh} ${kp.titleEn ?? ''} ${kp.subject}`.toLowerCase();
      return sys.relatedKeywords.some((kw) => hay.includes(kw.toLowerCase()));
    });

  return (
    <div className="stack-lg ma-page">
      {/* Header Banner */}
      <section className="card stack-sm">
        <div className="row-between" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 12, alignItems: 'center' }}>
            <PulsoAvatar mood={selectedSystem ? 'happy' : 'idle'} size={48} />
            <div>
              <h1 style={{ margin: 0, fontSize: '1.35rem' }}>
                人體知識探索地圖 Knowledge Atlas
              </h1>
              <p className="muted small" style={{ margin: '4px 0 0' }}>
                點選人體器官熱區或下方系統節點展開層級。<strong>探索蓋章</strong>與<strong>答對掌握度</strong>嚴格分開計算。
              </p>
            </div>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className="ma2-stamp" id="atlas-explored-count">
              <Compass size={14} aria-hidden />
              已探索系統：{exploredCount} / {KNOWLEDGE_ATLAS_SYSTEMS.length}
            </span>
          </div>
        </div>

        {/* Search + View Toggle */}
        <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
          <label className="row" style={{ gap: 6, flex: '1 1 260px', maxWidth: 420 }}>
            <Search size={16} aria-hidden />
            <input
              type="search"
              className="input"
              placeholder="搜尋系統、器官、分子或細胞（例如 MHC、心肌、SRP）"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ width: '100%' }}
            />
          </label>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn btn-sm ${viewMode === 'map' ? 'btn-primary' : ''}`}
              onClick={() => setViewMode('map')}
              id="btn-atlas-view-map"
            >
              <Layers size={15} aria-hidden /> 人體互動地圖
            </button>
            <button
              type="button"
              className={`btn btn-sm ${viewMode === 'grid' ? 'btn-primary' : ''}`}
              onClick={() => setViewMode('grid')}
              id="btn-atlas-view-grid"
            >
              <Grid2x2 size={15} aria-hidden /> 網格地圖檢視
            </button>
            <button
              type="button"
              className={`btn btn-sm ${viewMode === 'list' ? 'btn-primary' : ''}`}
              onClick={() => setViewMode('list')}
              id="btn-atlas-view-list"
            >
              <List size={15} aria-hidden /> 清單替代檢視
            </button>
          </div>
        </div>
      </section>

      {/* Main Interactive Atlas Stage */}
      {viewMode === 'map' ? (
        <section className="ma2-atlas-layout">
          {/* Left: Original Interactive SVG Body / Cell Map */}
          <div className="ma2-body-stage stack-sm">
            <div className="row-between" style={{ gap: 6, flexWrap: 'wrap' }}>
              <span className="badge badge-navy">原創教學示意圖（非真實切片）</span>
              <div className="row" style={{ gap: 4 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${mapLayer === 'body' ? 'btn-primary' : ''}`}
                  onClick={() => setMapLayer('body')}
                  id="btn-atlas-layer-body"
                >
                  全身系統 (11)
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${mapLayer === 'cell' ? 'btn-primary' : ''}`}
                  onClick={() => setMapLayer('cell')}
                  id="btn-atlas-layer-cell"
                >
                  微觀分子 (2)
                </button>
              </div>
            </div>

            {mapLayer === 'body' ? (
              <svg
                viewBox="0 0 280 440"
                className="ma2-body-svg"
                role="img"
                aria-label="可互動全身人體系統探索圖"
              >
                <g pointerEvents="none" fill="rgba(17,100,102,0.09)" stroke="rgba(17,100,102,0.42)" strokeWidth="2">
                  <circle cx="140" cy="48" r="24" />
                  <rect x="131" y="72" width="18" height="22" rx="6" />
                  <path d="M98 96 Q140 84 182 96 L190 220 Q186 258 172 280 L108 280 Q94 258 90 220 Z" />
                  <path d="M96 102 L68 188 L56 260 Q58 270 68 268 L84 198 L98 128 Z" />
                  <path d="M184 102 L212 188 L224 260 Q222 270 212 268 L196 198 L182 128 Z" />
                  <path d="M110 280 L104 412 Q112 422 124 418 L135 304 L145 304 L156 418 Q168 422 176 412 L170 280 Z" />
                </g>

                <g pointerEvents="none" stroke="rgba(17,100,102,0.18)" strokeDasharray="3 4" strokeWidth="1.2">
                  <line x1="140" y1="96" x2="140" y2="275" />
                  <ellipse cx="140" cy="140" rx="34" ry="26" fill="none" />
                  <ellipse cx="140" cy="202" rx="28" ry="22" fill="none" />
                </g>

                {KNOWLEDGE_ATLAS_SYSTEMS.filter((s) => BODY_HOTSPOTS[s.id]?.view === 'body').map((sys) => {
                  const pt = BODY_HOTSPOTS[sys.id];
                  const isSelected = selectedSystemId === sys.id;
                  const isExplored = exploredSet.has(sys.id);
                  return (
                    <g
                      key={sys.id}
                      id={`atlas-hotspot-${sys.id}`}
                      className="ma2-hotspot"
                      role="button"
                      tabIndex={0}
                      aria-label={`${sys.nameZh} ${sys.nameEn}${isExplored ? '（已探索）' : '（未造訪）'}`}
                      onClick={() => selectSystem(sys)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          selectSystem(sys);
                        }
                      }}
                    >
                      <rect
                        x={pt.cx > 140 ? pt.cx - 14 : pt.cx - 72}
                        y={pt.cy - 15}
                        width={86}
                        height={30}
                        rx={8}
                        fill="transparent"
                        pointerEvents="all"
                      />
                      {isSelected && (
                        <circle cx={pt.cx} cy={pt.cy} r={14} stroke={pt.color} className="ma2-hotspot-pulse" />
                      )}
                      <circle
                        cx={pt.cx}
                        cy={pt.cy}
                        r={isSelected ? 12 : 9.5}
                        fill={pt.color}
                        stroke={isSelected ? '#ffffff' : 'rgba(255,255,255,0.85)'}
                        strokeWidth={isSelected ? 3 : 2}
                        className="ma2-hotspot-dot"
                      />
                      <text
                        x={pt.cx + (pt.cx > 140 ? 16 : -16)}
                        y={pt.cy + 4}
                        textAnchor={pt.cx > 140 ? 'start' : 'end'}
                        fontSize="11"
                        fontWeight={isSelected ? '700' : '600'}
                        fill="var(--text-primary, #0f172a)"
                      >
                        {isExplored ? '✓ ' : ''}
                        {pt.short}
                      </text>
                    </g>
                  );
                })}
              </svg>
            ) : (
              <svg
                viewBox="0 0 280 340"
                className="ma2-body-svg"
                role="img"
                aria-label="可互動細胞與分子生物學探索圖"
              >
                <ellipse cx="140" cy="180" rx="112" ry="126" fill="rgba(14,165,233,0.08)" stroke="#0284c7" strokeWidth="2.5" />
                <circle cx="122" cy="158" r="46" fill="rgba(139,92,246,0.12)" stroke="#7c3aed" strokeWidth="2" />
                <circle cx="122" cy="158" r="16" fill="rgba(124,58,237,0.22)" />
                <ellipse cx="188" cy="228" rx="34" ry="18" transform="rotate(-18 188 228)" fill="rgba(16,185,129,0.18)" stroke="#059669" strokeWidth="2" />
                <path d="M72 210 Q105 198 136 220 T182 204" fill="none" stroke="#0d9488" strokeWidth="3" strokeLinecap="round" opacity="0.7" />
                <text x="122" y="128" textAnchor="middle" fontSize="11" fill="var(--text-secondary)">細胞核 / DNA</text>
                <text x="188" y="264" textAnchor="middle" fontSize="11" fill="var(--text-secondary)">粒線體 / 代謝</text>

                {KNOWLEDGE_ATLAS_SYSTEMS.filter((s) => BODY_HOTSPOTS[s.id]?.view === 'cell').map((sys) => {
                  const pt = BODY_HOTSPOTS[sys.id];
                  const isSelected = selectedSystemId === sys.id;
                  const isExplored = exploredSet.has(sys.id);
                  return (
                    <g
                      key={sys.id}
                      id={`atlas-hotspot-${sys.id}`}
                      className="ma2-hotspot"
                      role="button"
                      tabIndex={0}
                      aria-label={`${sys.nameZh} ${sys.nameEn}`}
                      onClick={() => selectSystem(sys)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          selectSystem(sys);
                        }
                      }}
                    >
                      <circle cx={pt.cx} cy={pt.cy} r={isSelected ? 14 : 11} fill={pt.color} stroke="#fff" strokeWidth="2.5" className="ma2-hotspot-dot" />
                      <text x={pt.cx} y={pt.cy - 18} textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--text-primary)">
                        {isExplored ? '✓ ' : ''}
                        {pt.short}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}

            <p className="small muted" style={{ margin: 0, textAlign: 'center' }}>
              點擊圓點可直接探索系統；也可用上方「網格」或「清單」鍵盤快速瀏覽全部 13 大系統。
            </p>
          </div>

          {/* Right: Selected System Inspector OR System Chips */}
          <div className="stack-md">
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {filteredSystems.map((sys) => {
                const isSelected = selectedSystemId === sys.id;
                const isExplored = exploredSet.has(sys.id);
                return (
                  <button
                    key={sys.id}
                    type="button"
                    className={`btn btn-sm ${isSelected ? 'btn-primary' : ''}`}
                    onClick={() => selectSystem(sys)}
                  >
                    {sys.icon} {sys.nameZh.replace('系統', '')}
                    {isExplored ? ' ✓' : ''}
                  </button>
                );
              })}
            </div>

            {selectedSystem ? (
              <SystemDetailCard
                sys={selectedSystem}
                kps={getSystemKps(selectedSystem)}
                attempts={attempts}
                srsStates={srsStates}
                isExplored={exploredSet.has(selectedSystem.id)}
                onClear={() => setSelectedSystemId(null)}
                onOpenCourses={onOpenCourses}
                onOpenQbank={onOpenQbank}
                onOpen3D={onOpen3D}
                onOpenLabCenter={onOpenLabCenter}
                onOpenArcade={onOpenArcade}
              />
            ) : (
              <div className="card stack-sm">
                <h2 style={{ margin: 0, fontSize: '1.1rem' }}>
                  從左側人體地圖點選一個系統開始探索
                </h2>
                <p className="muted small" style={{ margin: 0 }}>
                  涵蓋國防醫學系大二至大四基礎醫學全部 <strong>13 大系統</strong>。每個節點都能直接連結至：教材原頁、題庫考古、3D 解剖圖譜、實驗跑台與互動訓練。
                </p>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => selectSystem(KNOWLEDGE_ATLAS_SYSTEMS[8])}>
                    ⬡ 先看免疫系統（MHC 熱點）
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => selectSystem(KNOWLEDGE_ATLAS_SYSTEMS[0])}>
                    ♥ 心血管系統
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => selectSystem(KNOWLEDGE_ATLAS_SYSTEMS[4])}>
                    ◈ 肌肉骨骼系統
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      ) : (
        /* Grid or Accessible List View */
        <section className={viewMode === 'grid' ? 'ma2-system-grid' : 'stack-xs'}>
          {filteredSystems.map((sys) => {
            const kps = getSystemKps(sys);
            const isExplored = exploredSet.has(sys.id);
            const isSelected = selectedSystemId === sys.id;
            const mastery = kps[0]
              ? evaluateKpMastery6(kps[0].id, attempts, srsStates)
              : null;
            const label = mastery ? mastery : MASTERY_LABELS.not_learned;
            return (
              <button
                key={sys.id}
                type="button"
                className={`ma2-system-card ${isSelected ? 'is-selected' : ''}`}
                onClick={() => selectSystem(sys)}
                style={{ width: '100%' }}
              >
                <div className="row-between" style={{ width: '100%', gap: 6 }}>
                  <strong style={{ fontSize: '1rem' }}>
                    {sys.icon} {sys.nameZh}
                  </strong>
                  <span className="small muted">{isExplored ? '✓ 已探索' : '○ 未造訪'}</span>
                </div>
                <div className="small muted">{sys.nameEn}</div>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <span className={label.badgeClass}>
                    {label.symbol} {label.labelZh}
                  </span>
                  <span className="badge">{kps.length} 個知識點</span>
                </div>
              </button>
            );
          })}
          {selectedSystem && (
            <div style={{ gridColumn: '1 / -1' }}>
              <SystemDetailCard
                sys={selectedSystem}
                kps={getSystemKps(selectedSystem)}
                attempts={attempts}
                srsStates={srsStates}
                isExplored={exploredSet.has(selectedSystem.id)}
                onClear={() => setSelectedSystemId(null)}
                onOpenCourses={onOpenCourses}
                onOpenQbank={onOpenQbank}
                onOpen3D={onOpen3D}
                onOpenLabCenter={onOpenLabCenter}
                onOpenArcade={onOpenArcade}
              />
            </div>
          )}
        </section>
      )}

      {/* §12 Confusable Concepts Comparison Zone */}
      <section className="card stack-md" id="atlas-confusables-section">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <h2 style={{ margin: 0, fontSize: '1.12rem', display: 'flex', alignItems: 'center', gap: 6 }}>
            <AlertTriangle size={18} aria-hidden />
            易混淆概念比較與鑑別專區（§12）
          </h2>
          <span className="badge badge-navy">{CONFUSABLE_CONCEPT_PAIRS.length} 組必考鑑別</span>
        </div>
        <div className="stack-xs">
          {CONFUSABLE_CONCEPT_PAIRS.map((pair) => {
            const isOpen = expandedConfusable === pair.id;
            return (
              <article key={pair.id} className="card-subtle stack-xs">
                <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ textAlign: 'left', fontWeight: 700 }}
                    onClick={() => setExpandedConfusable(isOpen ? null : pair.id)}
                  >
                    {isOpen ? '▾ ' : '▸ '}
                    {pair.title}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => onOpenArcade()}
                  >
                    前往辨別練習
                  </button>
                </div>
                {isOpen && (
                  <div className="stack-xs small" style={{ paddingTop: 6 }}>
                    {pair.items.map((item) => (
                      <div key={item.term} className="card-subtle" style={{ padding: '6px 10px' }}>
                        <strong>{item.term}</strong>：{item.keyFeature} — {item.locationOrRole}
                        <div className="muted">易錯陷阱：{item.examTrap}</div>
                      </div>
                    ))}
                    <div><strong>鑑別提問：</strong>{pair.discriminationPrompt}</div>
                    <div><strong>關鍵提示：</strong>{pair.answerHint}</div>
                    <div className="muted">參考來源：{pair.authoritySource}</div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
};

interface DetailProps {
  sys: AtlasSystemDef;
  kps: KnowledgePoint[];
  attempts: AttemptRecord[];
  srsStates: SrsState[];
  isExplored: boolean;
  onClear: () => void;
  onOpenCourses: () => void;
  onOpenQbank: (mode?: 'study' | 'wrong_review' | 'uncertain_review', subject?: SubjectCode) => void;
  onOpen3D: () => void;
  onOpenLabCenter: () => void;
  onOpenArcade: () => void;
}

const SystemDetailCard: React.FC<DetailProps> = ({
  sys,
  kps,
  attempts,
  srsStates,
  isExplored,
  onClear,
  onOpenCourses,
  onOpenQbank,
  onOpen3D,
  onOpenLabCenter,
  onOpenArcade,
}) => {
  const mappedSubject = SYSTEM_TO_SUBJECT[sys.id];
  return (
  <article className="card stack-md" id={`atlas-detail-${sys.id}`}>
    <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
      <div>
        <div className="small muted">
          人體知識地圖 <ChevronRight size={12} aria-hidden /> {sys.nameZh}（{sys.nameEn}）
        </div>
        <h2 style={{ margin: '4px 0 0', fontSize: '1.22rem' }}>
          {sys.icon} {sys.nameZh}
        </h2>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {isExplored && <span className="ma2-stamp">✓ 已蓋章探索</span>}
        <button type="button" className="btn btn-sm" onClick={onClear}>
          收合
        </button>
      </div>
    </div>

    <p style={{ margin: 0 }}>{sys.description}</p>

    <div>
      <strong className="small">層級與關鍵器官／分子：</strong>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
        {sys.defaultOrgans.map((o) => (
          <span key={o} className="badge badge-navy">{o}</span>
        ))}
      </div>
    </div>

    {/* Bi-directional Jump Actions */}
    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
      <button type="button" className="btn btn-sm btn-primary" onClick={onOpenCourses}>
        <BookOpen size={14} aria-hidden /> 教材與課程知識庫
      </button>
      <button
        type="button"
        id={`btn-atlas-qbank-${sys.id}`}
        className="btn btn-sm"
        onClick={() => onOpenQbank('study', mappedSubject)}
      >
        <ClipboardCheck size={14} aria-hidden /> 題庫與考古／國考{mappedSubject ? `（${mappedSubject}）` : ''}
      </button>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => onOpenQbank('wrong_review', mappedSubject)}
      >
        錯題本回查
      </button>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => onOpenQbank('uncertain_review', mappedSubject)}
      >
        待確認變化題
      </button>
      <button type="button" className="btn btn-sm" onClick={onOpen3D}>
        <Box size={14} aria-hidden /> 3D 解剖圖譜
      </button>
      <button type="button" className="btn btn-sm" onClick={onOpenLabCenter}>
        <Microscope size={14} aria-hidden /> 實驗與跑台
      </button>
      <button type="button" className="btn btn-sm" onClick={onOpenArcade}>
        <Gamepad2 size={14} aria-hidden /> 互動訓練
      </button>
    </div>

    {/* Linked Knowledge Points with 6-state Mastery */}
    <div className="stack-xs">
      <strong className="small">連結知識點與掌握狀態（{kps.length}）：</strong>
      {kps.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          資料不足：目前本機尚無此系統的對應知識點。可由「教材與課程知識庫」匯入後自動串聯。
        </p>
      ) : (
        <div className="stack-xs">
          {kps.slice(0, 8).map((kp) => {
            const evalRes = evaluateKpMastery6(kp.id, attempts, srsStates);
            return (
              <div key={kp.id} className="card-subtle row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <strong className="small">{kp.titleZh}</strong>
                  <div className="small muted">{evalRes.rationale}</div>
                </div>
                <span className={evalRes.badgeClass}>
                  {evalRes.symbol} {evalRes.labelZh}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  </article>
  );
};
