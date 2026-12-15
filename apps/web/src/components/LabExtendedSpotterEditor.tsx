import { PinHelper } from './LabAssist';
import { HISTO_TOPICS } from '../engines/ospeScope';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  Edit3,
  Eye,
  EyeOff,
  FileJson,
  Plus,
  ShieldAlert,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  LabExtendedSpotterPoint,
  LabImageAnnotation,
  LabSlideSpecimen,
  LabSpotterOrigin,
  OspeAcceptedRegion,
  OspeLocationSpot,
} from '../types/labModels';
import type { ExamPaper, Question } from '../types/models';
import {
  SPOTTER_ORIGIN_LABELS,
  checkSpotterVersionAlignment,
  clientPointToNormalizedImageCoords,
  findVerifiedMoexQuestionsForStructure,
  importSpotterPrototypeJson,
  isMaskCoveringAnySpotterPoint,
} from '../engines/spotterExtensionEngine';

interface Props {
  specimen: LabSlideSpecimen;
  extendedPoints: LabExtendedSpotterPoint[];
  moexQuestions: Question[];
  examPapers: ExamPaper[];
  onSaveExtendedPoint: (pt: LabExtendedSpotterPoint) => Promise<void>;
  onDeleteExtendedPoint: (id: string) => Promise<void>;
  onUpdateSpecimen: (updated: LabSlideSpecimen) => Promise<void>;
  onReloadLabDb?: () => Promise<void>;
}

type CanvasToolMode = 'place_point' | 'draw_hit_box' | 'draw_hit_polygon' | 'draw_mask';

export const LabExtendedSpotterEditor: React.FC<Props> = ({
  specimen,
  extendedPoints,
  moexQuestions,
  examPapers,
  onSaveExtendedPoint,
  onDeleteExtendedPoint,
  onUpdateSpecimen,
  onReloadLabDb,
}) => {
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [toolMode, setToolMode] = useState<CanvasToolMode>('place_point');
  const [studentPreview, setStudentPreview] = useState(false);

  // Editing / creating form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [topic,setTopic]=useState('');
  const [nameZh, setNameZh] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [aliasesText, setAliasesText] = useState('');
  const [origin, setOrigin] = useState<LabSpotterOrigin>('textbook_extension');
  const [identificationClues, setIdentificationClues] = useState('');
  const [differentialPoints, setDifferentialPoints] = useState('');
  const [functionAndExtension, setFunctionAndExtension] = useState('');
  const [sourceRef, setSourceRef] = useState(specimen.sourceMaterialTitle || '');
  const [sourcePageNum, setSourcePageNum] = useState(
    specimen.sourcePageOrSlideNum ? String(specimen.sourcePageOrSlideNum) : ''
  );
  const [needsHigherMagOriginal, setNeedsHigherMagOriginal] = useState(false);
  const [sharedGroupId, setSharedGroupId] = useState('');

  // Draft spatial markers for the point being created/edited
  const [draftPoints, setDraftPoints] = useState<OspeLocationSpot[]>([]);
  const [draftRegions, setDraftRegions] = useState<OspeAcceptedRegion[]>([]);
  const [draftPolyPts, setDraftPolyPts] = useState<Array<{ u: number; v: number }>>([]);
  const [dragStart, setDragStart] = useState<{ u: number; v: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ u: number; v: number } | null>(null);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const paperMap = useMemo(() => new Map(examPapers.map((p) => [p.id, p])), [examPapers]);

  const specimenPoints = useMemo(
    () => extendedPoints.filter((p) => p.specimenId === specimen.id),
    [extendedPoints, specimen.id]
  );

  const answerMasks = useMemo(
    () => specimen.annotations.filter((a) => a.kind === 'answer_mask'),
    [specimen.annotations]
  );

  useEffect(() => {
    if (!specimen.imageBlob) {
      setImgUrl(null);
      return;
    }
    const u = URL.createObjectURL(specimen.imageBlob);
    setImgUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [specimen.id, specimen.imageBlob]);

  useEffect(() => {
    resetForm();
  }, [specimen.id]);

  const resetForm = () => {
    setEditingId(null);
    setTopic('');
    setNameZh('');
    setNameEn('');
    setAliasesText('');
    setOrigin('textbook_extension');
    setIdentificationClues('');
    setDifferentialPoints('');
    setFunctionAndExtension('');
    setSourceRef(specimen.sourceMaterialTitle || '');
    setSourcePageNum(specimen.sourcePageOrSlideNum ? String(specimen.sourcePageOrSlideNum) : '');
    setNeedsHigherMagOriginal(false);
    setSharedGroupId('');
    setDraftPoints([]);
    setDraftRegions([]);
    setDraftPolyPts([]);
    setDragStart(null);
    setDragCurrent(null);
  };

  const loadPointForEdit = (pt: LabExtendedSpotterPoint) => {
    setEditingId(pt.id);
    setTopic(pt.topic ?? '');
    setNameZh(pt.nameZh);
    setNameEn(pt.nameEn);
    setAliasesText(pt.aliases.join(', '));
    setOrigin(pt.origin);
    setIdentificationClues(pt.identificationClues);
    setDifferentialPoints(pt.differentialPoints);
    setFunctionAndExtension(pt.functionAndExtension ?? '');
    setSourceRef(pt.sourceRef);
    setSourcePageNum(pt.sourcePageNum ? String(pt.sourcePageNum) : '');
    setNeedsHigherMagOriginal(Boolean(pt.needsHigherMagOriginal));
    setSharedGroupId(pt.sharedLocationGroupId ?? '');
    setDraftPoints(pt.points);
    setDraftRegions(pt.acceptedRegions);
    setDraftPolyPts([]);
    setStatusMsg(`正在編輯延伸考點「${pt.nameZh || pt.nameEn}」`);
    setErrorMsg(null);
  };

  const getPointerCoords = (e: React.PointerEvent<HTMLDivElement>): { u: number; v: number } | null => {
    const img = imgRef.current;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    return clientPointToNormalizedImageCoords({
      clientX: e.clientX,
      clientY: e.clientY,
      imgRect: rect,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (studentPreview) return;
    const pt = getPointerCoords(e);
    if (!pt) return;

    if (toolMode === 'place_point') {
      setDraftPoints((prev) => [
        ...prev,
        {
          id: `loc_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          u: pt.u,
          v: pt.v,
          label: `#${prev.length + 1}`,
        },
      ]);
      setStatusMsg(`已標記考點位置 (${(pt.u * 100).toFixed(1)}%, ${(pt.v * 100).toFixed(1)}%)`);
      setErrorMsg(null);
      return;
    }

    if (toolMode === 'draw_hit_polygon') {
      setDraftPolyPts((prev) => [...prev, pt]);
      return;
    }

    if (toolMode === 'draw_hit_box' || toolMode === 'draw_mask') {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragStart(pt);
      setDragCurrent(pt);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStart) return;
    const pt = getPointerCoords(e);
    if (pt) setDragCurrent(pt);
  };

  const handlePointerUp = async () => {
    if (!dragStart || !dragCurrent) return;
    const u = Math.min(dragStart.u, dragCurrent.u);
    const v = Math.min(dragStart.v, dragCurrent.v);
    const w = Math.abs(dragCurrent.u - dragStart.u);
    const h = Math.abs(dragCurrent.v - dragStart.v);
    setDragStart(null);
    setDragCurrent(null);

    if (w < 0.015 || h < 0.015) return;

    if (toolMode === 'draw_hit_box') {
      const nextRegion: OspeAcceptedRegion = {
        id: `reg_box_${Date.now()}`,
        kind: 'box',
        box: { u, v, w, h },
        confirmedByUser: true,
      };
      setDraftRegions((prev) => [...prev, nextRegion]);
      setStatusMsg('已新增矩形合法命中區，可供反向點選自動判題。');
      setErrorMsg(null);
      return;
    }

    if (toolMode === 'draw_mask') {
      const maskBox = { u, v, w, h };
      const allCoords = specimenPoints.flatMap((p) => p.points);
      if (isMaskCoveringAnySpotterPoint(maskBox, allCoords)) {
        setErrorMsg(
          '安全攔截：此答案遮罩會覆蓋已建立的考點位置，請調整遮罩範圍避免遮住題目本體！'
        );
        return;
      }
      const newMask: LabImageAnnotation = {
        id: `mask_ext_${Date.now()}`,
        kind: 'answer_mask',
        u,
        v,
        w,
        h,
        color: '#0f172a',
      };
      await onUpdateSpecimen({
        ...specimen,
        hasEmbeddedAnswerText: true,
        answerMaskConfirmed:false,
        verificationStatus:specimen.verificationStatus==='mask_confirmed_exam_ready'?'answer_verified':specimen.verificationStatus,
        annotations: [...specimen.annotations, newMask],
        updatedAt: new Date().toISOString(),
      });
      setStatusMsg('已新增獨立答案遮罩（可點選「考生視角預覽」確認不會外洩答案）。');
      setErrorMsg(null);
    }
  };

  const handleFinishPolygon = () => {
    if (draftPolyPts.length < 3) {
      setErrorMsg('多邊形命中區至少需要 3 個頂點。');
      return;
    }
    const nextRegion: OspeAcceptedRegion = {
      id: `reg_poly_${Date.now()}`,
      kind: 'polygon',
      polygon: draftPolyPts,
      confirmedByUser: true,
    };
    setDraftRegions((prev) => [...prev, nextRegion]);
    setDraftPolyPts([]);
    setStatusMsg(`已新增 ${nextRegion.polygon?.length ?? 0} 邊形合法命中區。`);
    setErrorMsg(null);
  };

  const handleSavePoint = async () => {
    if (!nameZh.trim() && !nameEn.trim()) {
      setErrorMsg('請至少填寫中文或英文構造名稱。');
      return;
    }
    if (draftPoints.length === 0) {
      setErrorMsg('請先在上方切片影像上至少點選 1 個考點位置。');
      return;
    }
    const now = new Date().toISOString();
    const existing = editingId ? specimenPoints.find((p) => p.id === editingId) : undefined;
    const aliases = aliasesText
      .split(/[,，;；/]/)
      .map((s) => s.trim())
      .filter(Boolean);

    const nextStatus =
      origin === 'ai_suggested' || topic !== (existing?.topic ?? '')
        ? 'pending'
        : existing?.verificationStatus === 'verified'
          ? 'verified'
          : 'pending';

    const point: LabExtendedSpotterPoint = {
      id: existing?.id ?? `extpt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      specimenId: specimen.id,
      imageVersionHash: specimen.sha256,
      courseId: specimen.courseId,
      unitName: specimen.unitName,
      topic:topic || undefined,
      origin,
      verificationStatus: nextStatus,
      nameZh: nameZh.trim(),
      nameEn: nameEn.trim(),
      aliases,
      identificationClues: identificationClues.trim(),
      differentialPoints: differentialPoints.trim(),
      functionAndExtension: functionAndExtension.trim() || undefined,
      sourceRef: sourceRef.trim() || specimen.sourceMaterialTitle,
      sourcePageNum: sourcePageNum.trim() ? Number(sourcePageNum.trim()) : undefined,
      needsHigherMagOriginal,
      points: draftPoints,
      acceptedRegions: draftRegions,
      sharedLocationGroupId: sharedGroupId.trim() || undefined,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    await onSaveExtendedPoint(point);
    setStatusMsg(
      `已自動儲存考點「${point.nameZh || point.nameEn}」（狀態：${
        point.verificationStatus === 'verified'
          ? '已核對'
          : '待核對 — 需按下「核對通過」才可納入正式模擬跑台'
      }）。`
    );
    setErrorMsg(null);
    resetForm();
  };

  const handleImportSpotterJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await importSpotterPrototypeJson({
        rawJsonText: text,
        targetSpecimen: specimen,
      });
      if (onReloadLabDb) await onReloadLabDb();
      setStatusMsg(
        `已成功匯入 Spotter JSON：${res.importedPoints} 個延伸考點、${res.importedMasks} 個答案遮罩、${res.importedAttempts} 筆練習紀錄。${
          res.warnings.length > 0 ? `（提醒：${res.warnings.join('；')}）` : ''
        }`
      );
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Spotter JSON 匯入失敗');
    } finally {
      e.target.value = '';
    }
  };

  const previewRect = useMemo(() => {
    if (!dragStart || !dragCurrent) return null;
    return {
      u: Math.min(dragStart.u, dragCurrent.u),
      v: Math.min(dragStart.v, dragCurrent.v),
      w: Math.abs(dragCurrent.u - dragStart.u),
      h: Math.abs(dragCurrent.v - dragStart.v),
    };
  }, [dragStart, dragCurrent]);

  return (
    <div className="card stack-md" id="lab-extended-spotter-editor">
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h3 className="section-title" style={{ margin: 0 }}>
            <Crosshair size={16} style={{ verticalAlign: 'middle' }} /> 建立延伸考點與反向定位區（同圖換構造）
          </h3>
          <div className="small muted">
            在同一張真實切片上標記其他構造、同一構造的不同位置、合法命中區（矩形／多邊形）與獨立答案遮罩。所有修改自動寫入 IndexedDB。
          </div>
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button
            className={`btn btn-sm ${studentPreview ? 'btn-primary' : ''}`}
            onClick={() => setStudentPreview((v) => !v)}
          >
            {studentPreview ? (
              <>
                <EyeOff size={13} /> 離開考生視角預覽
              </>
            ) : (
              <>
                <Eye size={13} /> 考生視角預覽
              </>
            )}
          </button>
          <button className="btn btn-sm" onClick={() => jsonInputRef.current?.click()}>
            <FileJson size={13} /> 匯入 Spotter JSON
          </button>
          <input
            ref={jsonInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={(e) => void handleImportSpotterJsonFile(e)}
          />
        </div>
      </div>

      {statusMsg && <div className="notice-banner notice-ok small">{statusMsg}</div>}
      {errorMsg && <div className="notice-banner notice-danger small">{errorMsg}</div>}

      {/* Tool Bar */}
      {!studentPreview && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button
            className={`btn btn-sm ${toolMode === 'place_point' ? 'btn-primary' : ''}`}
            onClick={() => setToolMode('place_point')}
          >
            <Crosshair size={13} /> 點選新增考點 ({draftPoints.length})
          </button>
          <button
            className={`btn btn-sm ${toolMode === 'draw_hit_box' ? 'btn-primary' : ''}`}
            onClick={() => setToolMode('draw_hit_box')}
          >
            <Square size={13} /> 框選矩形命中區 ({draftRegions.filter((r) => r.kind === 'box').length})
          </button>
          <button
            className={`btn btn-sm ${toolMode === 'draw_hit_polygon' ? 'btn-primary' : ''}`}
            onClick={() => setToolMode('draw_hit_polygon')}
          >
            多邊形命中區 ({draftRegions.filter((r) => r.kind === 'polygon').length})
          </button>
          {toolMode === 'draw_hit_polygon' && draftPolyPts.length >= 3 && (
            <button className="btn btn-sm btn-primary" onClick={handleFinishPolygon}>
              完成多邊形 ({draftPolyPts.length} 點)
            </button>
          )}
          <button
            className={`btn btn-sm ${toolMode === 'draw_mask' ? 'btn-primary' : ''}`}
            onClick={() => setToolMode('draw_mask')}
          >
            繪製獨立答案遮罩 ({answerMasks.length})
          </button>
        </div>
      )}

      {/* Interactive Image Canvas */}
      <div
        style={{
          position: 'relative',
          background: '#0f172a',
          borderRadius: 10,
          display: 'flex',
          justifyContent: 'center',
          padding: 8,
          touchAction: toolMode === 'draw_hit_box' || toolMode === 'draw_mask' ? 'none' : 'manipulation',
        }}
      >
        <div
          style={{ position: 'relative', maxWidth: '100%', cursor: studentPreview ? 'default' : 'crosshair' }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={() => void handlePointerUp()}
        >
          {imgUrl ? (
            <img
              ref={imgRef}
              src={imgUrl}
              alt={studentPreview ? '考生視角預覽' : specimen.nameZh || '切片原圖'}
              draggable={false}
              style={{ display: 'block', maxWidth: '100%', maxHeight: 400, objectFit: 'contain' }}
            />
          ) : (
            <div className="muted small" style={{ padding: 24, color: '#cbd5e1' }}>
              （此切片尚無本機圖片原檔，請先從「實驗教材與匯入」下載原圖）
            </div>
          )}

          {imgUrl && (
            <svg
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
            >
              {answerMasks.map((m) => (
                <rect
                  key={m.id}
                  x={m.u * 1000}
                  y={m.v * 1000}
                  width={(m.w ?? 0.1) * 1000}
                  height={(m.h ?? 0.05) * 1000}
                  fill="#0f172a"
                  stroke={studentPreview ? 'none' : '#f59e0b'}
                  strokeWidth={studentPreview ? 0 : 4}
                />
              ))}

              {specimenPoints.map((pt, idx) =>
                pt.points.map((loc) => (
                  <g key={`${pt.id}_${loc.id}`}>
                    <circle
                      cx={loc.u * 1000}
                      cy={loc.v * 1000}
                      r={14}
                      fill={pt.verificationStatus === 'verified' ? '#10b981' : '#f59e0b'}
                      stroke="#ffffff"
                      strokeWidth={3}
                    />
                    <text
                      x={loc.u * 1000 + 18}
                      y={loc.v * 1000 + 6}
                      fill="#ffffff"
                      fontSize={24}
                      fontWeight={700}
                    >
                      {studentPreview ? `P${idx + 1}` : `${pt.nameZh || pt.nameEn}`}
                    </text>
                  </g>
                ))
              )}

              {!studentPreview &&
                draftRegions.map((reg) =>
                  reg.kind === 'box' && reg.box ? (
                    <rect
                      key={reg.id}
                      x={reg.box.u * 1000}
                      y={reg.box.v * 1000}
                      width={reg.box.w * 1000}
                      height={reg.box.h * 1000}
                      fill="rgba(56, 189, 248, 0.2)"
                      stroke="#38bdf8"
                      strokeWidth={4}
                    />
                  ) : reg.kind === 'polygon' && reg.polygon ? (
                    <polygon
                      key={reg.id}
                      points={reg.polygon.map((p) => `${p.u * 1000},${p.v * 1000}`).join(' ')}
                      fill="rgba(168, 85, 247, 0.22)"
                      stroke="#a855f7"
                      strokeWidth={4}
                    />
                  ) : null
                )}

              {!studentPreview && draftPolyPts.length > 0 && (
                <polyline
                  points={draftPolyPts.map((p) => `${p.u * 1000},${p.v * 1000}`).join(' ')}
                  fill="none"
                  stroke="#c084fc"
                  strokeWidth={4}
                  strokeDasharray="10 6"
                />
              )}

              {!studentPreview &&
                draftPoints.map((loc) => (
                  <g key={loc.id}>
                    <circle cx={loc.u * 1000} cy={loc.v * 1000} r={15} fill="#ef4444" stroke="#fff" strokeWidth={3} />
                    <text x={loc.u * 1000 + 18} y={loc.v * 1000 + 5} fill="#fecaca" fontSize={22} fontWeight={700}>
                      新 {loc.label}
                    </text>
                  </g>
                ))}

              {!studentPreview && previewRect && (
                <rect
                  x={previewRect.u * 1000}
                  y={previewRect.v * 1000}
                  width={previewRect.w * 1000}
                  height={previewRect.h * 1000}
                  fill="rgba(251, 191, 36, 0.25)"
                  stroke="#fbbf24"
                  strokeWidth={4}
                  strokeDasharray="10 6"
                />
              )}
            </svg>
          )}
        </div>
      </div>

      {!studentPreview && specimen.courseId==='histology' && !specimen.isReferenceOnly && (
        <details className="card-subtle">
          <summary>半自動標註與本機視覺 AI</summary>
          <PinHelper key={specimen.id+specimen.sha256} sha={specimen.sha256} blob={specimen.imageBlob}
            onDraft={(h,[u,v])=>{
              if(editingId||nameZh||nameEn||draftPoints.length||draftRegions.length||draftPolyPts.length||identificationClues||differentialPoints||aliasesText||functionAndExtension||sharedGroupId||topic){
                setErrorMsg('請先儲存或清除編輯中的考點。');return
              }
              if(specimenPoints.some(pt=>[pt.nameEn,pt.nameZh].some(s=>s.trim().toLowerCase()===h.name.trim().toLowerCase())&&pt.points.some(p=>Math.hypot(p.u-u,p.v-v)<.008))){
                setErrorMsg('附近已有同名針點，請在既有考點內編輯。');return
              }
              resetForm()
              setOrigin('ai_suggested')
              setTopic(specimen.unitName==='未分類／待核對'?'':specimen.unitName)
              if(/[一-龥]/.test(h.name))setNameZh(h.name)
              else {setNameEn(h.name);setNameZh(h.zh||'')}
              setDraftPoints([{id:'candidate_'+Date.now(),label:'#1',u,v}])
              setErrorMsg(null)
              setStatusMsg((h.from||'PDF 標籤')+' · 已帶入下方表單。請核對名稱、單元、針尖與遮罩後再儲存。')
            }}/>
        </details>
      )}
      {/* Form for creating / editing extended spotter point */}
      {!studentPreview && (
        <div className="card-subtle stack-sm small">
          <div className="row-between">
            <strong>{editingId ? '編輯延伸考點' : '新增延伸考點表單'}</strong>
            {editingId && (
              <button className="btn btn-sm" onClick={resetForm}>
                取消編輯
              </button>
            )}
          </div>
          <label className="stack-xs">
            針指單元（每個構造各選一個）
            <select className="select" value={topic} onChange={e=>setTopic(e.currentTarget.value)}>
              <option value="">未指定</option>
              {[...new Set([...(specimen.courseId==='histology'?HISTO_TOPICS:[]),specimen.unitName,topic])].filter(t=>t&&t!=='未分類／待核對').map(t=><option key={t}>{t}</option>)}
            </select>
          </label>
          <div className="grid-2">
            <label className="stack-xs">
              <span>中文構造名稱</span>
              <input
                className="input"
                value={nameZh}
                onChange={(e) => setNameZh(e.target.value)}
                placeholder="例：基底膜 / 膠原纖維"
              />
            </label>
            <label className="stack-xs">
              <span>英文構造名稱</span>
              <input
                className="input"
                value={nameEn}
                onChange={(e) => setNameEn(e.target.value)}
                placeholder="e.g., Basement membrane / Collagen fiber"
              />
            </label>
            <label className="stack-xs">
              <span>同義詞／別名（逗號分隔）</span>
              <input
                className="input"
                value={aliasesText}
                onChange={(e) => setAliasesText(e.target.value)}
                placeholder="basal lamina, BM"
              />
            </label>
            <label className="stack-xs">
              <span>考點來源分類（嚴格區分權威度）</span>
              <select
                className="select"
                value={origin}
                onChange={(e) => setOrigin(e.target.value as LabSpotterOrigin)}
              >
                <option value="teacher_original">{SPOTTER_ORIGIN_LABELS.teacher_original}</option>
                <option value="past_exam">{SPOTTER_ORIGIN_LABELS.past_exam}</option>
                <option value="textbook_extension">{SPOTTER_ORIGIN_LABELS.textbook_extension}</option>
                <option value="ai_suggested">{SPOTTER_ORIGIN_LABELS.ai_suggested}</option>
              </select>
            </label>
            <label className="stack-xs">
              <span>辨認線索（由低倍到高倍）</span>
              <input
                className="input"
                value={identificationClues}
                onChange={(e) => setIdentificationClues(e.target.value)}
                placeholder="染色深淺、排列方向、細胞核位置..."
              />
            </label>
            <label className="stack-xs">
              <span>易混淆構造與鑑別依據</span>
              <input
                className="input"
                value={differentialPoints}
                onChange={(e) => setDifferentialPoints(e.target.value)}
                placeholder="平滑肌 vs 膠原纖維..."
              />
            </label>
            <label className="stack-xs">
              <span>功能與延伸考題提示</span>
              <input
                className="input"
                value={functionAndExtension}
                onChange={(e) => setFunctionAndExtension(e.target.value)}
                placeholder="主要生理功能或臨床病理連結"
              />
            </label>
            <div className="row" style={{ gap: 6 }}>
              <label className="stack-xs" style={{ flex: 2 }}>
                <span>教材來源</span>
                <input
                  className="input"
                  value={sourceRef}
                  onChange={(e) => setSourceRef(e.target.value)}
                />
              </label>
              <label className="stack-xs" style={{ flex: 1 }}>
                <span>頁碼</span>
                <input
                  className="input"
                  type="number"
                  min={1}
                  value={sourcePageNum}
                  onChange={(e) => setSourcePageNum(e.target.value)}
                />
              </label>
            </div>
          </div>
          <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <label className="row" style={{ gap: 4 }}>
              <input
                type="checkbox"
                checked={needsHigherMagOriginal}
                onChange={(e) => setNeedsHigherMagOriginal(e.target.checked)}
              />
              此構造需較高光學倍率原圖才能準確辨識（不得以數位放大冒充）
            </label>
            <input
              className="input"
              style={{ width: 200 }}
              value={sharedGroupId}
              onChange={(e) => setSharedGroupId(e.target.value)}
              placeholder="共用箭頭群組 ID（選填）"
            />
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn btn-primary btn-sm" onClick={() => void handleSavePoint()}>
              <Plus size={14} /> {editingId ? '儲存修改' : '儲存延伸考點'}
            </button>
            {draftPoints.length > 0 && (
              <button className="btn btn-sm" onClick={() => setDraftPoints([])}>
                清除待存考點 ({draftPoints.length})
              </button>
            )}
            {draftRegions.length > 0 && (
              <button className="btn btn-sm" onClick={() => setDraftRegions([])}>
                清除待存命中區 ({draftRegions.length})
              </button>
            )}
          </div>
        </div>
      )}

      {/* Existing Extended Points List */}
      <div className="stack-xs">
        <strong className="small">本切片已建立的延伸考點（{specimenPoints.length} 筆）</strong>
        {specimenPoints.length === 0 ? (
          <div className="small muted">尚未建立延伸考點。點擊上方切片圖片即可開始新增同圖其他構造或反向定位區。</div>
        ) : (
          specimenPoints.map((pt) => {
            const verCheck = checkSpotterVersionAlignment(pt, specimen);
            const linkedMoex = findVerifiedMoexQuestionsForStructure(
              [pt.nameZh, pt.nameEn, ...pt.aliases],
              moexQuestions
            );
            return (
              <div key={pt.id} className="card-subtle stack-xs small">
                <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <strong>
                      {pt.nameZh || '（無中文名）'} {pt.nameEn ? `/ ${pt.nameEn}` : ''}
                    </strong>
                    <span className="badge">{SPOTTER_ORIGIN_LABELS[pt.origin]}</span>
                    <span
                      className={`badge ${
                        pt.verificationStatus === 'verified'
                          ? 'badge-ok'
                          : pt.verificationStatus === 'revoked'
                            ? 'badge-danger'
                            : 'badge-warn'
                      }`}
                    >
                      {pt.verificationStatus === 'verified'
                        ? '已核對'
                        : pt.verificationStatus === 'revoked'
                          ? '已撤銷核對'
                          : '待核對'}
                    </span>
                    <span className="badge">
                      位置 {pt.points.length} 處 · 命中區 {pt.acceptedRegions.length} 個
                    </span>
                  </div>
                  <div className="row" style={{ gap: 4 }}>
                    <button className="btn btn-sm" onClick={() => loadPointForEdit(pt)}>
                      <Edit3 size={12} /> 編輯
                    </button>
                    {pt.verificationStatus !== 'verified' ? (
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() =>
                          void onSaveExtendedPoint({
                            ...pt,
                            verificationStatus: 'verified',
                            updatedAt: new Date().toISOString(),
                          })
                        }
                      >
                        <CheckCircle2 size={12} /> 核對通過
                      </button>
                    ) : (
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          void onSaveExtendedPoint({
                            ...pt,
                            verificationStatus: 'revoked',
                            updatedAt: new Date().toISOString(),
                          })
                        }
                      >
                        <XCircle size={12} /> 撤銷核對
                      </button>
                    )}
                    <button className="btn btn-sm" onClick={() => void onDeleteExtendedPoint(pt.id)}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {!verCheck.aligned && (
                  <div className="notice-banner notice-warn small">
                    <AlertTriangle size={13} style={{ verticalAlign: 'middle' }} /> {verCheck.warning}
                  </div>
                )}

                {pt.needsHigherMagOriginal && (
                  <div className="small muted">
                    <ShieldAlert size={12} style={{ verticalAlign: 'middle' }} /> 此構造標記為「需高光學倍率原圖」，不得以數位放大冒充高倍鏡。
                  </div>
                )}

                {pt.identificationClues && <div>辨認線索：{pt.identificationClues}</div>}
                {pt.differentialPoints && <div>易混淆鑑別：{pt.differentialPoints}</div>}
                {pt.functionAndExtension && <div>功能延伸：{pt.functionAndExtension}</div>}
                <div className="muted">
                  來源：{pt.sourceRef}
                  {pt.sourcePageNum ? ` p.${pt.sourcePageNum}` : ''}
                  {pt.sharedLocationGroupId ? ` ｜ 共用箭頭群組：${pt.sharedLocationGroupId}` : ''}
                </div>

                <div className="small" style={{ borderTop: '1px solid var(--border)', paddingTop: 4 }}>
                  <strong>相關已驗證醫師國考原題：</strong>
                  {linkedMoex.length === 0 ? (
                    <span className="muted">
                      {' '}
                      尚無已驗證之相關國考原題（僅比對本機已匯入且核對之考選部官方試題）
                    </span>
                  ) : (
                    <ul style={{ margin: '4px 0 0 18px', padding: 0 }}>
                      {linkedMoex.slice(0, 3).map((q) => {
                        const paper = paperMap.get(q.examPaperId);
                        return (
                          <li key={q.id}>
                            {paper ? `${paper.title} · ` : ''}
                            {q.stem.slice(0, 80)}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
