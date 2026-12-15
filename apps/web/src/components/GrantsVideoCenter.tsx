import { ChapterShelf } from './LabAssist';
import { regions, singleLink } from './grantCatalog';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileUp,
  Film,
  Layers,
  Plus,
  Search,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
  WifiOff,
} from 'lucide-react';
import type {
  AnatomyStructureCard,
  GrantsBodyRegion,
  GrantsDissectionVideoRecord,
} from '../types/anatomyVideoModels';
import type {
  LabCourseConfig,
  LabPracticeAttempt,
  LabSlideSpecimen,
} from '../types/labModels';
import type { AttemptRecord, ExamPaper, Question, SrsState } from '../types/models';
import { db, type MaterialKnowledgeIndexRecord } from '../db/medatlasDb';
import {
  GRANTS_BODY_REGIONS,
  GRANTS_OFFICIAL_PORTAL_URL,
  GRANTS_OFFICIAL_PRODUCT_URL,
  GRANTS_OFFICIAL_TOTAL_HOURS_NOTE,
  GRANTS_OFFICIAL_TOTAL_VIDEOS,
  buildGrantsVideoAiTutorPrompt,
  formatSecondsToTimeLabel,
  importGrantsVideoEntries,
  loadOrSeedGrantsVideos,
  parseTimeLabelToSeconds,
  resolveCrossMaterialStructureBundle,
  type GrantsVideoImportInput,
} from '../engines/grantsVideoEngine';

interface Props {
  isOnline: boolean;
  specimens: LabSlideSpecimen[];
  courseConfigs: LabCourseConfig[];
  questions: Question[];
  examPapers: ExamPaper[];
  attempts: AttemptRecord[];
  labAttempts: LabPracticeAttempt[];
  srsStates: SrsState[];
  onJumpToReaderPage: (materialId: string, pageNum: number) => void;
  onJumpToSlide?: (specimenId: string) => void;
  onJumpTo3D?: (lab: 'mus' | 'int' | 'immuno') => void;
  onJumpToQbank?: () => void;
}

export const GrantsVideoCenter: React.FC<Props> = ({
  isOnline,
  specimens,
  courseConfigs,
  questions,
  examPapers,
  attempts,
  labAttempts,
  srsStates,
  onJumpToReaderPage,
  onJumpToSlide,
  onJumpTo3D,
  onJumpToQbank,
}) => {
  const [innerTab, setInnerTab] = useState<'videos' | 'structures' | 'cross_hub'>('videos');
  const [videos, setVideos] = useState<GrantsDissectionVideoRecord[]>([]);
  const [structureCards, setStructureCards] = useState<AnatomyStructureCard[]>([]);
  const [materialIndices, setMaterialIndices] = useState<MaterialKnowledgeIndexRecord[]>([]);

  // Video filtering & selection
  const [regionFilter, setRegionFilter] = useState<'ALL' | GrantsBodyRegion>('ALL');
  const [videoSearch, setVideoSearch] = useState('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [onlyNeedsReview, setOnlyNeedsReview] = useState(false);
  const [selectedVideoId, setSelectedVideoId] = useState<string>('');

  // Add verified official video form
  const [showAddVideo, setShowAddVideo] = useState(false);
  const [newVidTitle, setNewVidTitle] = useState('');
  const [newVidTitleZh, setNewVidTitleZh] = useState('');
  const [newVidRegion, setNewVidRegion] = useState<GrantsBodyRegion>('Thorax');
  const [newVidChapter, setNewVidChapter] = useState('');
  const [newVidDuration, setNewVidDuration] = useState('');
  const [newVidUrl, setNewVidUrl] = useState('');
  const [newVidStructures, setNewVidStructures] = useState('');

  // Timestamp form
  const [tsTimeLabel, setTsTimeLabel] = useState('01:00');
  const [tsLabelZh, setTsLabelZh] = useState('');
  const [tsNote, setTsNote] = useState('');

  // Active Recall & AI prompt preview
  const [recallPromptRevealed, setRecallPromptRevealed] = useState(false);
  const [aiQuestionInput, setAiQuestionInput] = useState('請比較此區域相鄰構造的表淺與深層關係，並提醒常見跑台易混淆點');
  const [aiPromptPreview, setAiPromptPreview] = useState<{
    prompt: string;
    honestyNotice: string;
  } | null>(null);

  // Structure Card form (12 M2-level fields)
  const [scNameZh, setScNameZh] = useState('');
  const [scNameEn, setScNameEn] = useState('');
  const [scRegion, setScRegion] = useState<GrantsBodyRegion>('Thorax');
  const [scLocation, setScLocation] = useState('');
  const [scAdjacent, setScAdjacent] = useState('');
  const [scSuperficialDeep, setScSuperficialDeep] = useState('');
  const [scBlood, setScBlood] = useState('');
  const [scNerve, setScNerve] = useState('');
  const [scFunction, setScFunction] = useState('');
  const [scConfused, setScConfused] = useState('');
  const [scClinical, setScClinical] = useState('');
  const [scSlideRef, setScSlideRef] = useState('');

  // Cross-Material A-J Hub search
  const [hubQuery, setHubQuery] = useState('Heart');

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const reloadAll = async () => {
    const [vids, cards, indices] = await Promise.all([
      loadOrSeedGrantsVideos(),
      db.anatomyStructures.toArray(),
      db.materialKnowledgeIndices.toArray(),
    ]);
    setVideos(vids);
    setStructureCards(cards);
    setMaterialIndices(indices);
    if (!selectedVideoId && vids.length > 0) {
      setSelectedVideoId(vids[0].videoId);
    }
  };

  useEffect(() => {
    void reloadAll();
  }, []);

  const filteredVideos = useMemo(() => {
    const q = videoSearch.trim().toLowerCase();
    return videos.filter((v) => {
      if (regionFilter !== 'ALL' && v.bodyRegion !== regionFilter) return false;
      if (onlyFavorites && !v.isFavorite) return false;
      if (onlyNeedsReview && !v.needsReview) return false;
      if (q) {
        const hay = `${v.officialTitle} ${v.titleZh} ${v.bodyRegion} ${v.relatedStructures.join(' ')} ${v.personalNotes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [videos, regionFilter, onlyFavorites, onlyNeedsReview, videoSearch]);

  const activeVideo = useMemo(
    () => filteredVideos.find((v) => v.videoId === selectedVideoId) ?? filteredVideos[0],
    [filteredVideos, selectedVideoId]
  );

  const verifiedContentCount = useMemo(
    () => videos.filter((v) => v.contentVerified).length,
    [videos]
  );

  const updateVideo = async (updated: GrantsDissectionVideoRecord) => {
    const next = { ...updated, updatedAt: new Date().toISOString() };
    await db.grantsVideos.put(next);
    setVideos((prev) => prev.map((v) => (v.videoId === next.videoId ? next : v)));
  };

  const handleAddOfficialVideo = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await importGrantsVideoEntries([
      {
        officialTitle: newVidTitle,
        titleZh: newVidTitleZh,
        bodyRegion: newVidRegion,
        chapterNumber: newVidChapter,
        duration: newVidDuration,
        officialUrl: newVidUrl,
        relatedStructures: newVidStructures
          .split(/[,，、;；]/)
          .map((s) => s.trim())
          .filter(Boolean),
        contentVerified: false,
      },
    ]);
    if (res.errors.length > 0 && res.added === 0 && res.updated === 0) {
      setErrorMsg(res.errors.join(' '));
      return;
    }
    await reloadAll();
    setShowAddVideo(false);
    setNewVidTitle('');
    setNewVidTitleZh('');
    setNewVidChapter('');
    setNewVidDuration('');
    setNewVidUrl('');
    setNewVidStructures('');
    setStatusMsg(`已儲存官方影片索引（新增 ${res.added} 筆、更新 ${res.updated} 筆）。`);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const list: GrantsVideoImportInput[] = Array.isArray(parsed)
        ? (parsed as GrantsVideoImportInput[])
        : Array.isArray((parsed as { videos?: unknown }).videos)
          ? ((parsed as { videos: GrantsVideoImportInput[] }).videos)
          : [];
      if (list.length === 0) throw new Error('JSON 內未找到有效的 videos 陣列。');
      const res = await importGrantsVideoEntries(list);
      await reloadAll();
      setStatusMsg(
        `已完成 Grant's 影片索引匯入：新增 ${res.added} 筆、去重更新 ${res.updated} 筆、略過無效 ${res.skippedInvalid} 筆（既有筆記與時間戳均已保留）。`
      );
      if (res.errors.length > 0) setErrorMsg(res.errors.slice(0, 3).join(' ｜ '));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '影片索引 JSON 匯入失敗');
    } finally {
      e.target.value = '';
    }
  };

  const handleAddTimestamp = async () => {
    if (!activeVideo || !tsLabelZh.trim()) return;
    const sec = parseTimeLabelToSeconds(tsTimeLabel);
    if (sec === null) {
      setErrorMsg('時間格式請輸入 mm:ss（例如 03:45）。');
      return;
    }
    const nextTs = {
      id: `ts_${Date.now()}`,
      timeSec: sec,
      timeLabel: formatSecondsToTimeLabel(sec),
      labelZh: tsLabelZh.trim(),
      note: tsNote.trim(),
      linkedStructureIds: [],
      verifiedByUser: true,
      createdAt: new Date().toISOString(),
    };
    await updateVideo({
      ...activeVideo,
      timestamps: [...activeVideo.timestamps, nextTs].sort((a, b) => a.timeSec - b.timeSec),
      lastManualTimeSec: sec,
    });
    setTsLabelZh('');
    setTsNote('');
    setErrorMsg(null);
    setStatusMsg(`已於 ${nextTs.timeLabel} 新增重點時間戳並自動存檔至本機 IndexedDB。`);
  };

  const handleSaveStructureCard = async () => {
    if (!scNameZh.trim() && !scNameEn.trim()) {
      setErrorMsg('請至少輸入構造中文或英文名稱。');
      return;
    }
    const now = new Date().toISOString();
    const card: AnatomyStructureCard = {
      id: `struct_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      nameZh: scNameZh.trim(),
      nameEn: scNameEn.trim(),
      aliases: [],
      bodyRegion: scRegion,
      anatomicalLocation: scLocation.trim(),
      adjacentStructures: scAdjacent.trim(),
      superficialDeepRelation: scSuperficialDeep.trim(),
      bloodSupply: scBlood.trim(),
      innervation: scNerve.trim(),
      physiologicalFunction: scFunction.trim(),
      confusedWith: scConfused
        .split(/[,，、;；]/)
        .map((s) => s.trim())
        .filter(Boolean),
      clinicalCorrelation: scClinical.trim(),
      videoReferences: activeVideo
        ? [
            {
              videoId: activeVideo.videoId,
              officialTitle: activeVideo.officialTitle,
              timeLabel: activeVideo.lastManualTimeSec
                ? formatSecondsToTimeLabel(activeVideo.lastManualTimeSec)
                : '待標記',
              note: '',
            },
          ]
        : [],
      slideAndNoteRefs: scSlideRef.trim()
        ? [{ sourceTitle: scSlideRef.trim(), sourceTier: 'teacher_slide' }]
        : [],
      relatedHistologyUnits: [],
      related3DModelIds: [],
      relatedKnowledgePointIds: [],
      verifiedByUser: true,
      createdAt: now,
      updatedAt: now,
    };
    await db.anatomyStructures.put(card);
    setStructureCards((prev) => [card, ...prev]);
    setScNameZh('');
    setScNameEn('');
    setScLocation('');
    setScAdjacent('');
    setScSuperficialDeep('');
    setScBlood('');
    setScNerve('');
    setScFunction('');
    setScConfused('');
    setScClinical('');
    setScSlideRef('');
    setStatusMsg(`已建立解剖構造知識卡「${card.nameZh || card.nameEn}」並存於本機 IndexedDB。`);
    setErrorMsg(null);
  };

  const crossBundle = useMemo(
    () =>
      resolveCrossMaterialStructureBundle(hubQuery, {
        materialIndices,
        grantsVideos: videos,
        specimens,
        courseConfigs,
        questions,
        examPapers,
        attempts,
        labAttempts,
        srsStates,
        structureCards,
      }),
    [
      hubQuery,
      materialIndices,
      videos,
      specimens,
      courseConfigs,
      questions,
      examPapers,
      attempts,
      labAttempts,
      srsStates,
      structureCards,
    ]
  );

  return (
    <section className="stack-md" id="grants-video-center">
      <ChapterShelf links={Object.fromEntries(videos.filter(v=>singleLink(v.officialUrl)).map(v=>[v.chapterNumber,v.officialUrl]))}
        bind={async (c,url,title)=>{
          const id='grants_chapter_'+c.id.replace('.','_')
          await db.transaction('rw',db.grantsVideos,async()=>{
            const rows=await db.grantsVideos.toArray()
            if(rows.some(v=>v.videoId===id||v.chapterNumber===c.id||v.officialUrl.toLowerCase().replace(/\/$/,'')===url.toLowerCase()))
              throw Error('章節或連結已有紀錄，請先檢查原有影片，不會覆寫。')
            const res=await importGrantsVideoEntries([{videoId:id,officialTitle:title,titleZh:c.zh,chapterNumber:c.id,bodyRegion:regions[c.area],duration:c.time,officialUrl:url,relatedStructures:[c.zh,c.en],contentVerified:false}])
            if(res.added!==1)throw Error('未新增影片，請檢查連結。')
          })
          await reloadAll()
        }}/>
      {/* Header & Official LWW Notice */}
      <div className="card stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h2 className="section-title" style={{ margin: 0 }}>
              <Film size={18} style={{ verticalAlign: 'middle' }} /> 大體解剖影片學習中心（Grant&apos;s Dissection Videos）與跨教材構造串聯
            </h2>
            <div className="small muted">
              官方收錄規模：{GRANTS_OFFICIAL_TOTAL_VIDEOS} 部影片 · {GRANTS_OFFICIAL_TOTAL_HOURS_NOTE}｜本機已建立索引 {videos.length} 筆（實際核對內容 {verifiedContentCount} 筆）
            </div>
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <a className="btn btn-sm btn-primary" href={GRANTS_OFFICIAL_PORTAL_URL} target="_blank" rel="noreferrer">
              <ExternalLink size={13} /> 開啟官方 LWW 影片平台
            </a>
            <a className="btn btn-sm" href={GRANTS_OFFICIAL_PRODUCT_URL} target="_blank" rel="noreferrer">
              <ExternalLink size={13} /> 官方產品介紹
            </a>
          </div>
        </div>

        {!isOnline ? (
          <div className="notice-banner notice-warn small">
            <WifiOff size={14} style={{ verticalAlign: 'middle' }} />{' '}
            <strong>目前為離線模式：</strong>LWW Grant&apos;s Dissection Videos 線上串流需網路與學校機構授權，目前無法開啟外部影片；但您已儲存的<strong>個人影片筆記、手動時間戳、解剖構造知識卡、已下載組織學切片與 Active Recall</strong>均可正常離線使用。
          </div>
        ) : (
          <div className="notice-banner small">
            <ShieldAlert size={14} style={{ verticalAlign: 'middle' }} />{' '}
            <strong>授權與隱私說明：</strong>沿用學校既有 Lippincott Clinical Context 機構授權，不繞過登入與 DRM、不批次下載影片、不保存密碼或 Cookie。跨網域平台不支援自動讀取播放進度時，請使用下方「手動進度與時間戳書籤」記錄。
          </div>
        )}

        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button
            id="btn-grants-tab-videos"
            className={`btn btn-sm ${innerTab === 'videos' ? 'btn-primary' : ''}`}
            onClick={() => setInnerTab('videos')}
          >
            <Film size={14} /> 1. Grant&apos;s 影片目錄與筆記 ({videos.length})
          </button>
          <button
            id="btn-grants-tab-structures"
            className={`btn btn-sm ${innerTab === 'structures' ? 'btn-primary' : ''}`}
            onClick={() => setInnerTab('structures')}
          >
            <BookOpen size={14} /> 2. 大二解剖構造知識卡 ({structureCards.length})
          </button>
          <button
            id="btn-grants-tab-hub"
            className={`btn btn-sm ${innerTab === 'cross_hub' ? 'btn-primary' : ''}`}
            onClick={() => setInnerTab('cross_hub')}
          >
            <Layers size={14} /> 3. A–J 跨教材構造串聯搜尋
          </button>
        </div>

        {statusMsg && <div className="notice-banner notice-ok small">{statusMsg}</div>}
        {errorMsg && <div className="notice-banner notice-danger small">{errorMsg}</div>}
      </div>

      {/* TAB 1: Grant's Dissection Videos */}
      {innerTab === 'videos' && (
        <div className="stack-md">
          <div className="card stack-sm">
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                className="input"
                style={{ maxWidth: 260 }}
                placeholder="搜尋身體區域、器官或中英文構造..."
                value={videoSearch}
                onChange={(e) => setVideoSearch(e.target.value)}
              />
              <select
                className="select"
                style={{ width: 200 }}
                value={regionFilter}
                onChange={(e) => setRegionFilter(e.target.value as 'ALL' | GrantsBodyRegion)}
              >
                <option value="ALL">全部區域 ({videos.length})</option>
                {GRANTS_BODY_REGIONS.map((r) => (
                  <option key={r.region} value={r.region}>
                    {r.labelZh}
                  </option>
                ))}
              </select>
              <label className="row small" style={{ gap: 4 }}>
                <input type="checkbox" checked={onlyFavorites} onChange={(e) => setOnlyFavorites(e.target.checked)} />
                僅看收藏
              </label>
              <label className="row small" style={{ gap: 4 }}>
                <input type="checkbox" checked={onlyNeedsReview} onChange={(e) => setOnlyNeedsReview(e.target.checked)} />
                待複習片段
              </label>
              <button className="btn btn-sm btn-primary" onClick={() => setShowAddVideo((v) => !v)}>
                <Plus size={13} /> 新增官方影片連結
              </button>
              <button className="btn btn-sm" onClick={() => jsonInputRef.current?.click()}>
                <FileUp size={13} /> 匯入影片索引 (JSON)
              </button>
              <input
                ref={jsonInputRef}
                type="file"
                accept=".json,application/json"
                style={{ display: 'none' }}
                onChange={(e) => void handleImportJson(e)}
              />
            </div>

            {showAddVideo && (
              <div className="card-subtle stack-sm small">
                <strong>新增已核實之 Grant&apos;s 官方影片連結（請由已登入之 LWW 頁面複製真實永久連結，禁止杜撰網址）</strong>
                <div className="grid-2">
                  <input className="input" placeholder="官方英文標題 (officialTitle)" value={newVidTitle} onChange={(e) => setNewVidTitle(e.target.value)} />
                  <input className="input" placeholder="中文標題 (選填)" value={newVidTitleZh} onChange={(e) => setNewVidTitleZh(e.target.value)} />
                  <select className="select" value={newVidRegion} onChange={(e) => setNewVidRegion(e.target.value as GrantsBodyRegion)}>
                    {GRANTS_BODY_REGIONS.map((r) => (
                      <option key={r.region} value={r.region}>{r.labelZh}</option>
                    ))}
                  </select>
                  <input className="input" placeholder="章節 (例：Chapter 3)" value={newVidChapter} onChange={(e) => setNewVidChapter(e.target.value)} />
                  <input className="input" placeholder="官方影片長度 (例：12:34，未知可留空)" value={newVidDuration} onChange={(e) => setNewVidDuration(e.target.value)} />
                  <input className="input" placeholder="官方 HTTPS 連結 (https://clinicalcontext.lww.com/...)" value={newVidUrl} onChange={(e) => setNewVidUrl(e.target.value)} />
                </div>
                <input className="input" placeholder="關聯解剖構造（逗號分隔，例：Heart, Coronary arteries, Pericardium）" value={newVidStructures} onChange={(e) => setNewVidStructures(e.target.value)} />
                <div className="row" style={{ gap: 6 }}>
                  <button className="btn btn-sm btn-primary" onClick={() => void handleAddOfficialVideo()}>儲存至本機索引</button>
                  <button className="btn btn-sm" onClick={() => setShowAddVideo(false)}>取消</button>
                </div>
              </div>
            )}
          </div>

          <div className="grid-2">
            {/* Left: Video Catalog List */}
            <div className="card stack-xs">
              <strong className="small">影片清單（{filteredVideos.length} 筆）</strong>
              {filteredVideos.map((v) => (
                <div
                  key={v.videoId}
                  className="card-subtle stack-xs small"
                  onClick={() => {
                    setSelectedVideoId(v.videoId);
                    setRecallPromptRevealed(false);
                    setAiPromptPreview(null);
                  }}
                  style={{
                    cursor: 'pointer',
                    border: activeVideo?.videoId === v.videoId ? '2px solid var(--accent, #2563eb)' : '1px solid var(--border)',
                  }}
                >
                  <div className="row-between" style={{ gap: 6 }}>
                    <strong>{v.officialTitle}</strong>
                    <span className={`badge ${v.contentVerified ? 'badge-ok' : 'badge-warn'}`}>
                      {v.contentVerified ? '已核對內容' : '需機構授權／待核對'}
                    </span>
                  </div>
                  {v.titleZh && <div className="muted">{v.titleZh}</div>}
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <span className="badge">{v.bodyRegion}</span>
                    {v.duration && <span className="badge"><Clock size={11} /> {v.duration}</span>}
                    <span className="badge">進度 {v.watchProgressPercent}%</span>
                    <span className="badge">書籤 {v.timestamps.length}</span>
                    {v.isFavorite && <span className="badge badge-ok">★ 收藏</span>}
                    {v.needsReview && <span className="badge badge-warn">待複習</span>}
                  </div>
                </div>
              ))}
            </div>

            {/* Right: Active Video Detail, Manual Progress, Timestamps, Notes & Active Recall */}
            {activeVideo && (
              <div className="card stack-md small">
                <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <div>
                    <strong>{activeVideo.officialTitle}</strong>
                    <div className="muted">{activeVideo.titleZh || '（尚無中文標題）'}</div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <button
                      className={`btn btn-sm ${activeVideo.isFavorite ? 'btn-primary' : ''}`}
                      onClick={() => void updateVideo({ ...activeVideo, isFavorite: !activeVideo.isFavorite })}
                    >
                      <Star size={12} /> {activeVideo.isFavorite ? '已收藏' : '收藏'}
                    </button>
                    <button
                      className={`btn btn-sm ${activeVideo.needsReview ? 'btn-primary' : ''}`}
                      onClick={() => void updateVideo({ ...activeVideo, needsReview: !activeVideo.needsReview })}
                    >
                      待複習
                    </button>
                    <a
                      className="btn btn-sm btn-primary"
                      href={activeVideo.officialUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <ExternalLink size={12} /> 開啟官方影片
                    </a>
                  </div>
                </div>

                {/* Manual Watch Progress & Verification */}
                <div className="card-subtle stack-xs">
                  <div className="row-between">
                    <strong>手動觀看進度：{activeVideo.watchProgressPercent}%</strong>
                    <label className="row" style={{ gap: 4 }}>
                      <input
                        type="checkbox"
                        checked={activeVideo.contentVerified}
                        onChange={(e) =>
                          void updateVideo({
                            ...activeVideo,
                            contentVerified: e.target.checked,
                            accessStatus: e.target.checked ? 'verified_accessible' : 'institutional_auth_required',
                            lastVerifiedAt: e.target.checked ? new Date().toISOString() : undefined,
                          })
                        }
                      />
                      我已完成觀看並核對此影片內容
                    </label>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={activeVideo.watchProgressPercent}
                    onChange={(e) =>
                      void updateVideo({ ...activeVideo, watchProgressPercent: Number(e.target.value) })
                    }
                  />
                  <span className="muted">
                    （LWW 跨網域頁面無法自動回傳播放秒數，請於觀看後手動滑動進度或新增下方時間戳）
                  </span>
                </div>

                {/* Personal Notes */}
                <label className="stack-xs">
                  <strong>個人解剖筆記（自動存於 IndexedDB，離線可用）</strong>
                  <textarea
                    className="textarea"
                    rows={3}
                    value={activeVideo.personalNotes}
                    onChange={(e) => void updateVideo({ ...activeVideo, personalNotes: e.target.value })}
                    placeholder="記錄解剖層次、神經血管走向、老師提醒重點..."
                  />
                </label>

                {/* Manual Timestamps & Bookmarks */}
                <div className="card-subtle stack-xs">
                  <strong><Bookmark size={13} style={{ verticalAlign: 'middle' }} /> 手動時間戳與重點書籤（{activeVideo.timestamps.length}）</strong>
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <input className="input" style={{ width: 80 }} value={tsTimeLabel} onChange={(e) => setTsTimeLabel(e.target.value)} placeholder="mm:ss" />
                    <input className="input" style={{ flex: 1, minWidth: 140 }} value={tsLabelZh} onChange={(e) => setTsLabelZh(e.target.value)} placeholder="構造或步驟名稱" />
                    <input className="input" style={{ flex: 1, minWidth: 140 }} value={tsNote} onChange={(e) => setTsNote(e.target.value)} placeholder="辨認重點筆記" />
                    <button className="btn btn-sm btn-primary" onClick={() => void handleAddTimestamp()}>
                      <Plus size={12} /> 新增書籤
                    </button>
                  </div>
                  {activeVideo.timestamps.map((ts) => (
                    <div key={ts.id} className="row-between" style={{ borderTop: '1px solid var(--border)', paddingTop: 4 }}>
                      <div>
                        <code>{ts.timeLabel}</code> <strong>{ts.labelZh}</strong>
                        {ts.note && <span className="muted"> — {ts.note}</span>}
                      </div>
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          void updateVideo({
                            ...activeVideo,
                            timestamps: activeVideo.timestamps.filter((t) => t.id !== ts.id),
                          })
                        }
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Post-Video Active Recall */}
                <div className="card-subtle stack-xs">
                  <strong>影片觀看後 Active Recall 自測（僅依本人已記錄之時間戳與筆記出題）</strong>
                  {activeVideo.timestamps.length === 0 && !activeVideo.personalNotes.trim() ? (
                    <span className="muted">請先於上方記錄至少 1 筆時間戳或個人筆記，即可啟動閉卷回想練習（絕不憑空杜撰影片內容）。</span>
                  ) : (
                    <>
                      <div>
                        請不看筆記，試著說出本影片（<code>{activeVideo.bodyRegion}</code>）中您記錄的{' '}
                        <strong>{activeVideo.timestamps.length} 個關鍵構造</strong> 的表淺至深層關係與血管神經支配：
                      </div>
                      <button className="btn btn-sm" onClick={() => setRecallPromptRevealed((v) => !v)}>
                        {recallPromptRevealed ? '隱藏我的核對答案' : '揭露我的筆記與時間戳核對'}
                      </button>
                      {recallPromptRevealed && (
                        <div className="notice-banner notice-ok">
                          {activeVideo.timestamps.map((t) => (
                            <div key={t.id}>• [{t.timeLabel}] {t.labelZh}：{t.note || '（無補充）'}</div>
                          ))}
                          {activeVideo.personalNotes && <div style={{ marginTop: 4 }}>{activeVideo.personalNotes}</div>}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* AI Tutor Integration (Task 6) */}
                <div className="card-subtle stack-xs">
                  <strong><Sparkles size={13} style={{ verticalAlign: 'middle' }} /> AI 家教整合（本機 Ollama 優先 · 嚴格區分來源層級）</strong>
                  <div className="row" style={{ gap: 6 }}>
                    <input
                      className="input"
                      style={{ flex: 1 }}
                      value={aiQuestionInput}
                      onChange={(e) => setAiQuestionInput(e.target.value)}
                    />
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        const built = buildGrantsVideoAiTutorPrompt(activeVideo, aiQuestionInput);
                        setAiPromptPreview({ prompt: built.prompt, honestyNotice: built.honestyNotice });
                      }}
                    >
                      產生分段來源提問
                    </button>
                  </div>
                  {aiPromptPreview && (
                    <div className="stack-xs">
                      <div className="notice-banner notice-warn">{aiPromptPreview.honestyNotice}</div>
                      <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, margin: 0, padding: 8, background: 'var(--bg-subtle, #f8fafc)', borderRadius: 6 }}>
                        {aiPromptPreview.prompt}
                      </pre>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: M2-Level Anatomy Structure Cards (12 fields) */}
      {innerTab === 'structures' && (
        <div className="stack-md">
          <div className="card stack-sm small">
            <strong>建立大二程度解剖構造知識卡（完整 12 欄位 · 離線可用）</strong>
            <div className="grid-2">
              <input className="input" placeholder="中文名稱（例：左前降支冠狀動脈）" value={scNameZh} onChange={(e) => setScNameZh(e.target.value)} />
              <input className="input" placeholder="英文名稱（e.g., Left anterior descending artery）" value={scNameEn} onChange={(e) => setScNameEn(e.target.value)} />
              <select className="select" value={scRegion} onChange={(e) => setScRegion(e.target.value as GrantsBodyRegion)}>
                {GRANTS_BODY_REGIONS.map((r) => (
                  <option key={r.region} value={r.region}>{r.labelZh}</option>
                ))}
              </select>
              <input className="input" placeholder="解剖位置（anatomicalLocation）" value={scLocation} onChange={(e) => setScLocation(e.target.value)} />
              <input className="input" placeholder="相鄰構造（adjacentStructures）" value={scAdjacent} onChange={(e) => setScAdjacent(e.target.value)} />
              <input className="input" placeholder="表淺與深層關係（superficialDeepRelation）" value={scSuperficialDeep} onChange={(e) => setScSuperficialDeep(e.target.value)} />
              <input className="input" placeholder="血液供應（bloodSupply）" value={scBlood} onChange={(e) => setScBlood(e.target.value)} />
              <input className="input" placeholder="神經支配（innervation）" value={scNerve} onChange={(e) => setScNerve(e.target.value)} />
              <input className="input" placeholder="生理功能（physiologicalFunction）" value={scFunction} onChange={(e) => setScFunction(e.target.value)} />
              <input className="input" placeholder="容易混淆的構造（逗號分隔）" value={scConfused} onChange={(e) => setScConfused(e.target.value)} />
              <input className="input" placeholder="臨床關聯（clinicalCorrelation）" value={scClinical} onChange={(e) => setScClinical(e.target.value)} />
              <input className="input" placeholder="對應教師簡報／共筆頁碼（例：M123 胸腔簡報 p.18）" value={scSlideRef} onChange={(e) => setScSlideRef(e.target.value)} />
            </div>
            <div>
              <button className="btn btn-sm btn-primary" onClick={() => void handleSaveStructureCard()}>
                <CheckCircle2 size={13} /> 儲存已核對解剖構造卡
              </button>
            </div>
          </div>

          <div className="stack-xs">
            {structureCards.length === 0 ? (
              <div className="card small muted">尚未建立個人解剖構造知識卡。</div>
            ) : (
              structureCards.map((c) => (
                <div key={c.id} className="card stack-xs small">
                  <div className="row-between">
                    <strong>{c.nameZh} {c.nameEn ? `/ ${c.nameEn}` : ''}</strong>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="badge">{c.bodyRegion}</span>
                      <button
                        className="btn btn-sm"
                        onClick={async () => {
                          await db.anatomyStructures.delete(c.id);
                          setStructureCards((prev) => prev.filter((x) => x.id !== c.id));
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                  <div className="grid-2">
                    <div><strong>位置：</strong>{c.anatomicalLocation || '待補'}</div>
                    <div><strong>相鄰構造：</strong>{c.adjacentStructures || '待補'}</div>
                    <div><strong>表淺／深層：</strong>{c.superficialDeepRelation || '待補'}</div>
                    <div><strong>血供：</strong>{c.bloodSupply || '待補'}</div>
                    <div><strong>神經支配：</strong>{c.innervation || '待補'}</div>
                    <div><strong>功能：</strong>{c.physiologicalFunction || '待補'}</div>
                    <div><strong>易混淆：</strong>{c.confusedWith.join('、') || '待補'}</div>
                    <div><strong>臨床關聯：</strong>{c.clinicalCorrelation || '待補'}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Unified A-J Cross-Material Structure Hub */}
      {innerTab === 'cross_hub' && (
        <div className="card stack-md small">
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <Search size={16} />
            <input
              id="input-cross-hub-search"
              className="input"
              style={{ maxWidth: 280 }}
              value={hubQuery}
              onChange={(e) => setHubQuery(e.target.value)}
              placeholder="輸入中英文構造（例：Heart、Stomach、Brachial）..."
            />
            {['Heart', 'Stomach', 'Brachial plexus', '膠原纖維'].map((preset) => (
              <button key={preset} className="btn btn-sm" onClick={() => setHubQuery(preset)}>
                {preset}
              </button>
            ))}
          </div>

          <div className="grid-2">
            {/* A. 教師簡報 */}
            <div className="card-subtle stack-xs">
              <strong>A. 教師上課簡報（{crossBundle.lectureSlides.length}）</strong>
              {crossBundle.lectureSlides.length === 0 ? (
                <span className="muted">尚未取得符合「{crossBundle.query}」之真實教師簡報索引</span>
              ) : (
                crossBundle.lectureSlides.slice(0, 4).map((s) => (
                  <button
                    key={s.fileId}
                    className="btn btn-sm"
                    onClick={() => onJumpToReaderPage(s.materialId, s.matchedPage ?? 1)}
                  >
                    {s.name}{s.matchedPage ? ` (p.${s.matchedPage})` : ''} →
                  </button>
                ))
              )}
            </div>

            {/* B. 歷屆共筆 */}
            <div className="card-subtle stack-xs">
              <strong>B. 歷屆共筆（{crossBundle.coNotes.length}）</strong>
              {crossBundle.coNotes.length === 0 ? (
                <span className="muted">尚未取得符合「{crossBundle.query}」之真實共筆索引</span>
              ) : (
                crossBundle.coNotes.slice(0, 4).map((s) => (
                  <button
                    key={s.fileId}
                    className="btn btn-sm"
                    onClick={() => onJumpToReaderPage(s.materialId, s.matchedPage ?? 1)}
                  >
                    {s.name}{s.matchedPage ? ` (p.${s.matchedPage})` : ''} →
                  </button>
                ))
              )}
            </div>

            {/* C. Grant's Dissection Videos */}
            <div className="card-subtle stack-xs">
              <strong>C. Grant&apos;s Dissection Videos（{crossBundle.grantsVideos.length}）</strong>
              {crossBundle.grantsVideos.length === 0 ? (
                <span className="muted">尚未取得對應影片索引（可切換至分頁 1 匯入官方連結）</span>
              ) : (
                crossBundle.grantsVideos.slice(0, 4).map((v) => (
                  <button
                    key={v.videoId}
                    className="btn btn-sm"
                    onClick={() => {
                      setSelectedVideoId(v.videoId);
                      setInnerTab('videos');
                    }}
                  >
                    {v.officialTitle} ({v.bodyRegion}) →
                  </button>
                ))
              )}
            </div>

            {/* D. 3D 解剖模型 */}
            <div className="card-subtle stack-xs">
              <strong>D. 3D 解剖模型（{crossBundle.models3D.length}）</strong>
              {crossBundle.models3D.length === 0 ? (
                <span className="muted">此構造目前尚無對應 3D 模型</span>
              ) : (
                crossBundle.models3D.map((m) => (
                  <button
                    key={m.id}
                    className="btn btn-sm"
                    onClick={() => onJumpTo3D?.(m.labTab)}
                  >
                    {m.labelZh} →
                  </button>
                ))
              )}
            </div>

            {/* E. 真實組織學切片 */}
            <div className="card-subtle stack-xs">
              <strong>E. 真實組織學切片（{crossBundle.histologySlides.length}）</strong>
              {crossBundle.histologySlides.length === 0 ? (
                <span className="muted">尚未取得符合「{crossBundle.query}」之真實切片</span>
              ) : (
                crossBundle.histologySlides.slice(0, 4).map((s) => (
                  <button
                    key={s.id}
                    className="btn btn-sm"
                    onClick={() => onJumpToSlide?.(s.id)}
                  >
                    {s.nameZh || s.sourceMaterialTitle} ({s.unitName}) →
                  </button>
                ))
              )}
            </div>

            {/* F. 校內數位玻片 */}
            <div className="card-subtle stack-xs">
              <strong>F. 校內數位玻片入口（{crossBundle.digitalSlidePortals.length}）</strong>
              {crossBundle.digitalSlidePortals.length === 0 ? (
                <span className="muted">尚未設定校內數位玻片網址（可於組織學匯入頁貼上或匯入本機索引）</span>
              ) : (
                crossBundle.digitalSlidePortals.slice(0, 4).map((p, idx) => (
                  <a key={idx} className="btn btn-sm" href={p.url} target="_blank" rel="noreferrer">
                    <ExternalLink size={12} /> {p.label}（{p.requiresCampusNetwork ? '需校內網路' : '公開'}）
                  </a>
                ))
              )}
            </div>

            {/* G. 歷屆校內考古 */}
            <div className="card-subtle stack-xs">
              <strong>G. 歷屆校內考古（{crossBundle.schoolPastQuestions.length}）</strong>
              {crossBundle.schoolPastQuestions.length === 0 ? (
                <span className="muted">尚未取得符合此構造之校內考古題</span>
              ) : (
                <>
                  <div>符合 {crossBundle.schoolPastQuestions.length} 題</div>
                  <button className="btn btn-sm" onClick={() => onJumpToQbank?.()}>
                    前往題庫練習 →
                  </button>
                </>
              )}
            </div>

            {/* H. 民國 100 年至今國考原題 */}
            <div className="card-subtle stack-xs">
              <strong>H. 民國 100 年至今相關國考原題（{crossBundle.moexOfficialQuestions.length}）</strong>
              {crossBundle.moexOfficialQuestions.length === 0 ? (
                <span className="muted">尚無已匯入且核對之相關官方國考原題</span>
              ) : (
                <>
                  <div>已驗證 {crossBundle.moexOfficialQuestions.length} 題</div>
                  <button className="btn btn-sm" onClick={() => onJumpToQbank?.()}>
                    前往國考題練習 →
                  </button>
                </>
              )}
            </div>

            {/* I. 個人錯題與間隔複習 */}
            <div className="card-subtle stack-xs">
              <strong>I. 個人錯題與間隔複習紀錄</strong>
              <div>相關錯題：{crossBundle.wrongAttemptsCount} 筆 ｜ 今日到期 SRS：{crossBundle.dueSrsCount} 項</div>
            </div>

            {/* J. AI 家教 */}
            <div className="card-subtle stack-xs">
              <strong>J. AI 家教（本機 Ollama 優先）</strong>
              <div className="muted">
                可於閱讀器或上方影片分頁以本機 qwen3:4b 提問；僅有目錄時絕不宣稱 AI 已觀看影片，受限教材零雲端外送。
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
