import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  FileSpreadsheet,
  Link2,
  Plus,
  ShieldCheck,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  LabOspeQuestion,
  LabSlideSpecimen,
  OspeLocationSpot,
} from '../types/labModels';
import type { ParsedDocxAnswerCandidate } from '../engines/labAtlasEngine';
import {
  buildManualRowsFromSpecimens,
  buildOspeMappingPreview,
  confirmSingleOspeQuestion,
  confirmSpecimenAsReference,
  parseOspeMappingCsv,
  parseQuestionNumbersToken,
  type OspeCsvRole,
  type ParsedOspeCsvRow,
  type PreviewImageMappingEntry,
} from '../engines/ospeCsvMappingEngine';

interface Props {
  scopedSpecimens: LabSlideSpecimen[];
  docxAnswers: ParsedDocxAnswerCandidate[];
  answerDocId: string;
  answerDocVersion: string;
  answerDocName: string;
  existingQuestions: LabOspeQuestion[];
  onReloadLabDb: () => Promise<void>;
  onStatusMessage: (msg: string) => void;
  onErrorMessage: (msg: string) => void;
}

const SpecimenThumbButton: React.FC<{
  entry: PreviewImageMappingEntry;
  active: boolean;
  onClick: () => void;
}> = ({ entry, active, onClick }) => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!entry.specimen?.imageBlob) return;
    const u = URL.createObjectURL(entry.specimen.imageBlob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [entry.specimen?.id, entry.specimen?.imageBlob]);

  return (
    <button
      type="button"
      className="card-subtle stack-xs small"
      style={{
        minWidth: 145,
        maxWidth: 170,
        textAlign: 'left',
        cursor: 'pointer',
        padding: 6,
        borderColor: active ? 'var(--brand-navy)' : entry.paused ? 'var(--med-danger)' : undefined,
        borderWidth: active ? 2 : 1,
      }}
      onClick={onClick}
    >
      {url ? (
        <img
          src={url}
          alt={entry.filename}
          style={{ width: '100%', height: 64, objectFit: 'cover', borderRadius: 4, background: '#0f172a' }}
        />
      ) : (
        <div
          className="muted"
          style={{
            height: 64,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'var(--bg-elevated)',
            borderRadius: 4,
            fontSize: '0.72rem',
          }}
        >
          {entry.specimen ? '無縮圖' : '缺檔'}
        </div>
      )}
      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>
        {entry.filename}
      </div>
      <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
        <span className={`badge ${entry.role === 'reference' ? '' : 'badge-navy'}`}>
          {entry.role === 'reference' ? '參考圖' : `題號 ${entry.questionItems.length}`}
        </span>
        {entry.paused && <span className="badge badge-danger">暫停</span>}
      </div>
    </button>
  );
};

export const OspeMultiQuestionPreviewPanel: React.FC<Props> = ({
  scopedSpecimens,
  docxAnswers,
  answerDocId,
  answerDocVersion,
  answerDocName,
  existingQuestions,
  onReloadLabDb,
  onStatusMessage,
  onErrorMessage,
}) => {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [rows, setRows] = useState<ParsedOspeCsvRow[]>([]);
  const [csvFileName, setCsvFileName] = useState<string>('');
  const [csvHeaderError, setCsvHeaderError] = useState<string | null>(null);
  const [selectedEntryIdx, setSelectedEntryIdx] = useState<number>(0);

  // Per-question editable answer text overrides (strictly in-memory until user clicks Confirm!)
  const [answerEdits, setAnswerEdits] = useState<Record<string, string>>({});
  // Per-question location spots (supports 同號多處 & 多題共用一位置)
  const [spotsByKey, setSpotsByKey] = useState<Record<string, OspeLocationSpot[]>>({});
  const [sharedGroupByKey, setSharedGroupByKey] = useState<Record<string, string>>({});
  const [markingKey, setMarkingKey] = useState<string | null>(null);

  // Zoomable original image state
  const [zoomPct, setZoomPct] = useState<number>(100);
  const [activeImgUrl, setActiveImgUrl] = useState<string | null>(null);
  const [confirmBusyKey, setConfirmBusyKey] = useState<string | null>(null);

  // Recompute preview dynamically whenever rows, scopedSpecimens, docxAnswers, or existingQuestions change
  const report = useMemo(() => {
    if (!previewOpen) return null;
    return buildOspeMappingPreview({
      rows,
      scopedSpecimens,
      docxAnswers,
      answerDocId,
      answerDocVersion,
      existingQuestions,
    });
  }, [previewOpen, rows, scopedSpecimens, docxAnswers, answerDocId, answerDocVersion, existingQuestions]);

  const activeEntry = report?.entries[selectedEntryIdx] ?? report?.entries[0];

  useEffect(() => {
    if (!activeEntry?.specimen?.imageBlob) {
      setActiveImgUrl(null);
      return;
    }
    const u = URL.createObjectURL(activeEntry.specimen.imageBlob);
    setActiveImgUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [activeEntry?.specimen?.id, activeEntry?.specimen?.imageBlob]);

  const handleImportCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCsvHeaderError(null);
    try {
      const text = await file.text();
      const parsed = parseOspeMappingCsv(text);
      if (!parsed.validHeader) {
        setCsvHeaderError(parsed.headerError ?? 'CSV 格式不合法');
        onErrorMessage(parsed.headerError ?? 'CSV 格式不合法');
        return;
      }
      setCsvFileName(file.name);
      setRows(parsed.rows);
      setSelectedEntryIdx(0);
      setAnswerEdits({});
      setSpotsByKey({});
      setSharedGroupByKey({});
      setMarkingKey(null);
      setPreviewOpen(true);
      onStatusMessage(
        `已於瀏覽器本機載入「${file.name}」（共 ${parsed.rows.length} 列，全部以待確認 pending 預覽，尚未寫入任何正式答案）。`
      );
    } catch (err) {
      onErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleStartManualPreview = () => {
    if (scopedSpecimens.length === 0) {
      onErrorMessage('目前所選資料夾範圍尚無已匯入圖庫的圖片，請先匯入圖片或切換資料夾。');
      return;
    }
    setCsvHeaderError(null);
    setCsvFileName('手動多題編輯（未匯入 CSV）');
    setRows(buildManualRowsFromSpecimens(scopedSpecimens));
    setSelectedEntryIdx(0);
    setAnswerEdits({});
    setSpotsByKey({});
    setSharedGroupByKey({});
    setMarkingKey(null);
    setPreviewOpen(true);
  };

  const handleCancelPreview = () => {
    setPreviewOpen(false);
    setRows([]);
    setCsvFileName('');
    setCsvHeaderError(null);
    setAnswerEdits({});
    setSpotsByKey({});
    setSharedGroupByKey({});
    setMarkingKey(null);
    setZoomPct(100);
    onStatusMessage('已取消並關閉候選預覽（未變更任何正式答案）。');
  };

  const updateRowAt = (rowIndex: number, patch: Partial<ParsedOspeCsvRow>) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowIndex !== rowIndex) return r;
        const nextRole: OspeCsvRole | '' = patch.role !== undefined ? patch.role : r.role;
        const nextRawNums =
          patch.rawQuestionNumbers !== undefined ? patch.rawQuestionNumbers : r.rawQuestionNumbers;
        const formatErrors: string[] = [];
        let questionNumbers: number[] = [];

        if (!r.filename) formatErrors.push('缺少檔名');
        if (nextRole === 'reference') {
          if (nextRawNums.trim().length > 0) {
            formatErrors.push('reference 參考圖的題號須留空');
          }
        } else if (nextRole === 'question') {
          if (nextRawNums.trim().length > 0) {
            const p = parseQuestionNumbersToken(nextRawNums);
            questionNumbers = p.numbers;
            formatErrors.push(...p.errors);
          }
        }

        return {
          ...r,
          ...patch,
          role: nextRole,
          rawQuestionNumbers: nextRawNums,
          questionNumbers,
          reviewStatus: 'pending',
          formatErrors,
        };
      })
    );
  };

  const handleImageClickAddSpot = (e: React.MouseEvent<HTMLImageElement>) => {
    if (!markingKey) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const u = Number(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)).toFixed(3));
    const v = Number(Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)).toFixed(3));
    setSpotsByKey((prev) => {
      const cur = prev[markingKey] ?? [];
      return {
        ...prev,
        [markingKey]: [
          ...cur,
          { id: `spot_${Date.now()}_${cur.length + 1}`, label: `位置 ${cur.length + 1}`, u, v },
        ],
      };
    });
  };

  const handleConfirmSingleQuestion = async (
    entry: PreviewImageMappingEntry,
    qNum: number,
    allowOverwriteVerified = false
  ) => {
    if (!entry.specimen) {
      onErrorMessage('找不到對應圖庫原圖，無法確認寫入。');
      return;
    }
    const item = entry.questionItems.find((q) => q.questionNumber === qNum);
    if (!item || item.status === 'paused_conflict') {
      onErrorMessage('此題目前存在疑義已暫停，請先修正後再確認。');
      return;
    }
    const key = `${entry.entryId}::${qNum}`;
    const effectiveAnswer = (answerEdits[key] ?? item.answerText).trim();
    if (!effectiveAnswer) {
      onErrorMessage(`題號 #${qNum} 尚無答案文字，請輸入後再確認。`);
      return;
    }

    setConfirmBusyKey(key);
    try {
      const outcome = await confirmSingleOspeQuestion({
        specimen: entry.specimen,
        questionNumber: qNum,
        answerText: effectiveAnswer,
        answerDocId,
        answerDocVersion,
        answerDocName,
        suggestedUnit: item.suggestedUnit,
        slideNumberHint: entry.slideNumber || undefined,
        csvNote: entry.note || undefined,
        locationSpots: spotsByKey[key] ?? item.locationSpots,
        sharedLocationGroupId: sharedGroupByKey[key] ?? item.sharedLocationGroupId,
        allowOverwriteVerified,
      });
      await onReloadLabDb();
      if (outcome.status === 'already_verified_protected') {
        onErrorMessage(outcome.message);
      } else {
        onStatusMessage(outcome.message);
      }
    } catch (err) {
      onErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setConfirmBusyKey(null);
    }
  };

  const handleConfirmReference = async (entry: PreviewImageMappingEntry) => {
    if (!entry.specimen) return;
    await confirmSpecimenAsReference({
      specimen: entry.specimen,
      slideNumberHint: entry.slideNumber || undefined,
    });
    await onReloadLabDb();
    onStatusMessage(`已將「${entry.filename}」標記為參考圖（保留於圖庫，預設排除於正式跑台與計分）。`);
  };

  return (
    <div id="ospe-multi-question-preview-panel" className="stack-sm" style={{ marginTop: 8, paddingTop: 8, borderTop: '1px dashed var(--border-subtle)' }}>
      {/* Action Bar: Local CSV Upload + Manual Multi-Question Editor */}
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <label className="btn btn-sm btn-primary" style={{ cursor: 'pointer' }}>
            <FileSpreadsheet size={13} /> 匯入題號對照 CSV（本機 UTF-8，不離機）
            <input
              id="input-ospe-mapping-csv"
              type="file"
              accept=".csv,text/csv"
              style={{ display: 'none' }}
              onChange={(e) => void handleImportCsvFile(e)}
            />
          </label>
          <button
            id="btn-open-manual-multi-question"
            type="button"
            className="btn btn-sm"
            onClick={handleStartManualPreview}
          >
            <Plus size={13} /> 無 CSV 手動指定單圖多題（目前範圍 {scopedSpecimens.length} 張已匯入圖）
          </button>
        </div>
        {previewOpen && (
          <button
            id="btn-cancel-ospe-preview"
            type="button"
            className="btn btn-sm"
            onClick={handleCancelPreview}
          >
            <X size={13} /> 取消預覽（不寫入正式答案）
          </button>
        )}
      </div>

      <div className="small muted">
        CSV 欄位順序：<code>filename,role,question_numbers,slide_number,review_status,note</code>（多題以 <code>|</code> 分隔，<code>reference</code> 題號留空；<code>slide_number</code> 僅供參考絕不當作題號；所有匯入皆為 <code>pending</code> 待本人逐題確認）。
      </div>

      {csvHeaderError && (
        <div className="notice-banner notice-warn small">⚠ {csvHeaderError}</div>
      )}

      {/* Side-by-Side Zoomable Candidate Preview Workspace */}
      {previewOpen && report && (
        <div className="card stack-md" style={{ borderColor: 'var(--brand-navy)' }}>
          {/* Dynamic Summary Strip (ZERO hardcoded numbers!) */}
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <strong className="small">
              單圖多題候選預覽 — {csvFileName}（答案來源：{answerDocName} · 版本 {answerDocVersion}）
            </strong>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <span className="badge badge-navy">預覽圖數：{report.totalImagesInPreview}</span>
              <span className="badge badge-ok">題目圖 (question)：{report.questionImageCount}</span>
              <span className="badge">參考圖 (reference)：{report.referenceImageCount}</span>
              <span className="badge badge-navy">候選題數：{report.totalCandidateQuestions}</span>
              <span className="badge badge-ok">已人工核對：{report.verifiedQuestionCount}</span>
              {report.pausedEntryCount > 0 && (
                <span className="badge badge-danger">有疑義已暫停：{report.pausedEntryCount}</span>
              )}
            </div>
          </div>

          {/* Global Warnings (Cross-image duplicates, missing DOCX numbers, etc.) */}
          {report.globalWarnings.length > 0 && (
            <div className="notice-banner notice-warn stack-xs small">
              {report.globalWarnings.map((w, i) => (
                <div key={i}>
                  <AlertTriangle size={12} style={{ verticalAlign: 'middle' }} /> {w}
                </div>
              ))}
            </div>
          )}

          {/* Thumbnail Filmstrip */}
          <div className="row" style={{ gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
            {report.entries.map((entry, idx) => (
              <SpecimenThumbButton
                key={entry.entryId}
                entry={entry}
                active={idx === selectedEntryIdx}
                onClick={() => {
                  setSelectedEntryIdx(idx);
                  setMarkingKey(null);
                  setZoomPct(100);
                }}
              />
            ))}
          </div>

          {/* Side-by-Side: Left Zoomable Original Image | Right Editable Multi-Question Verification */}
          {activeEntry && (
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 1.1fr) minmax(300px, 1fr)', gap: 14 }}>
              {/* Left: Zoomable Image + Location Spot Markers */}
              <div className="card-subtle stack-sm">
                <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <strong className="small" style={{ wordBreak: 'break-all' }}>
                    {activeEntry.filename}
                  </strong>
                  <div className="row" style={{ gap: 4 }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setZoomPct((z) => Math.max(100, z - 25))}
                      title="縮小"
                    >
                      <ZoomOut size={13} />
                    </button>
                    <span className="small muted">{zoomPct}%</span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setZoomPct((z) => Math.min(400, z + 25))}
                      title="放大原圖"
                    >
                      <ZoomIn size={13} />
                    </button>
                  </div>
                </div>

                {/* Slide number (reference-only!) & plain-text note */}
                <div className="row small muted" style={{ gap: 8, flexWrap: 'wrap' }}>
                  {activeEntry.slideNumber && (
                    <span className="badge">Slide 參考編號：{activeEntry.slideNumber}（非題號）</span>
                  )}
                  {activeEntry.note && (
                    <span>備註（純文字）：{activeEntry.note}</span>
                  )}
                </div>

                {markingKey && (
                  <div className="notice-banner small">
                    <Crosshair size={13} style={{ verticalAlign: 'middle' }} /> 標記位置模式中：直接點擊下方原圖即可為該題新增多個標記點（同號多處）。
                    <button type="button" className="btn btn-sm" style={{ marginLeft: 8 }} onClick={() => setMarkingKey(null)}>
                      結束標記
                    </button>
                  </div>
                )}

                <div
                  style={{
                    maxHeight: 420,
                    overflow: 'auto',
                    background: '#0f172a',
                    borderRadius: 6,
                    position: 'relative',
                  }}
                  onWheel={(e) => {
                    if (e.ctrlKey || e.metaKey) {
                      e.preventDefault();
                      setZoomPct((z) => Math.max(100, Math.min(400, z + (e.deltaY < 0 ? 20 : -20))));
                    }
                  }}
                >
                  {activeImgUrl ? (
                    <div style={{ position: 'relative', width: `${zoomPct}%`, display: 'inline-block' }}>
                      <img
                        src={activeImgUrl}
                        alt={activeEntry.filename}
                        style={{
                          width: '100%',
                          display: 'block',
                          cursor: markingKey ? 'crosshair' : 'default',
                        }}
                        onClick={handleImageClickAddSpot}
                      />
                      {/* Render all marked spots on this image */}
                      {activeEntry.questionItems.flatMap((qi) => {
                        const k = `${activeEntry.entryId}::${qi.questionNumber}`;
                        const spots = spotsByKey[k] ?? qi.locationSpots;
                        return spots.map((sp, sIdx) => (
                          <div
                            key={`${k}_${sp.id}`}
                            style={{
                              position: 'absolute',
                              left: `${sp.u * 100}%`,
                              top: `${sp.v * 100}%`,
                              transform: 'translate(-50%, -50%)',
                              background: '#ef4444',
                              color: '#fff',
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              padding: '1px 5px',
                              borderRadius: 999,
                              border: '1.5px solid #fff',
                              pointerEvents: 'none',
                            }}
                          >
                            #{qi.questionNumber}
                            {spots.length > 1 ? `-${sIdx + 1}` : ''}
                          </div>
                        ));
                      })}
                    </div>
                  ) : (
                    <div className="small muted" style={{ padding: 24, textAlign: 'center', color: '#cbd5e1' }}>
                      找不到對應本機圖片原檔（請確認該圖檔已匯入目前資料夾圖庫）。
                    </div>
                  )}
                </div>
              </div>

              {/* Right: Role, Editable Question Numbers & Per-Question Verification */}
              <div className="card-subtle stack-sm">
                {/* Row-level issues */}
                {activeEntry.issues.length > 0 && (
                  <div className="notice-banner notice-warn stack-xs small">
                    {activeEntry.issues.map((iss, i) => (
                      <div key={i}>⚠ {iss}</div>
                    ))}
                  </div>
                )}

                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <label className="small row" style={{ gap: 4 }}>
                    角色 (role)：
                    <select
                      className="select"
                      style={{ width: 145 }}
                      value={activeEntry.role}
                      onChange={(e) => {
                        const nextRole = e.target.value as OspeCsvRole;
                        const rowIdx = rows.find((r) => r.filename === activeEntry.filename)?.rowIndex;
                        if (rowIdx !== undefined) {
                          updateRowAt(rowIdx, {
                            role: nextRole,
                            rawQuestionNumbers: nextRole === 'reference' ? '' : activeEntry.rawQuestionNumbersInput,
                          });
                        }
                      }}
                    >
                      <option value="question">question（題目圖）</option>
                      <option value="reference">reference（參考圖）</option>
                    </select>
                  </label>

                  {activeEntry.role === 'question' && (
                    <label className="small row" style={{ gap: 4, flex: 1, minWidth: 160 }}>
                      題號（以 | 分隔）：
                      <input
                        id="input-edit-question-numbers"
                        className="input"
                        placeholder="例：1|2|3"
                        value={activeEntry.rawQuestionNumbersInput}
                        onChange={(e) => {
                          const rowIdx = rows.find((r) => r.filename === activeEntry.filename)?.rowIndex;
                          if (rowIdx !== undefined) {
                            updateRowAt(rowIdx, { rawQuestionNumbers: e.target.value });
                          }
                        }}
                      />
                    </label>
                  )}
                </div>

                {/* Reference-only confirmation */}
                {activeEntry.role === 'reference' && (
                  <div className="card-subtle stack-xs small">
                    <div>
                      此圖片角色為 <strong>reference（參考圖）</strong>：保留在圖庫供複習瀏覽，預設排除於正式跑台與計分之外。
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={!activeEntry.specimen || activeEntry.paused}
                      onClick={() => void handleConfirmReference(activeEntry)}
                    >
                      <ShieldCheck size={13} />{' '}
                      {activeEntry.referenceConfirmedInDb
                        ? '已確認為參考圖（排除正式跑台）'
                        : '確認設為參考圖（不計分）'}
                    </button>
                  </div>
                )}

                {/* Per-question cards for this image */}
                {activeEntry.role === 'question' && (
                  <div className="stack-sm" style={{ maxHeight: 370, overflowY: 'auto' }}>
                    {activeEntry.questionItems.length === 0 ? (
                      <div className="small muted">
                        尚未指定此圖的題號。請於上方輸入正整數題號（單圖多題請用 <code>|</code> 分隔，例如 <code>1|2</code>）。
                      </div>
                    ) : (
                      activeEntry.questionItems.map((qi, qIdx) => {
                        const key = `${activeEntry.entryId}::${qi.questionNumber}`;
                        const answerVal = answerEdits[key] ?? qi.answerText;
                        const spots = spotsByKey[key] ?? qi.locationSpots;
                        const sharedGroup = sharedGroupByKey[key] ?? qi.sharedLocationGroupId ?? '';
                        const prevItem = qIdx > 0 ? activeEntry.questionItems[qIdx - 1] : null;
                        const prevKey = prevItem ? `${activeEntry.entryId}::${prevItem.questionNumber}` : null;

                        return (
                          <div
                            key={key}
                            className="card-subtle stack-xs small"
                            style={{
                              borderLeft: `3px solid ${
                                qi.status === 'verified'
                                  ? 'var(--med-ok)'
                                  : qi.status === 'paused_conflict'
                                    ? 'var(--med-danger)'
                                    : 'var(--brand-navy)'
                              }`,
                            }}
                          >
                            <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                              <strong>DOCX 原題號 #{qi.questionNumber}</strong>
                              <span
                                className={`badge ${
                                  qi.status === 'verified'
                                    ? 'badge-ok'
                                    : qi.status === 'paused_conflict'
                                      ? 'badge-danger'
                                      : 'badge-warn'
                                }`}
                              >
                                {qi.status === 'verified'
                                  ? '已人工核對（受保護）'
                                  : qi.status === 'paused_conflict'
                                    ? '有疑義已暫停'
                                    : '待確認 (pending)'}
                              </span>
                            </div>

                            {qi.conflictReasons.length > 0 && (
                              <div style={{ color: 'var(--med-danger)' }}>
                                {qi.conflictReasons.map((r, i) => (
                                  <div key={i}>⚠ {r}</div>
                                ))}
                              </div>
                            )}

                            <input
                              className="input"
                              value={answerVal}
                              onChange={(e) => setAnswerEdits((prev) => ({ ...prev, [key]: e.target.value }))}
                              placeholder="DOCX 原答案文字（核對前可手動微調）"
                            />

                            {/* Multi-location (同號多處) & Shared-location (多題共用一位置) controls */}
                            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className={`btn btn-sm ${markingKey === key ? 'btn-active' : ''}`}
                                onClick={() => setMarkingKey((cur) => (cur === key ? null : key))}
                              >
                                <Crosshair size={12} /> 標記位置 ({spots.length} 處)
                              </button>
                              {prevItem && prevKey && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => {
                                    const grp = sharedGroupByKey[prevKey] || `G${prevItem.questionNumber}_${qi.questionNumber}`;
                                    const prevSpots = spotsByKey[prevKey] ?? prevItem.locationSpots;
                                    setSharedGroupByKey((p) => ({ ...p, [prevKey]: grp, [key]: grp }));
                                    if (prevSpots.length > 0) {
                                      setSpotsByKey((p) => ({ ...p, [key]: [...prevSpots] }));
                                    }
                                  }}
                                >
                                  <Link2 size={12} /> 與 #{prevItem.questionNumber} 共用位置
                                </button>
                              )}
                              {sharedGroup && (
                                <span className="badge">共用箭頭組：{sharedGroup}</span>
                              )}
                            </div>

                            {/* Per-question Confirm Button (Protected against silent overwrite!) */}
                            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                              {qi.alreadyVerifiedInDb ? (
                                <>
                                  <span className="muted">既有核對答案：{qi.existingVerifiedAnswer}</span>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={confirmBusyKey === key || qi.status === 'paused_conflict'}
                                    onClick={() => void handleConfirmSingleQuestion(activeEntry, qi.questionNumber, true)}
                                  >
                                    覆蓋更新此已核對題
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  disabled={
                                    confirmBusyKey === key ||
                                    qi.status === 'paused_conflict' ||
                                    !activeEntry.specimen
                                  }
                                  onClick={() => void handleConfirmSingleQuestion(activeEntry, qi.questionNumber, false)}
                                >
                                  <CheckCircle2 size={12} />{' '}
                                  {confirmBusyKey === key ? '寫入中...' : `確認題 #${qi.questionNumber} 寫入正式答案`}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
