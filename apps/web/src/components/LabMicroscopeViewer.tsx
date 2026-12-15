import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Circle,
  Eye,
  EyeOff,
  Maximize2,
  Move,
  PenTool,
  Search,
  ShieldCheck,
  Square,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  LabImageAnnotation,
  LabPracticeAttempt,
  LabSlideSpecimen,
} from '../types/labModels';
import {
  gradeOspeTextAnswer,
  isUnseenTransferSpecimen,
} from '../engines/labAtlasEngine';

type ViewerTool = 'pan' | 'loupe' | 'arrow' | 'box' | 'circle' | 'text' | 'answer_mask' | 'freehand';
type StudyMode = 'teaching' | 'guided' | 'closed_book' | 'unseen_transfer';

interface Props {
  specimen: LabSlideSpecimen;
  allCourseSpecimens: LabSlideSpecimen[];
  priorAttempts: LabPracticeAttempt[];
  onSaveSpecimen: (updated: LabSlideSpecimen) => Promise<void>;
  onRecordPracticeAttempt: (attempt: LabPracticeAttempt, specimen: LabSlideSpecimen) => Promise<void>;
  onJumpToSourceSlide?: (materialId: string, pageNum: number) => void;
  onSelectSpecimen?: (specimenId: string) => void;
}

export const LabMicroscopeViewer: React.FC<Props> = ({
  specimen,
  allCourseSpecimens,
  priorAttempts,
  onSaveSpecimen,
  onRecordPracticeAttempt,
  onJumpToSourceSlide,
  onSelectSpecimen,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgBoxRef = useRef<HTMLDivElement | null>(null);
  const [imgUrl, setImgUrl] = useState<string | null>(null);

  // Digital zoom & pan (strictly distinct from optical magnification!)
  const [digitalZoom, setDigitalZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [tool, setTool] = useState<ViewerTool>('pan');
  const [strokeColor, setStrokeColor] = useState('#e11d48');
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [studyMode, setStudyMode] = useState<StudyMode>('teaching');

  // Loupe magnifier state
  const [loupePos, setLoupePos] = useState<{ u: number; v: number } | null>(null);

  // Drawing / panning refs (supports mouse, touch pinch, Apple Pencil)
  const draggingRef = useRef(false);
  const dragStartClientRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef<number>(1);
  const draftStartUvRef = useRef<{ u: number; v: number } | null>(null);
  const [draftAnn, setDraftAnn] = useState<LabImageAnnotation | null>(null);

  // Active Recall (Guided / Closed-book / Unseen transfer) states
  const [guidedStep, setGuidedStep] = useState<0 | 1 | 2 | 3>(0);
  const [reasoningInput, setReasoningInput] = useState('');
  const [recallAnswer, setRecallAnswer] = useState('');
  const [confidence, setConfidence] = useState<1 | 2 | 3>(2);
  const [confusedWith, setConfusedWith] = useState('');
  const [attemptStartedAt, setAttemptStartedAt] = useState<number>(() => Date.now());
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);

  // Create & revoke object URL safely for IndexedDB imageBlob
  useEffect(() => {
    if (!specimen.imageBlob) {
      setImgUrl(null);
      return;
    }
    const url = URL.createObjectURL(specimen.imageBlob);
    setImgUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [specimen.id, specimen.imageBlob]);

  // Reset per-specimen recall state on switch
  useEffect(() => {
    setDigitalZoom(1);
    setPan({ x: 0, y: 0 });
    setGuidedStep(0);
    setReasoningInput('');
    setRecallAnswer('');
    setConfusedWith('');
    setLastFeedback(null);
    setAttemptStartedAt(Date.now());
  }, [specimen.id, studyMode]);

  // Same-slide verified multi-magnification siblings
  const multiMagSiblings = useMemo(() => {
    if (!specimen.multiMagGroupId) return [];
    return allCourseSpecimens.filter((s) => s.multiMagGroupId === specimen.multiMagGroupId);
  }, [allCourseSpecimens, specimen.multiMagGroupId]);

  // Unseen transfer candidates: same organ/tissue/unit but DIFFERENT originImageGroupId!
  const unseenTransferCandidates = useMemo(() => {
    return allCourseSpecimens.filter(
      (s) =>
        s.id !== specimen.id &&
        s.originImageGroupId !== specimen.originImageGroupId &&
        Boolean(s.imageBlob) &&
        ((specimen.tissueType && s.tissueType === specimen.tissueType) ||
          (specimen.organ && s.organ === specimen.organ) ||
          s.unitName === specimen.unitName)
    );
  }, [allCourseSpecimens, specimen]);

  const toNormalizedUv = (clientX: number, clientY: number): { u: number; v: number } | null => {
    const rect = imgBoxRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    const u = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return { u, v };
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.18 : -0.18;
    setDigitalZoom((z) => Math.max(0.5, Math.min(5, +(z + delta).toFixed(2))));
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDistRef.current = Math.hypot(dx, dy);
      pinchStartZoomRef.current = digitalZoom;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchStartDistRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const scale = dist / pinchStartDistRef.current;
      setDigitalZoom(Math.max(0.5, Math.min(5, +(pinchStartZoomRef.current * scale).toFixed(2))));
    }
  };

  const handleTouchEnd = () => {
    pinchStartDistRef.current = null;
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (tool === 'pan') {
      draggingRef.current = true;
      dragStartClientRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
      return;
    }
    const uv = toNormalizedUv(e.clientX, e.clientY);
    if (!uv) return;

    if (tool === 'loupe') {
      setLoupePos(uv);
      return;
    }

    if (tool === 'text') {
      const label = window.prompt('輸入標註文字（例如：Goblet cell / Brush border）：');
      if (label && label.trim()) {
        const ann: LabImageAnnotation = {
          id: `ann_${Date.now()}`,
          kind: 'text',
          u: uv.u,
          v: uv.v,
          label: label.trim(),
          color: strokeColor,
        };
        void onSaveSpecimen({
          ...specimen,
          annotations: [...specimen.annotations, ann],
          updatedAt: new Date().toISOString(),
        });
      }
      return;
    }

    draggingRef.current = true;
    draftStartUvRef.current = uv;
    if (tool === 'freehand') {
      setDraftAnn({
        id: `ann_${Date.now()}`,
        kind: 'freehand',
        u: uv.u,
        v: uv.v,
        points: [uv],
        color: strokeColor,
      });
    } else if (tool === 'arrow') {
      setDraftAnn({
        id: `ann_${Date.now()}`,
        kind: 'arrow',
        u: uv.u,
        v: uv.v,
        u2: uv.u,
        v2: uv.v,
        color: strokeColor,
      });
    } else {
      setDraftAnn({
        id: `ann_${Date.now()}`,
        kind: tool,
        u: uv.u,
        v: uv.v,
        w: 0,
        h: 0,
        color: tool === 'answer_mask' ? '#0f172a' : strokeColor,
      });
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (tool === 'loupe') {
      const uv = toNormalizedUv(e.clientX, e.clientY);
      if (uv) setLoupePos(uv);
      return;
    }
    if (!draggingRef.current) return;

    if (tool === 'pan') {
      const dx = e.clientX - dragStartClientRef.current.x;
      const dy = e.clientY - dragStartClientRef.current.y;
      setPan({ x: dragStartClientRef.current.panX + dx, y: dragStartClientRef.current.panY + dy });
      return;
    }

    const uv = toNormalizedUv(e.clientX, e.clientY);
    const start = draftStartUvRef.current;
    if (!uv || !start || !draftAnn) return;

    if (draftAnn.kind === 'freehand') {
      setDraftAnn({ ...draftAnn, points: [...(draftAnn.points ?? []), uv] });
    } else if (draftAnn.kind === 'arrow') {
      setDraftAnn({ ...draftAnn, u2: uv.u, v2: uv.v });
    } else {
      setDraftAnn({
        ...draftAnn,
        u: Math.min(start.u, uv.u),
        v: Math.min(start.v, uv.v),
        w: Math.abs(uv.u - start.u),
        h: Math.abs(uv.v - start.v),
      });
    }
  };

  const handlePointerUp = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (draftAnn) {
      const valid =
        draftAnn.kind === 'freehand'
          ? (draftAnn.points?.length ?? 0) >= 2
          : draftAnn.kind === 'arrow'
            ? Math.hypot((draftAnn.u2 ?? draftAnn.u) - draftAnn.u, (draftAnn.v2 ?? draftAnn.v) - draftAnn.v) > 0.015
            : (draftAnn.w ?? 0) > 0.01 && (draftAnn.h ?? 0) > 0.01;
      if (valid) {
        void onSaveSpecimen({
          ...specimen,
          ...(draftAnn.kind==='answer_mask'?{hasEmbeddedAnswerText:true,answerMaskConfirmed:false,verificationStatus:specimen.verificationStatus==='mask_confirmed_exam_ready'?'answer_verified' as const:specimen.verificationStatus}:{}),
          annotations: [...specimen.annotations, draftAnn],
          updatedAt: new Date().toISOString(),
        });
      }
      setDraftAnn(null);
    }
    draftStartUvRef.current = null;
  };

  const handleUndoAnnotation = () => {
    if (specimen.annotations.length === 0) return;
    void onSaveSpecimen({
      ...specimen,
      ...(specimen.annotations.at(-1)?.kind==='answer_mask'?{hasEmbeddedAnswerText:true,answerMaskConfirmed:false,verificationStatus:specimen.verificationStatus==='mask_confirmed_exam_ready'?'answer_verified' as const:specimen.verificationStatus}:{}),
      annotations: specimen.annotations.slice(0, -1),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleSubmitRecall = async () => {
    const accepted = [
      specimen.nameZh,
      specimen.nameEn,
      specimen.organ,
      specimen.tissueType,
      ...specimen.acceptedSynonyms,
    ].filter(Boolean);
    const graded = gradeOspeTextAnswer(recallAnswer, accepted);
    const unseen = isUnseenTransferSpecimen(specimen, priorAttempts);
    const durationMs = Math.max(500, Date.now() - attemptStartedAt);

    const attempt: LabPracticeAttempt = {
      id: `lpa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      specimenId: specimen.id,
      originImageGroupId: specimen.originImageGroupId,
      structureKey: `${specimen.courseId}::${specimen.nameEn || specimen.nameZh || specimen.id}`,
      courseId: specimen.courseId,
      unitName: specimen.unitName,
      mode: studyMode === 'teaching' ? 'closed_book' : studyMode,
      isUnseenImage: unseen,
      userAnswer: recallAnswer.trim(),
      expectedAnswer: specimen.nameZh || specimen.nameEn || '未設定答案',
      confusedWithLabel: graded.outcome !== 'correct' ? confusedWith.trim() || recallAnswer.trim() : undefined,
      outcome: graded.outcome,
      needsManualReview: graded.needsManualReview,
      confidence,
      usedHintsCount: studyMode === 'guided' ? guidedStep : 0,
      durationMs,
      createdAt: new Date().toISOString(),
    };
    await onRecordPracticeAttempt(attempt, specimen);
    setLastFeedback(
      graded.outcome === 'correct'
        ? `✅ 正確！（${unseen ? '陌生圖片首次遷移成功' : '熟悉圖片複習'} · 耗時 ${(durationMs / 1000).toFixed(1)}s）標準答案：${specimen.nameZh} ${specimen.nameEn}`
        : graded.outcome === 'partial'
          ? `🟡 部分符合（可覆核）｜標準答案：${specimen.nameZh} ${specimen.nameEn}`
          : `❌ 答錯（已記入錯題本與個人混淆矩陣，排入間隔複習）｜標準答案：${specimen.nameZh} ${specimen.nameEn}`
    );
  };

  const isAnswerHiddenMode =
    (studyMode === 'guided' && guidedStep < 3) ||
    (studyMode === 'closed_book' && !lastFeedback) ||
    (studyMode === 'unseen_transfer' && !lastFeedback);

  const visibleAnnotations = [...specimen.annotations, ...(draftAnn ? [draftAnn] : [])];

  return (
    <div className="card stack-md" ref={stageRef}>
      {/* Study Mode Tabs (A/B/C/D) */}
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {(
            [
              ['teaching', 'A. 教學模式'],
              ['guided', 'B. 引導辨識'],
              ['closed_book', 'C. 閉卷辨識'],
              ['unseen_transfer', 'D. 陌生圖片遷移'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              className={`btn btn-sm ${studyMode === id ? 'btn-primary' : ''}`}
              onClick={() => setStudyMode(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Optical Magnification vs Digital Zoom (STRICTLY SEPARATED!) */}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="badge badge-navy" title="原始顯微鏡光學物鏡倍率，絕不以數位放大冒充">
            🔬 原始光學倍率：{specimen.opticalMagnification || '未標示'}
          </span>
          <span className="badge" title="僅為數位圖片縮放，不等於顯微鏡高倍解析度">
            🔍 數位縮放：{Math.round(digitalZoom * 100)}%
          </span>
          <button
            className="btn btn-sm"
            onClick={() => stageRef.current?.requestFullscreen?.().catch(() => {})}
            title="全螢幕檢視"
          >
            <Maximize2 size={13} /> 全螢幕
          </button>
        </div>
      </div>

      {/* Multi-Magnification Sibling Switcher (only when source-verified!) */}
      {multiMagSiblings.length > 1 && onSelectSpecimen && (
        <div className="row small" style={{ gap: 6, flexWrap: 'wrap' }}>
          <strong>同切片多倍率群組：</strong>
          {multiMagSiblings.map((sib) => (
            <button
              key={sib.id}
              className={`btn btn-sm ${sib.id === specimen.id ? 'btn-primary' : ''}`}
              onClick={() => onSelectSpecimen(sib.id)}
            >
              {sib.opticalMagnification}（{sib.sourcePageOrSlideNum ? `p.${sib.sourcePageOrSlideNum}` : '原圖'}）
            </button>
          ))}
        </div>
      )}

      {/* Viewer Toolbar */}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <button className={`btn btn-sm ${tool === 'pan' ? 'btn-active' : ''}`} onClick={() => setTool('pan')}>
          <Move size={13} /> 平移
        </button>
        <button className={`btn btn-sm ${tool === 'loupe' ? 'btn-active' : ''}`} onClick={() => setTool('loupe')}>
          <Search size={13} /> 局部放大鏡
        </button>
        <button className={`btn btn-sm ${tool === 'arrow' ? 'btn-active' : ''}`} onClick={() => setTool('arrow')}>
          <ArrowUpRight size={13} /> 箭頭
        </button>
        <button className={`btn btn-sm ${tool === 'box' ? 'btn-active' : ''}`} onClick={() => setTool('box')}>
          <Square size={13} /> 框選重點
        </button>
        <button className={`btn btn-sm ${tool === 'circle' ? 'btn-active' : ''}`} onClick={() => setTool('circle')}>
          <Circle size={13} /> 圈選
        </button>
        <button className={`btn btn-sm ${tool === 'text' ? 'btn-active' : ''}`} onClick={() => setTool('text')}>
          <Type size={13} /> 文字
        </button>
        <button
          className={`btn btn-sm ${tool === 'answer_mask' ? 'btn-active' : ''}`}
          onClick={() => setTool('answer_mask')}
          title="遮蓋原圖上已印出的答案文字"
        >
          <EyeOff size={13} /> 答案遮罩
        </button>
        <button className={`btn btn-sm ${tool === 'freehand' ? 'btn-active' : ''}`} onClick={() => setTool('freehand')}>
          <PenTool size={13} /> Pencil 畫記
        </button>
        <input
          type="color"
          value={strokeColor}
          onChange={(e) => setStrokeColor(e.target.value)}
          style={{ width: 28, height: 26, border: 0, cursor: 'pointer' }}
          title="標註顏色"
        />
        <button className="btn btn-sm" onClick={handleUndoAnnotation} disabled={specimen.annotations.length === 0}>
          <Undo2 size={13} /> 復原
        </button>
        <button className="btn btn-sm" onClick={() => setShowAnnotations((v) => !v)}>
          {showAnnotations ? <Eye size={13} /> : <EyeOff size={13} />} {showAnnotations ? '隱藏標註' : '顯示標註'}
        </button>
        <button className="btn btn-sm" onClick={() => setDigitalZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}>
          <ZoomOut size={13} />
        </button>
        <button className="btn btn-sm" onClick={() => setDigitalZoom((z) => Math.min(5, +(z + 0.25).toFixed(2)))}>
          <ZoomIn size={13} />
        </button>
        <button className="btn btn-sm" onClick={() => { setDigitalZoom(1); setPan({ x: 0, y: 0 }); }}>
          重設視角
        </button>
        {specimen.sourceMaterialId && onJumpToSourceSlide && (
          <button
            className="btn btn-sm"
            onClick={() => onJumpToSourceSlide(specimen.sourceMaterialId!, specimen.sourcePageOrSlideNum ?? 1)}
          >
            <BookOpen size={13} /> 回到原始簡報 (p.{specimen.sourcePageOrSlideNum ?? 1})
          </button>
        )}
      </div>

      {/* Main Interactive Microscope Viewport */}
      <div
        onWheel={handleWheel}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          handlePointerUp();
          setLoupePos(null);
        }}
        style={{
          position: 'relative',
          overflow: 'hidden',
          background: '#0f172a',
          borderRadius: 10,
          minHeight: 360,
          maxHeight: 540,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          touchAction: 'none',
          cursor: tool === 'pan' ? 'grab' : tool === 'loupe' ? 'zoom-in' : 'crosshair',
        }}
      >
        {!imgUrl ? (
          <div className="small" style={{ color: '#e2e8f0', padding: 24, textAlign: 'center' }}>
            尚未載入離線圖片原檔（請於圖庫重新下載此切片）。
          </div>
        ) : (
          <div
            ref={imgBoxRef}
            style={{
              position: 'relative',
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${digitalZoom})`,
              transformOrigin: 'center center',
              transition: draggingRef.current ? 'none' : 'transform 0.08s ease-out',
              maxWidth: '100%',
            }}
          >
            <img
              src={imgUrl}
              alt={isAnswerHiddenMode ? '切片測驗影像' : specimen.nameZh || specimen.nameEn || '真實切片影像'}
              draggable={false}
              style={{ display: 'block', maxWidth: '100%', maxHeight: 500, userSelect: 'none' }}
            />

            {/* Vector Annotation & Answer Mask SVG Layer (Normalized 0..1 Coordinates!) */}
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
              {visibleAnnotations.map((ann) => {
                // Always render answer_mask when hiding answers, even if other teaching annotations are hidden
                if (ann.kind === 'answer_mask') {
                  if (!isAnswerHiddenMode && ann.revealed) return null;
                  return (
                    <rect
                      key={ann.id}
                      x={ann.u * 1000}
                      y={ann.v * 1000}
                      width={(ann.w ?? 0.1) * 1000}
                      height={(ann.h ?? 0.05) * 1000}
                      fill="#0f172a"
                      stroke="#f59e0b"
                      strokeWidth={3}
                    />
                  );
                }
                if (!showAnnotations || isAnswerHiddenMode) return null;

                if (ann.kind === 'box') {
                  return (
                    <rect
                      key={ann.id}
                      x={ann.u * 1000}
                      y={ann.v * 1000}
                      width={(ann.w ?? 0) * 1000}
                      height={(ann.h ?? 0) * 1000}
                      fill="none"
                      stroke={ann.color}
                      strokeWidth={5}
                    />
                  );
                }
                if (ann.kind === 'circle') {
                  return (
                    <ellipse
                      key={ann.id}
                      cx={(ann.u + (ann.w ?? 0) / 2) * 1000}
                      cy={(ann.v + (ann.h ?? 0) / 2) * 1000}
                      rx={((ann.w ?? 0) / 2) * 1000}
                      ry={((ann.h ?? 0) / 2) * 1000}
                      fill="none"
                      stroke={ann.color}
                      strokeWidth={5}
                    />
                  );
                }
                if (ann.kind === 'arrow') {
                  return (
                    <line
                      key={ann.id}
                      x1={ann.u * 1000}
                      y1={ann.v * 1000}
                      x2={(ann.u2 ?? ann.u) * 1000}
                      y2={(ann.v2 ?? ann.v) * 1000}
                      stroke={ann.color}
                      strokeWidth={6}
                      strokeLinecap="round"
                    />
                  );
                }
                if (ann.kind === 'freehand' && ann.points) {
                  const d = ann.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.u * 1000} ${p.v * 1000}`).join(' ');
                  return <path key={ann.id} d={d} fill="none" stroke={ann.color} strokeWidth={5} strokeLinecap="round" />;
                }
                if (ann.kind === 'text' && ann.label) {
                  return (
                    <text
                      key={ann.id}
                      x={ann.u * 1000}
                      y={ann.v * 1000}
                      fill={ann.color}
                      fontSize={28}
                      fontWeight={700}
                    >
                      {ann.label}
                    </text>
                  );
                }
                return null;
              })}
            </svg>
          </div>
        )}

        {/* Local Magnifier Loupe Overlay */}
        {tool === 'loupe' && loupePos && imgUrl && (
          <div
            style={{
              position: 'absolute',
              right: 14,
              bottom: 14,
              width: 150,
              height: 150,
              borderRadius: '50%',
              border: '3px solid #f59e0b',
              backgroundImage: `url(${imgUrl})`,
              backgroundRepeat: 'no-repeat',
              backgroundSize: '300% 300%',
              backgroundPosition: `${loupePos.u * 100}% ${loupePos.v * 100}%`,
              boxShadow: '0 6px 18px rgba(0,0,0,0.45)',
              pointerEvents: 'none',
            }}
          />
        )}
      </div>

      {/* Answer Mask Manual Confirmation Gate */}
      {specimen.hasEmbeddedAnswerText && (
        <div className="notice-banner notice-warn small row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <span>
            ⚠ 此原圖標記含有內嵌答案文字：請使用「答案遮罩」工具完整覆蓋後勾選確認，否則禁止加入正式 OSPE 模擬考。
          </span>
          <label className="row" style={{ gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              disabled={!specimen.annotations.some(a=>a.kind==='answer_mask'&&a.w&&a.h)}
              checked={specimen.answerMaskConfirmed}
              onChange={(e) =>
                void onSaveSpecimen({
                  ...specimen,
                  answerMaskConfirmed: e.target.checked,
                  verificationStatus:
                    e.target.checked && (specimen.nameZh || specimen.nameEn)
                      ? 'mask_confirmed_exam_ready'
                      : specimen.verificationStatus,
                  updatedAt: new Date().toISOString(),
                })
              }
            />
            <strong>本人已確認答案遮罩完整（允許加入正式模擬考）</strong>
          </label>
        </div>
      )}

      {/* Mode A: Teaching Mode Panel */}
      {studyMode === 'teaching' && (
        <div className="grid-2 small">
          <div className="card-subtle stack-xs">
            <strong>{specimen.nameZh || '（尚未命名）'} {specimen.nameEn ? `(${specimen.nameEn})` : ''}</strong>
            <div>器官／組織：{specimen.organ || '待填'} · {specimen.tissueType || '待填'} ｜ 染色：{specimen.stainMethod}</div>
            <div>來源：{specimen.sourceMaterialTitle}{specimen.sourcePageOrSlideNum ? ` (p.${specimen.sourcePageOrSlideNum})` : ''} ｜ 可信度 {specimen.credibilityTier}</div>
            {specimen.keyStructures.length > 0 && (
              <div>重要辨識構造：{specimen.keyStructures.join('、')}</div>
            )}
          </div>
          <div className="card-subtle stack-xs">
            <strong>辨識特徵與鑑別重點</strong>
            <div>教師標註／特徵：{specimen.teacherNotes || '尚無（可於下方中繼資料補充）'}</div>
            <div>個人標註：{specimen.personalNotes || '尚無'}</div>
            <div>常見出題位置：{specimen.highYieldExamSpots || '尚無'}</div>
            <div>易混淆鑑別：{specimen.differentialPoints || '尚無'}</div>
          </div>
        </div>
      )}

      {/* Mode B: Guided Recognition Mode */}
      {studyMode === 'guided' && (
        <div className="card-subtle stack-sm small">
          <strong>B. 引導辨識模式（先觀察與推論，逐級提示，最後揭露答案）</strong>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn btn-sm" onClick={() => setGuidedStep((s) => (s < 1 ? 1 : s))}>
              提示 1：染色與倍率線索
            </button>
            <button className="btn btn-sm" onClick={() => setGuidedStep((s) => (s < 2 ? 2 : s))}>
              提示 2：關鍵構造特徵
            </button>
            <button className="btn btn-sm btn-primary" onClick={() => setGuidedStep(3)}>
              揭露完整答案與解釋
            </button>
          </div>
          {guidedStep >= 1 && (
            <div className="notice-banner">
              提示 1｜染色方式：{specimen.stainMethod}；原始光學倍率：{specimen.opticalMagnification}；單元：{specimen.unitName}
            </div>
          )}
          {guidedStep >= 2 && (
            <div className="notice-banner">
              提示 2｜重要辨識構造：{specimen.keyStructures.join('、') || specimen.differentialPoints || '請先觀察細胞排列與核型態'}
            </div>
          )}
          <textarea
            className="textarea"
            rows={2}
            value={reasoningInput}
            onChange={(e) => setReasoningInput(e.target.value)}
            placeholder="請先寫下你的判斷依據（例：單層柱狀上皮伴隨杯狀細胞與微絨毛）..."
          />
          {guidedStep === 3 && (
            <div className="notice-banner">
              <CheckCircle2 size={14} style={{ verticalAlign: 'middle' }} />{' '}
              <strong>答案：{specimen.nameZh} ({specimen.nameEn})</strong> — {specimen.teacherNotes || specimen.differentialPoints || '請核對原始簡報頁。'}
            </div>
          )}
        </div>
      )}

      {/* Mode C & D: Closed-Book Recognition / Unseen Image Transfer Mode */}
      {(studyMode === 'closed_book' || studyMode === 'unseen_transfer') && (
        <div className="card-subtle stack-sm small">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
            <strong>
              {studyMode === 'unseen_transfer'
                ? 'D. 陌生圖片遷移模式（僅抽取不同 originImageGroupId 之真實圖片，嚴禁同原圖裁切冒充）'
                : 'C. 閉卷辨識模式（隱藏答案與標註，記錄耗時、信心與混淆對象）'}
            </strong>
            {studyMode === 'unseen_transfer' && onSelectSpecimen && (
              <button
                className="btn btn-sm btn-primary"
                disabled={unseenTransferCandidates.length === 0}
                onClick={() => {
                  const pick = unseenTransferCandidates[Math.floor(Math.random() * unseenTransferCandidates.length)];
                  if (pick) onSelectSpecimen(pick.id);
                }}
              >
                抽取同組織不同來源陌生圖 ({unseenTransferCandidates.length})
              </button>
            )}
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ flex: 1, minWidth: 220 }}
              value={recallAnswer}
              onChange={(e) => setRecallAnswer(e.target.value)}
              placeholder="輸入中文、英文或中英混合答案（例：Simple columnar epithelium / 單層柱狀上皮）..."
            />
            <select
              className="select"
              style={{ width: 130 }}
              value={confidence}
              onChange={(e) => setConfidence(Number(e.target.value) as 1 | 2 | 3)}
            >
              <option value={1}>信心：1 (猜測)</option>
              <option value={2}>信心：2 (中等)</option>
              <option value={3}>信心：3 (非常確定)</option>
            </select>
            <button className="btn btn-sm btn-primary" onClick={() => void handleSubmitRecall()}>
              <ShieldCheck size={14} /> 送出並記錄複習
            </button>
          </div>
          <input
            className="input"
            value={confusedWith}
            onChange={(e) => setConfusedWith(e.target.value)}
            placeholder="選填：如果剛才猶豫或答錯，你原本以為它是哪個構造？（寫入個人混淆矩陣）"
          />
          {lastFeedback && <div className="notice-banner">{lastFeedback}</div>}
        </div>
      )}
    </div>
  );
};
