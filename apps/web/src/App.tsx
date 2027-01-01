import {PageContainer,SectionHeader} from './components/Design'
import {QuickLinks} from './components/QuickLinks'
import {AutoShelf} from './components/Library'
import {watchWindowsCatalog} from './engines/windowsCatalog';
import './layout145.css'
import { useCallback, useEffect, useState, useRef, useLayoutEffect } from 'react';
import {
  Home,
  BookOpen,
  ClipboardCheck,
  Box,
  Settings,
  Sun,
  Moon,
  Wifi,
  WifiOff,
  Type,
  Library,
  Video,
  Microscope,
} from 'lucide-react';
import {
  db,
  exportDatabaseToJson,
  restoreDatabaseFromJson,
  type FullBackupPayload,
} from './db/medatlasDb';
import {
  DEFAULT_SETTINGS,
  TEST_BOOKMARKS,
  TEST_EXAM_PAPERS,
  TEST_KNOWLEDGE_POINTS,
  TEST_MATERIALS,
  TEST_MATERIAL_VERSIONS,
  TEST_QUESTIONS,
  TEST_SRS_STATES,
  TEST_VIDEOS,
} from './data/testFixtures';
import type {
  AnkiCardRecord,
  AppSettings,
  AttemptRecord,
  ExamPaper,
  InkLayer,
  KnowledgePoint,
  Material,
  MaterialVersion,
  PendingTutorQuestion,
  Question,
  RealExamRecord,
  SrsState,
  SyncConflict,
  VideoAsset,
  VideoBookmark,
} from './types/models';
import { parseAuthorizedVttOrSrt } from './engines/videoBookmarkEngine';
import { generateEventId } from './engines/syncEngine';
import {ExamDeadline} from './components/ExamDeadline'
import {DashboardLaunch} from './components/CoachHub'
import { HomeDashboard } from './components/HomeDashboard';
import { CourseKnowledgeBase } from './components/CourseKnowledgeBase';
import { MedicalLabCenter } from './components/MedicalLabCenter';
import { ReaderWorkspace } from './components/ReaderWorkspace';
import { QuestionBankCenter } from './components/QuestionBankCenter';
import { InteractiveLabs } from './components/InteractiveLabs';
import { SyncSettingsCenter } from './components/SyncSettingsCenter';

import {MediaCenter} from './components/MediaCenter'
import {StudioGate} from './components/OcclusionStudio'
import {Today,TodayEntry} from './components/Today'
import {CoachExam} from './components/CoachExam'
import {write as keepSheet} from './engines/coach'
import {SmartExam} from './components/SmartExam'
import {BlindDesk} from './components/BlindDesk'
import {launchPage,takeJump} from './engines/returnPage'
import {Studio} from './components/Studio'
import {LabVault} from './components/LabVault'
import {FinishPins} from './components/FinishPins'
import {LecturePacket} from './components/LecturePacket'
import {FieldDesk} from './components/FieldDesk'
import {GalleryAudit} from './components/GalleryAudit'

import {PathLab} from './components/PathLab'
import {PulEntry,PulCourse} from './components/PulCourse'
import type {Session} from './engines/pulStudy'
import {HostDefense,UnitEntry} from './components/HostDefense'
import {UnitExam,useExamGuard} from './components/UnitExam'
import {UnitReader} from './components/UnitReader'
import {deck} from './engines/unitEvidence'
import './medatlas2.css'
import { KnowledgeAtlas2 } from './components/KnowledgeAtlas2';
import { MedicalArcade } from './components/MedicalArcade';
import { StudyBuddyBanner } from './components/MedAtlasMascot';
type NavTab = 'path' | 'pul' | 'unit' | 'media' | 'home' | 'atlas' | 'courses' | 'lab_center' | 'reader' | 'qbank' | 'labs' | 'arcade' | 'sync';
type LabCenterSubTab = 'import_drive' | 'gallery' | 'ospe' | 'compare' | 'offline_pack';

export default function App() {
  useEffect(watchWindowsCatalog, []);
  const [tab, setTab] = useState<NavTab>(['BMUS','BNEU','ANAT_LAB'].includes(new URLSearchParams(location.search).get('unit')||'')?'labs':new URLSearchParams(location.search).get('unit')==='BINF'?'unit':new URLSearchParams(location.search).get('unit')==='BPUL'?'pul':new URLSearchParams(location.search).get('unit')==='PATH'?'path':['HISTO-BONE','HISTO-ALL'].includes(new URLSearchParams(location.search).get('unit')||'')?'lab_center':'home')
  const [pulMode,beginPul]=useState<'first'|'due'|'wrong'|'recent'>('recent')
  const resumePul=useRef<Session|undefined>(undefined)
  const enterPul=(mode:typeof pulMode)=>{resumePul.current=undefined;beginPul(mode);setTab('pul');fromUnit(false);focus('')}
  const lock=useExamGuard()
  const [concept,chooseConcept]=useState('MHC'),[focusQuestion,focus]=useState('')
  const [unitOrigin,fromUnit]=useState(new URLSearchParams(location.search).get('unit')==='BINF')
  const [jump,setJump]=useState({id:'',at:0})
  const openMedia=(id:string,at:number)=>{if(tab==='qbank')rememberBank(window.scrollY);setJump({id,at});setTab('media')}
  const [back,rememberBank]=useState<number>()
  const restoring=useRef<number|undefined>(undefined)
  useLayoutEffect(()=>{
    if(tab!=='reader'&&tab!=='labs'&&tab!=='media')rememberBank(undefined)
    const y=tab==='qbank'?restoring.current:undefined
    restoring.current=undefined
    window.scrollTo({top:y??0,behavior:'instant'})
    if(y!==undefined)requestAnimationFrame(()=>window.scrollTo({top:y,behavior:'instant'}))
  },[tab])
  const [labInitialTab, setLabInitialTab] = useState<'mus' | 'int' | 'immuno' | 'clinical'>(tab==='labs'?'clinical':'mus');
  const [labReturnTab, setLabReturnTab] = useState<'home' | 'courses' | 'lab_center' | 'reader' | 'qbank' | null>(null);
  const [agendaCourse,setAgendaCourse]=useState<import('./types/labModels').LabCourseId|undefined>(tab==='lab_center'?'histology':undefined)
  const [agendaSearch,setAgendaSearch]=useState('')
  const [labCenterSubTab, setLabCenterSubTab] = useState<LabCenterSubTab>(tab==='lab_center'?'ospe':'import_drive');
  const [specificSpecimen,toSpecimen]=useState<string>()
  const [route,toBank]=useState<{page:number;status?:string;material?:string;at?:number;video?:string;slide?:string;digest?:string;cardQuestion?:string}>()
  const [qbankInitialMode, setQbankInitialMode] = useState<
    'study' | 'mock_exam' | 'wrong_review' | 'uncertain_review' | 'analytics'
  >('study');
  const [qbankInitialSubject, setQbankInitialSubject] = useState<'ALL' | import('./types/models').SubjectCode>('ALL');
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // Persistent IndexedDB state
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [knowledgePoints, setKnowledgePoints] = useState<KnowledgePoint[]>([]);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [versions, setVersions] = useState<MaterialVersion[]>([]);
  const [inkLayers, setInkLayers] = useState<InkLayer[]>([]);
  const [videos, setVideos] = useState<VideoAsset[]>([]);
  const [bookmarks, setBookmarks] = useState<VideoBookmark[]>([]);
  const [examPapers, setExamPapers] = useState<ExamPaper[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [attempts, setAttempts] = useState<AttemptRecord[]>([]);
  const [srsStates, setSrsStates] = useState<SrsState[]>([]);
  const [realExamRecords, setRealExamRecords] = useState<RealExamRecord[]>([]);
  const [syncConflicts, setSyncConflicts] = useState<SyncConflict[]>([]);
  const [pendingQuestions, setPendingQuestions] = useState<PendingTutorQuestion[]>([]);
  const [ankiCards, setAnkiCards] = useState<AnkiCardRecord[]>([]);

  // Active reader navigation state
  const [activeMaterialId, setActiveMaterialId] = useState('mat_mus_hand_note08');
  const [activePageNum, setActivePageNum] = useState(1);
  const [activeStep, setActiveStep] = useState<1 | 2 | 3 | 4 | 5>(2);
  const [jumpToBookmark, setJumpToBookmark] = useState<VideoBookmark | null>(null);

  const loadAllFromDb = useCallback(async () => {
    const existingKps = await db.knowledgePoints.count();
    if (existingKps === 0) {
      await db.transaction(
        'rw',
        [
          db.knowledgePoints,
          db.materials,
          db.materialVersions,
          db.examPapers,
          db.questions,
          db.videoAssets,
          db.videoBookmarks,
          db.srsStates,
          db.settings,
        ],
        async () => {
          await db.knowledgePoints.bulkPut(TEST_KNOWLEDGE_POINTS);
          await db.materials.bulkPut(TEST_MATERIALS);
          await db.materialVersions.bulkPut(TEST_MATERIAL_VERSIONS);
          await db.examPapers.bulkPut(TEST_EXAM_PAPERS);
          await db.questions.bulkPut(TEST_QUESTIONS);
          await db.videoAssets.bulkPut(TEST_VIDEOS);
          await db.videoBookmarks.bulkPut(TEST_BOOKMARKS);
          await db.srsStates.bulkPut(TEST_SRS_STATES);
          await db.settings.put(DEFAULT_SETTINGS);
        }
      );
    }

    const [
      kps,
      mats,
      vers,
      inks,
      vids,
      bmks,
      papers,
      qs,
      atts,
      srss,
      reals,
      confs,
      pendings,
      ankis,
      savedSettings,
    ] = await Promise.all([
      db.knowledgePoints.toArray(),
      db.materials.toArray(),
      db.materialVersions.toArray(),
      db.inkLayers.toArray(),
      db.videoAssets.toArray(),
      db.videoBookmarks.toArray(),
      db.examPapers.toArray(),
      db.questions.toArray(),
      db.attempts.toArray(),
      db.srsStates.toArray(),
      db.realExamRecords.toArray(),
      db.syncConflicts.toArray(),
      db.pendingTutorQuestions.toArray(),
      db.ankiCards.toArray(),
      db.settings.get('singleton'),
    ]);

    setKnowledgePoints(kps);
    setMaterials(mats);
    setVersions(vers);
    setInkLayers(inks);
    setVideos(vids);
    setBookmarks(bmks);
    setExamPapers(papers);
    setQuestions(qs);
    setAttempts(atts);
    setSrsStates(srss);
    setRealExamRecords(reals);
    setSyncConflicts(confs);
    setPendingQuestions(pendings);
    setAnkiCards(ankis);
    if (savedSettings) {
      setSettings(savedSettings);
      if (savedSettings.lastSession) {
        setActiveMaterialId(savedSettings.lastSession.materialId);
        setActivePageNum(savedSettings.lastSession.pageNum);
        setActiveStep(savedSettings.lastSession.step);
      }
    }
    setReady(true);
  }, []);

  useEffect(() => {
    loadAllFromDb();
    // Request persistent storage on iPadOS/Chrome to protect offline cache
    navigator.storage?.persist?.().catch(() => {});
  }, [loadAllFromDb]);

  useEffect(() => {
    const onUp = () => setIsOnline(true);
    const onDown = () => setIsOnline(false);
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    return () => {
      window.removeEventListener('online', onUp);
      window.removeEventListener('offline', onDown);
    };
  }, []);

  // Apply theme & dynamic font scale
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
    document.documentElement.setAttribute('data-font-scale', settings.fontScale);
  }, [settings.theme, settings.fontScale]);

  const handleUpdateSettings = async (patch: Partial<AppSettings>) => {
    const next: AppSettings = { ...settings, ...patch };
    setSettings(next);
    await db.settings.put(next);
  };

  const handleSaveInkLayer = async (layer: InkLayer) => {
    await db.inkLayers.put(layer);
    await db.syncEvents.put({
      eventId: generateEventId('evt_ink'),
      deviceId: settings.deviceId,
      entityType: 'ink_layer',
      entityId: layer.id,
      op: 'upsert',
      payload: layer,
      createdAt: new Date().toISOString(),
    });
    setInkLayers(await db.inkLayers.toArray());
  };

  const handleMigrateVersionInk = async (migratedLayers: InkLayer[], _targetVersionId: string) => {
    const now = new Date().toISOString();
    await db.inkLayers.bulkPut(migratedLayers);
    await db.syncEvents.bulkPut(
      migratedLayers.map((layer) => ({
        eventId: generateEventId('evt_mig_ink'),
        deviceId: settings.deviceId,
        entityType: 'ink_layer' as const,
        entityId: layer.id,
        op: 'upsert' as const,
        payload: layer,
        createdAt: now,
      }))
    );
    setInkLayers(await db.inkLayers.toArray());
  };

  const handleSaveBookmark = async (bmk: VideoBookmark) => {
    await db.videoBookmarks.put(bmk);
    await db.syncEvents.put({
      eventId: bmk.eventId,
      deviceId: settings.deviceId,
      entityType: 'bookmark',
      entityId: bmk.id,
      op: 'upsert',
      payload: bmk,
      createdAt: bmk.createdAt,
    });
    setBookmarks(await db.videoBookmarks.toArray());
  };

  const handleImportSubtitles = async (videoId: string, rawText: string) => {
    const vid = await db.videoAssets.get(videoId);
    if (!vid) return;
    const now = new Date().toISOString();
    if(vid.lecture){
        const m=await import('./engines/media15')
        const segments=m.parseText(rawText)
        const version=await m.digest(rawText)
        await m.saveLecture({...vid,lecture:{...vid.lecture,version},segments},settings.deviceId)
        setVideos(await db.videoAssets.toArray())
        return
      }
      const segments = parseAuthorizedVttOrSrt(rawText);
    const updated: VideoAsset = {
      ...vid,
      captionStatus: 'verified_by_user',
      captionStatusNote: `已匯入授權字幕共 ${segments.length} 段（保留繁中／英文醫學縮寫）`,
      lastCheckedAt: now,
      segments,
    };
    await db.videoAssets.put(updated);
    await db.syncEvents.put({
      eventId: generateEventId('evt_sub'),
      deviceId: settings.deviceId,
      entityType: 'subtitle',
      entityId: updated.id,
      op: 'upsert',
      payload: updated,
      createdAt: now,
    });
    setVideos(await db.videoAssets.toArray());
  };

  const handleRecordAttempt = async (attempt: AttemptRecord, nextSrs?: SrsState) => {
    await db.attempts.put(attempt);
    await db.syncEvents.put({
      eventId: attempt.eventId,
      deviceId: settings.deviceId,
      entityType: 'attempt',
      entityId: attempt.id,
      op: 'upsert',
      payload: attempt,
      createdAt: attempt.createdAt,
    });
    if (nextSrs) {
      await db.srsStates.put(nextSrs);
      await db.syncEvents.put({
        eventId: generateEventId('evt_srs'),
        deviceId: settings.deviceId,
        entityType: 'srs_state',
        entityId: nextSrs.knowledgePointId,
        op: 'upsert',
        payload: nextSrs,
        createdAt: new Date().toISOString(),
      });
    }
    setAttempts(await db.attempts.toArray());
    setSrsStates(await db.srsStates.toArray());
  };

  const handleUpdateSrs = async (state: SrsState) => {
    await db.srsStates.put(state);
    await db.syncEvents.put({
      eventId: generateEventId('evt_srs'),
      deviceId: settings.deviceId,
      entityType: 'srs_state',
      entityId: state.knowledgePointId,
      op: 'upsert',
      payload: state,
      createdAt: new Date().toISOString(),
    });
    setSrsStates(await db.srsStates.toArray());
  };

  const handleAddRealExamRecord = async (rec: RealExamRecord) => {
    await db.realExamRecords.put(rec);
    await db.syncEvents.put({
      eventId: generateEventId('evt_real'),
      deviceId: settings.deviceId,
      entityType: 'real_exam',
      entityId: rec.id,
      op: 'upsert',
      payload: rec,
      createdAt: new Date().toISOString(),
    });
    setRealExamRecords(await db.realExamRecords.toArray());
  };

  const handleQueueTutorQuestion = async (q: PendingTutorQuestion) => {
    await db.pendingTutorQuestions.put(q);
    await db.syncEvents.put({
      eventId: generateEventId('evt_ptq'),
      deviceId: settings.deviceId,
      entityType: 'pending_tutor_question',
      entityId: q.id,
      op: 'upsert',
      payload: q,
      createdAt: q.createdAt,
    });
    setPendingQuestions(await db.pendingTutorQuestions.toArray());
  };

  const handleSaveAnkiCards = async (cards: AnkiCardRecord[]) => {
    if (cards.length === 0) return;
    const now = new Date().toISOString();
    await db.ankiCards.bulkPut(cards);
    await db.syncEvents.bulkPut(
      cards.map((c) => ({
        eventId: generateEventId('evt_anki'),
        deviceId: settings.deviceId,
        entityType: 'anki_card' as const,
        entityId: c.id,
        op: 'upsert' as const,
        payload: c,
        createdAt: now,
      }))
    );
    setAnkiCards(await db.ankiCards.toArray());
  };

  const handleSaveMaterialVersion = async (material: Material, version: MaterialVersion) => {
    const now = new Date().toISOString();
    await db.materials.put(material);
    await db.materialVersions.put(version);
    const { localBlob: _omitBlob, ...versionMeta } = version;
    await db.syncEvents.bulkPut([
      {
        eventId: generateEventId('evt_mat'),
        deviceId: settings.deviceId,
        entityType: 'material_meta',
        entityId: material.id,
        op: 'upsert',
        payload: material,
        createdAt: now,
      },
      {
        eventId: generateEventId('evt_mver'),
        deviceId: settings.deviceId,
        entityType: 'material_version',
        entityId: version.versionId,
        op: 'upsert',
        payload: versionMeta,
        createdAt: now,
      },
    ]);
    setMaterials(await db.materials.toArray());
    setVersions(await db.materialVersions.toArray());
  };

  const handleDeletePendingQuestion = async (id: string) => {
    await db.pendingTutorQuestions.delete(id);
    setPendingQuestions(await db.pendingTutorQuestions.toArray());
  };

  const handleOpenFetchedMaterial = async (
    material: Material,
    version: MaterialVersion,
    openInReader: boolean,
    targetPageNum = 1
  ) => {
    await handleSaveMaterialVersion(material, version);
    if (openInReader) {
      setActiveMaterialId(material.id);
      setActivePageNum(Math.max(1, targetPageNum));
      setActiveStep(2);
      setTab('reader');
    }
  };

  const handleExportJson = async () => {
    const payload = await exportDatabaseToJson(db);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MedAtlas_v2_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRestoreJson = async (file: File) => {
    const parsed = JSON.parse(await file.text()) as FullBackupPayload;
    await restoreDatabaseFromJson(parsed, db);
    await loadAllFromDb();
  };

  const handleResetToFixtures = async () => {
    await db.delete();
    await db.open();
    await loadAllFromDb();
  };

  const cycleFontScale = () => {
    const order: AppSettings['fontScale'][] = ['sm', 'md', 'lg', 'xl'];
    const next = order[(order.indexOf(settings.fontScale) + 1) % order.length];
    handleUpdateSettings({ fontScale: next });
  };

  const currentMat=materials.find(m=>m.id===activeMaterialId)
  const currentVer=versions.find(v=>v.versionId===currentMat?.currentVersionId)
  const readAt=(id:string,n:number)=>{setActiveMaterialId(id);setActivePageNum(n);setTab('reader')}
  useEffect(()=>{
   if(!ready||!lock||lock.error||lock.formal)return
   const j=takeJump()
   if(!j)return
   if(j.kind==='page')readAt(j.id,j.at)
   if(j.kind==='video')openMedia(j.id,j.at)
   if(j.kind==='question'){toBank({page:2,cardQuestion:j.id});setTab('qbank')}
   if(j.kind==='slide'){toSpecimen(j.id);setAgendaCourse(j.course as import('./types/labModels').LabCourseId);setLabCenterSubTab('gallery');setTab('lab_center')}
  },[ready,lock?.formal,lock?.error])
  const enterUnit=()=>{setTab('unit');fromUnit(true)}
  if(lock?.active&&ready){
   const exam=lock.active
   if(exam.scope.startsWith('DAILY/'))return <main className="main-content"><CoachExam key={exam.id} device={settings.deviceId} sheet={exam} done={async()=>{await loadAllFromDb()}}/>
    <button className="btn" onClick={()=>{if(confirm('放棄本卷且不計分？'))void keepSheet(settings.deviceId,{finish:{...exam,finished:Date.now(),scope:'discarded'}}).catch(()=>alert('儲存失敗，請重試'))}}>放棄本卷</button></main>
   return <UnitExam key={exam.id} run={exam} device={settings.deviceId} done={()=>{
    if(exam.scope.startsWith('BPUL/')){setTab('pul');focus(exam.questions[0].id);void loadAllFromDb();return}
    chooseConcept(exam.scope.slice(5));focus(exam.questions[0].id);enterUnit();void loadAllFromDb()
   }}/>
  }
  if (!ready||!lock) {
    return (
      <div className="main-content" style={{ paddingTop: 60, textAlign: 'center' }}>
        正在載入 MedAtlas 學習紀錄…
      </div>
    );
  }

  const practice=(status:string)=>{toBank({page:0,status});setTab('qbank')}
  const links=<QuickLinks home={tab==='home'} sync={()=>setTab('sync')} path={()=>setTab('path')} wrong={()=>practice('所有錯題')}/>
  const learning={device:settings.deviceId,questions,papers:examPapers,points:knowledgePoints,attempts,srs:srsStates,materials,versions,videos,bookmarks}
  if(!lock.formal&&!lock.error&&new URLSearchParams(location.search).get('unit')==='TODAY')return <Today {...learning}/>
  if(!lock.formal&&!lock.error&&new URLSearchParams(location.search).get('unit')==='OSPE')return <SmartExam device={settings.deviceId} go={launchPage}/>
  if(!lock.formal&&!lock.error&&new URLSearchParams(location.search).get('audit')==='blind')return <main className="field"><a href="?unit=OSPE">智慧跑台</a><BlindDesk/></main>
  if(!lock.formal&&!lock.error&&new URLSearchParams(location.search).get('audit')==='studio')return <Studio/>
  if(!lock.formal&&!lock.error&&new URLSearchParams(location.search).get('audit')==='vault')return <LabVault/>
  if(!lock.formal&&!lock.error&&new URLSearchParams(location.search).get('audit')==='finish')return <FinishPins/>
  if(!lock.formal&&!lock.error&&new URLSearchParams(location.search).get('audit')==='packet')return <LecturePacket/>
  if(!lock.formal&&!lock.error&&new URLSearchParams(location.search).get('audit')==='library')return <FieldDesk/>
  if(!lock.formal&&!lock.error&&new URLSearchParams(location.search).get('audit')==='gallery'){
    return <GalleryAudit materials={materials} versions={versions}/>
  }
  return (
    <div className="app-shell">
      {tab!=='qbank'&&<ExamDeadline device={settings.deviceId} refresh={loadAllFromDb}/>}
      <header className="topbar"><div className="ma-nav">
        <div className="brand-lockup">
          <div className="brand-mark">M</div>
          <span>MedAtlas</span>
        </div>

        <nav className="nav-tabs" aria-label="主要導覽">
          <button
            className={`nav-tab ${tab === 'home' ? 'active' : ''}`}
            onClick={() => setTab('home')}
          >
            <Home size={16} /> 首頁
          </button>
          <button
            id="nav-tab-atlas"
            className={`nav-tab ${tab === 'atlas' ? 'active' : ''}`}
            onClick={() => setTab('atlas')}
          >
            知識地圖
          </button>
          <button
            id="nav-tab-courses"
            className={`nav-tab ${tab === 'courses' ? 'active' : ''}`}
            onClick={() => {setAgendaSearch('');setTab('courses')}}
          >
            <Library size={16} /> 課程知識庫
          </button>
          <button
            id="nav-tab-lab-center"
            className={`nav-tab ${tab === 'lab_center' ? 'active' : ''}`}
            onClick={() => {toSpecimen(undefined);setTab('lab_center')}}
          >
            <Microscope size={16} /> 實驗與跑台
          </button>
          <button
            aria-label="iPad 閱讀與 AI 家教" id="nav-tab-reader"
            className={`nav-tab ${tab === 'reader' ? 'active' : ''}`}
            onClick={() => setTab('reader')}
          >
            <BookOpen size={16} /> 閱讀家教
          </button>
          <button
            className={`nav-tab ${tab === 'qbank' ? 'active' : ''}`}
            onClick={() => {toBank(undefined);setQbankInitialMode('study');setQbankInitialSubject('ALL');setTab('qbank')}}
          >
            <ClipboardCheck size={16} /> 題庫與模考
          </button>
          <button
            className={`nav-tab ${tab === 'labs' ? 'active' : ''}`}
            onClick={() => setTab('labs')}
          >
            <Box size={16} /> 解剖與機轉
          </button>
          <button
            id="nav-tab-arcade"
            className={`nav-tab ${tab === 'arcade' ? 'active' : ''}`}
            onClick={() => setTab('arcade')}
          >
            互動訓練
          </button>
          <button
            aria-label="同步與獨立啟用" id="nav-tab-sync"
            className={`nav-tab ${tab === 'sync' ? 'active' : ''}`}
            onClick={() => setTab('sync')}
          >
            <Settings size={16} /> 同步設定
          </button>
          <button className={'nav-tab '+(tab==='media'?'active':'')} onClick={()=>{setJump({id:'',at:0});setTab('media')}}><Video size={16}/> 影音中心</button>
        </nav>

        <div className="topbar-controls">
          <button
            id="btn-toggle-ui-mode"
            type="button"
            className={`btn btn-sm ${(settings.uiMode ?? 'explore') === 'focus' ? 'btn-primary' : ''}`}
            title="切換探索／專注模式（保留頁碼、未提交答案與計時）"
            onClick={() =>
              handleUpdateSettings({
                uiMode: (settings.uiMode ?? 'explore') === 'explore' ? 'focus' : 'explore',
              })
            }
          >
            {(settings.uiMode ?? 'explore') === 'explore' ? '探索 Explore' : '專注 Focus'}
          </button>
          <span className={`badge ${isOnline ? 'badge-ok' : 'badge-warn'}`}>
            {isOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
            {isOnline ? '線上' : '離線'}
          </span>
          <button className="btn btn-sm" onClick={cycleFontScale} title="調整字級">
            <Type size={14} /> {settings.fontScale.toUpperCase()}
          </button>
          <button
            className="btn btn-sm"
            onClick={() =>
              handleUpdateSettings({ theme: settings.theme === 'light' ? 'dark' : 'light' })
            }
            title="切換深淺色"
          >
            {settings.theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
          </button>
        </div>
      </div></header>

      {/* MedAtlas 2.0: Original closable mascot helper (hidden in Focus Mode & qbank/exams) */}
      {(settings.uiMode ?? 'explore') === 'explore' &&
        (settings.studyBuddyEnabled ?? true) &&
        tab !== 'qbank' &&
        !lock.formal && (
          <StudyBuddyBanner
            mood={tab === 'atlas' || tab === 'arcade' ? 'happy' : 'idle'}
            message={
              srsStates.some((s) => new Date(s.dueAt).getTime() <= Date.now())
                ? `有 ${srsStates.filter((s) => new Date(s.dueAt).getTime() <= Date.now()).length} 個到期知識點待回想，答對但不確定記得打星號排入確認佇列！`
                : '點選「知識地圖」探索 13 大系統人體熱區，或到「互動訓練」體驗 7 種醫學遊戲。'
            }
            actionLabel={tab === 'home' ? '打開知識地圖' : undefined}
            onAction={tab === 'home' ? () => setTab('atlas') : undefined}
            onDismiss={() => handleUpdateSettings({ studyBuddyEnabled: false })}
          />
        )}

      <PageContainer>
        {!lock.formal&&!lock.error&&<StudioGate tab={tab} active={activeMaterialId} page={activePageNum} materials={materials} versions={versions} videos={videos} questions={questions} papers={examPapers}
         device={settings.deviceId} jump={readAt} play={openMedia} question={q=>{toBank({page:2,cardQuestion:q.id});setTab('qbank')}}/>}
        {lock.error||lock.formal&&!['qbank','sync'].includes(tab)?<section className="card">測驗尚未結束或無法確認狀態，暫停閱讀教材與解析。<button onClick={()=>setTab('qbank')}>回到題庫</button></section>:<>
        {unitOrigin&&(tab==='reader'||tab==='media')&&<button className="btn" onClick={enterUnit}>返回 BINF · {concept} 原題</button>}
        {tab==='path'&&<PathLab gallery={()=>{toSpecimen(undefined);setAgendaCourse('pathology');setLabCenterSubTab('gallery');setTab('lab_center')}}/>}
        {resumePul.current&&['reader','media','lab_center'].includes(tab)&&<button className="btn" onClick={()=>setTab('pul')}>返回 BPUL · 呼吸實驗</button>}
        {tab==='lab_center'&&links}
        {tab==='qbank'&&!lock.formal&&<details className="ma-panel"><summary>相關課程</summary><div className="ma-panel-body"><UnitEntry open={enterUnit}/><PulEntry open={enterPul}/></div></details>}
        {tab==='courses'&&<section className="ma-group"><SectionHeader>我的課程</SectionHeader><UnitEntry open={enterUnit}/><PulEntry open={enterPul}/></section>}
        {tab==='labs'&&<PulEntry open={enterPul}/>}
        {tab==='labs'&&<button className="btn" onClick={()=>setTab('path')}>組織與病理雙視野</button>}
        {tab==='pul'&&<PulCourse device={settings.deviceId} materials={materials} versions={versions} questions={questions} papers={examPapers}
         attempts={attempts} srs={srsStates} points={knowledgePoints} videos={videos} refresh={loadAllFromDb} jump={readAt} play={openMedia}
         mode={pulMode} resume={resumePul.current} remember={s=>{resumePul.current=s}} active={focusQuestion} choose={focus}
         station={()=>{toSpecimen(undefined);setAgendaCourse('histology');setLabCenterSubTab('gallery');setTab('lab_center')}}/>}
        {tab==='unit'&&<HostDefense device={settings.deviceId} materials={materials} versions={versions} questions={questions} papers={examPapers}
         attempts={attempts} srs={srsStates} points={knowledgePoints} videos={videos} refresh={loadAllFromDb} jump={readAt} play={openMedia}
         concept={concept} select={chooseConcept} active={focusQuestion} choose={focus}/>}

        {tab==='media'&&<MediaCenter jump={jump} device={settings.deviceId} videos={videos} marks={bookmarks} materials={materials} questions={questions} points={knowledgePoints}
          refresh={loadAllFromDb} saveMark={handleSaveBookmark} update={handleUpdateSrs}
          reader={(id,page,from)=>{setJump(from);setActiveMaterialId(id);setActivePageNum(page);setTab('reader')}}
          bank={video=>{toBank({page:2,video});setTab('qbank')}}/>}
        {back!==undefined&&tab!=='qbank'&&<button className="btn btn-primary return-bank" onClick={()=>{restoring.current=back;setTab('qbank')}}>返回知識點與原題</button>}
        {tab === 'home' && (
          <><HomeDashboard
            dashboard={<><TodayEntry {...learning} practice={practice}/>{links}
             <section className="ma-group"><SectionHeader>我的課程</SectionHeader><UnitEntry open={enterUnit}/><PulEntry open={enterPul}/></section>
             <AutoShelf/><DashboardLaunch props={{questions,examPapers,knowledgePoints,attempts,srsStates}} open={(page,status)=>{toBank({page,status});setTab('qbank')}}/></>}
            goStudy={(query,lab,pul)=>{
              if(pul){enterPul('recent');return}
              toSpecimen(undefined);setAgendaCourse(lab)
              if(lab){setLabCenterSubTab('gallery');setTab('lab_center')}
              else {setAgendaSearch(query);setTab('courses')}
            }}
            settings={settings}
            knowledgePoints={knowledgePoints}
            materials={materials}
            srsStates={srsStates}
            attempts={attempts}
            isOnline={isOnline}
            onContinueStudy={(matId, page, step) => {
              setActiveMaterialId(matId);
              setActivePageNum(page);
              setActiveStep(step);
              handleUpdateSettings({
                lastSession: {
                  materialId: matId,
                  pageNum: page,
                  zoom: 1,
                  step,
                  updatedAt: new Date().toISOString(),
                },
              });
              setTab('reader');
            }}
            onStartFatigueDrill={() => {
              toBank(undefined);setQbankInitialMode('study');
              setTab('qbank');
            }}
            onOpenLab={(sub) => {
              setLabInitialTab(sub);
              setTab('labs');
            }}
            onOpenLabCenter={(sub) => {
              toSpecimen(undefined);setAgendaCourse(undefined)
              setLabCenterSubTab(sub);
              setTab('lab_center');
            }}
            onUpdateSettings={handleUpdateSettings}
          /></>
        )}

        {tab === 'atlas' && (
          <KnowledgeAtlas2
            knowledgePoints={knowledgePoints}
            attempts={attempts}
            srsStates={srsStates}
            exploredNodeIds={settings.exploredNodeIds ?? []}
            onMarkExplored={(nodeId) => {
              const cur = new Set(settings.exploredNodeIds ?? []);
              if (!cur.has(nodeId)) {
                cur.add(nodeId);
                handleUpdateSettings({ exploredNodeIds: [...cur] });
              }
            }}
            onOpenCourses={() => setTab('courses')}
            onOpenQbank={(mode = 'study', subject) => {
              toBank(undefined);
              setQbankInitialMode(mode);
              setQbankInitialSubject(subject ?? 'ALL');
              setTab('qbank');
            }}
            onOpen3D={() => setTab('labs')}
            onOpenLabCenter={() => {
              toSpecimen(undefined);
              setTab('lab_center');
            }}
            onOpenArcade={() => setTab('arcade')}
          />
        )}

        {tab === 'arcade' && (
          <MedicalArcade onOpenAtlas={() => setTab('atlas')} />
        )}

        {tab === 'courses' && (
          <CourseKnowledgeBase
              examPapers={examPapers}
            initialSearch={agendaSearch}
            isOnline={isOnline}
            materials={materials}
            versions={versions}
            knowledgePoints={knowledgePoints}
            questions={questions}
            attempts={attempts}
            srsStates={srsStates}
            ankiCards={ankiCards}
            onOpenMaterial={(matId, p) => {
              setActiveMaterialId(matId);
              setActivePageNum(p);
              setActiveStep(2);
              setTab('reader');
            }}
            onOpenFetchedMaterial={handleOpenFetchedMaterial}
            onOpenQbank={(mode) => {
              toBank(undefined);setQbankInitialMode(mode);
              setTab('qbank');
            }}
            onOpen3dLab={(sub) => {
              setLabReturnTab('courses');
              setLabInitialTab(sub);
              setTab('labs');
            }}
            onGoToSync={() => setTab('sync')}
          />
        )}

        {tab === 'lab_center' && (
          <MedicalLabCenter
            initialCourse={agendaCourse} initialSpecimen={specificSpecimen}
            relatedSlide={(slide,digest)=>{toBank({page:2,slide,digest});setTab('qbank')}}
            isOnline={isOnline}
            initialSubTab={labCenterSubTab}
            moexQuestions={questions}
            examPapers={examPapers}
            qbankAttempts={attempts}
            qbankSrsStates={srsStates}
            onJumpToReaderPage={(matId, p) => {
              setActiveMaterialId(matId);
              setActivePageNum(Math.max(1, p));
              setActiveStep(2);
              setTab('reader');
            }}
            onJumpTo3D={(lab) => {
              setLabReturnTab('lab_center');
              setLabInitialTab(lab);
              setTab('labs');
            }}
            onJumpToQbank={() => setTab('qbank')}
            onGoToSync={() => setTab('sync')}
          />
        )}

        {tab==='reader'&&currentMat&&currentVer&&deck(currentVer)&&<UnitReader m={currentMat} v={currentVer} page={activePageNum} jump={readAt}/>}
        {tab === 'reader' && !deck(currentVer) && (
          <ReaderWorkspace openMedia={()=>openMedia(jump.id||videos.find(v=>v.lecture?.material===activeMaterialId)?.id||'',jump.at)} relatedVideo={video=>{toBank({page:2,video});setTab('qbank')}} relatedQuestions={(material,at)=>{toBank({page:2,material,at});setTab('qbank')}}
            isOnline={isOnline}
            materials={materials}
            versions={versions}
            knowledgePoints={knowledgePoints}
            inkLayers={inkLayers}
            videos={videos}
            bookmarks={bookmarks}
            ankiCards={ankiCards}
            pendingQuestions={pendingQuestions}
            settings={settings}
            activeMaterialId={activeMaterialId}
            activePageNum={activePageNum}
            activeStep={activeStep}
            jumpToBookmark={jumpToBookmark}
            onSelectMaterial={(matId, p) => {
              setActiveMaterialId(matId);
              setActivePageNum(p);
              handleUpdateSettings({
                lastSession: {
                  materialId: matId,
                  pageNum: p,
                  zoom: 1,
                  step: activeStep,
                  updatedAt: new Date().toISOString(),
                },
              });
            }}
            onChangeStep={(st) => setActiveStep(st)}
            onSaveInkLayer={handleSaveInkLayer}
            onSaveBookmark={handleSaveBookmark}
            onImportSubtitles={handleImportSubtitles}
            onQueueTutorQuestion={handleQueueTutorQuestion}
            onDeletePendingQuestion={handleDeletePendingQuestion}
            onSaveAnkiCards={handleSaveAnkiCards}
            onUpdateSettings={handleUpdateSettings}
            onMigrateVersionInk={handleMigrateVersionInk}
            onSaveMaterialVersion={handleSaveMaterialVersion}
          />
        )}

        {(tab === 'qbank'||back!==undefined) && (<div hidden={tab!=='qbank'}>
          <QuestionBankCenter openMedia={openMedia} route={route} stationCourse={(id,specimen)=>{toSpecimen(specimen);setAgendaCourse(id as import('./types/labModels').LabCourseId);setLabCenterSubTab('gallery');setTab('lab_center')}}
            questions={questions}
            examPapers={examPapers}
            knowledgePoints={knowledgePoints}
            attempts={attempts}
            srsStates={srsStates}
            realExamRecords={realExamRecords}
            bookmarks={bookmarks}
            deviceId={settings.deviceId}
            initialMode={qbankInitialMode}
            initialSubject={qbankInitialSubject}
            onRecordAttempt={handleRecordAttempt}
            onUpdateSrs={handleUpdateSrs}
            onAddRealExamRecord={handleAddRealExamRecord}
            onRefreshFromDb={loadAllFromDb}
            onJumpToMaterial={(matId, page) => {
              rememberBank(window.scrollY)
              setActiveMaterialId(matId);
              setActivePageNum(page);
              setTab('reader');
            }}
            onJumpToBookmark={(bmk) => {
              rememberBank(window.scrollY)
              setJumpToBookmark(bmk);
              if (bmk.materialId) setActiveMaterialId(bmk.materialId);
              if (bmk.pageNum) setActivePageNum(bmk.pageNum);
              setTab('reader');
            }}
            onJumpToLab={(lab) => {
              rememberBank(window.scrollY)
              setLabReturnTab('qbank');
              setLabInitialTab(lab);
              setTab('labs');
            }}
          /></div>
        )}

        {tab === 'labs' && (
          <InteractiveLabs
            initialTab={labInitialTab}
            onReturnToOrigin={labReturnTab ? () => setTab(labReturnTab) : () => setTab('courses')}
            returnLabel={
              labReturnTab === 'courses'
                ? '返回課程知識庫'
                : labReturnTab === 'qbank'
                  ? '返回題庫練習'
                  : labReturnTab === 'lab_center'
                    ? '返回實驗與跑台'
                    : '返回課程知識庫／閱讀進度'
            }
          />
        )}

        {tab === 'sync' && (
          <SyncSettingsCenter
            settings={settings}
            materials={materials}
            versions={versions}
            syncConflicts={syncConflicts}
            pendingQuestions={pendingQuestions}
            isOnline={isOnline}
            onExportJson={handleExportJson}
            onRestoreJson={handleRestoreJson}
            onResetToFixtures={handleResetToFixtures}
            onUpdateSettings={handleUpdateSettings}
            onRefreshFromDb={loadAllFromDb}
            onOpenFetchedMaterial={handleOpenFetchedMaterial}
          />
        )}
        </>}
      </PageContainer>

      <footer
        className="main-content small muted"
        style={{
          paddingTop: 12,
          paddingBottom: 24,
          borderTop: '1px solid var(--border-subtle)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <span>
          MedAtlas v2 · 離線優先醫學學習系統（NT$0 靜態架構 · 本機隱私優先）
          <span className="badge" id="app-build-sha" style={{ marginLeft: 8, fontFamily: 'monospace' }}>
            {typeof __APP_COMMIT_SHA__ !== 'undefined' ? __APP_COMMIT_SHA__.slice(0, 7) : 'local'}
          </span>
        </span>
        <div className="row" style={{ gap: 14 }}>
          <a href="./privacy.html" target="_blank" rel="noreferrer">
            隱私權政策 (Privacy Policy)
          </a>
          <a href="./terms.html" target="_blank" rel="noreferrer">
            服務條款 (Terms of Service)
          </a>
          <a href="./anatomy/ATTRIBUTION.md" target="_blank" rel="noreferrer">
            3D 解剖模型授權 (CC BY 4.0)
          </a>
        </div>
      </footer>
    </div>
  );
}
