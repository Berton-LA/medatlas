import React, { useEffect, useState } from 'react';
import {
  Play,
  Clock,
  BookOpen,
  Calendar,
  Award,
  Sparkles,
  CheckCircle2,
  WifiOff,
  FileWarning,
  Microscope,
  Timer,
} from 'lucide-react';
import type {
  AppSettings,
  AttemptRecord,
  KnowledgePoint,
  Material,
  SrsState,
} from '../types/models';
import type {
  LabPracticeAttempt,
  LabSlideSpecimen,
  LabVisualSrsState,
} from '../types/labModels';
import { computeLabWeaknessAnalytics } from '../engines/labAtlasEngine';
import { db } from '../db/medatlasDb';
import { probeWindowsSyncHelper } from '../engines/windowsSyncClient';
import { googleAuthManager } from '../engines/googleAuthManager';

interface Props {
  settings: AppSettings;
  knowledgePoints: KnowledgePoint[];
  materials: Material[];
  srsStates: SrsState[];
  attempts: AttemptRecord[];
  isOnline: boolean;
  onContinueStudy: (materialId: string, pageNum: number, step: 1 | 2 | 3 | 4 | 5) => void;
  onStartFatigueDrill: () => void;
  onOpenLab: (tab: 'mus' | 'int' | 'immuno') => void;
  onOpenLabCenter?: (subTab: 'import_drive' | 'gallery' | 'ospe' | 'compare' | 'offline_pack') => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
}

const STANDARD_STEPS = [
  { step: 1 as const, label: '1. 圖解導入', mins: 4, desc: '先懂何以如此、英文術語與易混淆點' },
  { step: 2 as const, label: '2. 自主閱讀', mins: 10, desc: '直開共筆／簡報，預設收合解答與 AI' },
  { step: 3 as const, label: '3. 閉卷回想', mins: 4, desc: '遮蔽資料手寫或口述，先作答再自評' },
  { step: 4 as const, label: '4. 未見題與國考', mins: 5, desc: '同考點不同情境變化題 + 國考應用' },
  { step: 5 as const, label: '5. 訂正排程', mins: 2, desc: '跳回原頁／模型／影片 -10s 並排下次複習' },
];

export const HomeDashboard: React.FC<Props> = ({
  settings,
  knowledgePoints,
  materials,
  srsStates,
  attempts,
  isOnline,
  onContinueStudy,
  onStartFatigueDrill,
  onOpenLab,
  onOpenLabCenter,
  onUpdateSettings,
}) => {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);
  const [labSpecimens, setLabSpecimens] = useState<LabSlideSpecimen[]>([]);
  const [labAttempts, setLabAttempts] = useState<LabPracticeAttempt[]>([]);
  const [labVisualSrs, setLabVisualSrs] = useState<LabVisualSrsState[]>([]);

  const [winHelperStatus, setWinHelperStatus] = useState<{ reachable: boolean; reason?: string }>({
    reachable: false,
    reason: '本裝置無法查詢助手（可能未安裝、未啟動或位於不同裝置）',
  });

  useEffect(() => {
    let active = true;
    void probeWindowsSyncHelper().then((res) => {
      if (active) setWinHelperStatus({ reachable: res.reachable, reason: res.reason });
    });
    Promise.all([
      db.labSpecimens.toArray(),
      db.labPracticeAttempts.toArray(),
      db.labVisualSrs.toArray(),
    ])
      .then(([specs, atts, srs]) => {
        if (!active) return;
        setLabSpecimens(specs);
        setLabAttempts(atts);
        setLabVisualSrs(srs);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  const nowMs = Date.now();
  const dueSrs = srsStates.filter((s) => new Date(s.dueAt).getTime() <= nowMs);
  const lastMaterial =
    materials.find((m) => m.id === settings.lastSession?.materialId) ?? materials[0];
  const lastPage = settings.lastSession?.pageNum ?? 1;
  const lastStep = settings.lastSession?.step ?? 2;

  const totalDelayedWins = srsStates.reduce((acc, s) => acc + s.delayedCorrectCount, 0);
  const totalResolvedMisconceptions = srsStates.reduce(
    (acc, s) => acc + s.resolvedHighConfidenceMisconceptions,
    0
  );
  const highConfWrongPending = attempts.filter(
    (a) => a.creditType === 'incorrect' && a.confidence === 3
  ).length;

  const targetSec = (settings.fatigueMode ? 5 : settings.dailyMinutesTarget) * 60;
  const overtime = elapsedSec > targetSec;

  return (
    <div className="stack-lg">
      {/* Primary Single CTA Hero */}
      <section className="hero-continue" aria-label="接續上次學習">
        <div className="stack-sm" style={{ maxWidth: 680 }}>
          <div className="row">
            <span className="badge" style={{ background: 'rgba(255,255,255,0.18)', color: '#fff' }}>
              大二下 → 醫師一階國考
            </span>
            <span className="badge" style={{ background: 'rgba(255,255,255,0.18)', color: '#fff' }}>
              額外費用 NT$0
            </span>
            {!isOnline && (
              <span className="badge" style={{ background: '#f0a854', color: '#142133' }}>
                <WifiOff size={13} /> 離線運作中（已快取教材與題庫可用）
              </span>
            )}
          </div>
          <h1>{lastMaterial ? lastMaterial.title : '尚無教材，請先匯入'}</h1>
          <p>
            上次進度：第 {lastPage} 頁 · 步驟 {lastStep}（
            {STANDARD_STEPS.find((s) => s.step === lastStep)?.label}）
          </p>
        </div>

        <div className="stack-sm" style={{ alignItems: 'flex-end' }}>
          <button
            id="btn-continue-last-study"
            className="hero-cta-btn"
            onClick={() => lastMaterial && onContinueStudy(lastMaterial.id, lastPage, lastStep)}
          >
            <Play size={18} />
            接續上次學習
          </button>
          <button
            id="btn-fatigue-5min"
            className="btn btn-sm"
            style={{
              background: 'rgba(255,255,255,0.12)',
              color: '#fff',
              borderColor: 'rgba(255,255,255,0.35)',
            }}
            onClick={() => {
              onUpdateSettings({ fatigueMode: true });
              onStartFatigueDrill();
            }}
          >
            疲勞時改為 5 分鐘短練
          </button>
        </div>
      </section>

      {/* Daily Study Rhythm & Non-blocking Timer */}
      <section className="card stack-md">
        <div className="row-between">
          <h2 className="section-title" style={{ margin: 0 }}>
            <Clock size={18} />
            今日學習節奏（預設 {settings.dailyMinutesTarget} 分鐘，可調；超時自動保存不中斷）
          </h2>
          <div className="row">
            <label className="small muted" htmlFor="daily-min-select">
              今日可用時間：
            </label>
            <select
              id="daily-min-select"
              className="select"
              style={{ width: 120, minHeight: 34 }}
              value={settings.fatigueMode ? 5 : settings.dailyMinutesTarget}
              onChange={(e) => {
                const mins = Number(e.target.value);
                onUpdateSettings({
                  fatigueMode: mins === 5,
                  dailyMinutesTarget: mins === 5 ? settings.dailyMinutesTarget : mins,
                });
              }}
            >
              <option value={5}>5 分鐘（疲勞）</option>
              <option value={15}>15 分鐘</option>
              <option value={25}>25 分鐘（標準）</option>
              <option value={45}>45 分鐘</option>
            </select>
            <button
              className={`btn btn-sm ${timerRunning ? 'btn-active' : 'btn-primary'}`}
              onClick={() => setTimerRunning((v) => !v)}
            >
              {timerRunning ? '暫停計時' : '開始計時'}（{Math.floor(elapsedSec / 60)}:
              {String(elapsedSec % 60).padStart(2, '0')}）
            </button>
          </div>
        </div>

        {overtime && (
          <div className="notice-banner">
            已達今日目標時間，進度已自動保存於本機 IndexedDB，系統不會強制中斷您的閱讀。
          </div>
        )}

        <div className="grid-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
          {STANDARD_STEPS.map((item) => (
            <button
              key={item.step}
              className="card-subtle stack-sm"
              style={{ textAlign: 'left', cursor: 'pointer' }}
              onClick={() => lastMaterial && onContinueStudy(lastMaterial.id, lastPage, item.step)}
            >
              <div className="row-between">
                <strong>{item.label}</strong>
                <span className="badge badge-navy">{item.mins} 分</span>
              </div>
              <span className="small muted">{item.desc}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Stage 12.5: 3 Concise Daily Action Cards + Separated Device Statuses */}
      <section className="stack-sm" aria-label="今日學習與同步摘要">
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className={`badge ${winHelperStatus.reachable ? 'badge-ok' : ''}`}>
            Windows 助手：{winHelperStatus.reachable ? '已連線 (127.0.0.1:11436)' : '本裝置無法查詢助手'}
          </span>
          <span className={`badge ${googleAuthManager.getSnapshot().materials_readonly.everAuthorized ? 'badge-ok' : 'badge-warn'}`}>
            網頁 Drive：{googleAuthManager.getSnapshot().materials_readonly.everAuthorized ? '已連結' : '尚未連結'}
          </span>
          <span className={`badge ${labSpecimens.length > 0 ? 'badge-ok' : ''}`}>
            目前裝置離線包：{labSpecimens.length} 張切片可離線
          </span>
          <span className="badge">
            Ollama：{settings.localAiBaseUrl ? '本機設定已就緒' : '未設定（不阻擋同步與閱讀）'}
          </span>
        </div>

        <div className="grid-3">
          <button
            className="card stack-xs"
            style={{ textAlign: 'left', cursor: 'pointer' }}
            onClick={() => lastMaterial && onContinueStudy(lastMaterial.id, lastPage, lastStep)}
          >
            <div className="row-between">
              <strong>今天要讀</strong>
              <span className="badge badge-navy">{dueSrs.length} 個到期考點</span>
            </div>
            <div className="small muted">
              {lastMaterial ? `${lastMaterial.title} · 第 ${lastPage} 頁` : '開啟閱讀器開始今日進度'}
            </div>
          </button>

          <button
            className="card stack-xs"
            style={{ textAlign: 'left', cursor: 'pointer' }}
            onClick={() => onOpenLabCenter?.('gallery')}
          >
            <div className="row-between">
              <strong>明日實驗</strong>
              <span className="badge badge-ok">
                {labSpecimens.filter((s) => s.verificationStatus === 'mask_confirmed_exam_ready').length} 張可考
              </span>
            </div>
            <div className="small muted">
              圖庫共 {labSpecimens.length} 張（含待核與明日實驗離線包）
            </div>
          </button>

          <button
            className="card stack-xs"
            style={{ textAlign: 'left', cursor: 'pointer' }}
            onClick={() => onOpenLabCenter?.('import_drive')}
          >
            <div className="row-between">
              <strong>教材更新</strong>
              <span className="badge">{materials.length} 份已索引</span>
            </div>
            <div className="small muted">
              {settings.lastSyncAt
                ? `最後同步：${settings.lastSyncAt.slice(0, 16).replace('T', ' ')}`
                : '無例外時不需進入同步頁'}
            </div>
          </button>
        </div>
      </section>

      {/* Core Overview Metrics */}
      <section className="grid-4">
        <div className="card stack-sm">
          <div className="row-between">
            <span className="small muted">到期知識點複習</span>
            <BookOpen size={16} color="var(--brand-mist)" />
          </div>
          <div className="metric-value">{dueSrs.length} 個</div>
          <span className="small muted">先閉卷回想，再做同考點未見變化題</span>
        </div>

        <div className="card stack-sm">
          <div className="row-between">
            <span className="small muted">最近考試範圍</span>
            <Calendar size={16} color="var(--brand-mist)" />
          </div>
          <div className="metric-value" style={{ fontSize: '1.25rem' }}>
            大二下期中考
          </div>
          <span className="small muted">INT · 微免 · MUS 同步累積醫學（一/二）</span>
        </div>

        <div className="card stack-sm">
          <div className="row-between">
            <span className="small muted">未讀／僅檢視教材</span>
            <FileWarning size={16} color="var(--med-warn)" />
          </div>
          <div className="metric-value">{materials.length} 份</div>
          <span className="small muted">
            含 {materials.filter((m) => m.isTestFixture).length} 份 [測試資料]（ee-class 待授權）
          </span>
        </div>

        <div className="card stack-sm">
          <div className="row-between">
            <span className="small muted">正回饋進度（無斷簽懲罰）</span>
            <Award size={16} color="var(--med-ok)" />
          </div>
          <div className="row" style={{ gap: 14 }}>
            <div>
              <div className="metric-value" style={{ color: 'var(--med-ok)' }}>
                {totalDelayedWins}
              </div>
              <div className="small muted">延遲答對</div>
            </div>
            <div>
              <div className="metric-value" style={{ color: 'var(--brand-navy)' }}>
                {totalResolvedMisconceptions}
              </div>
              <div className="small muted">改正迷思</div>
            </div>
          </div>
          <span className="small muted">
            待追蹤高信心錯題：{highConfWrongPending} 題（重刷舊題不加分）
          </span>
        </div>
      </section>

      {/* Stage 5: Lab Visual Memory & OSPE Quick Training Dashboard */}
      {(() => {
        const labAnalytics = computeLabWeaknessAnalytics(labSpecimens, labAttempts, labVisualSrs);
        const dueLabSlides = labVisualSrs.filter((s) => new Date(s.dueAt).getTime() <= nowMs).length;
        const soonToForgetCount = labVisualSrs.filter((s) => {
          const diff = new Date(s.dueAt).getTime() - nowMs;
          return diff > 0 && diff <= 24 * 60 * 60 * 1000;
        }).length;
        const yesterdayStart = nowMs - 48 * 60 * 60 * 1000;
        const yesterdayWrongs = labAttempts.filter(
          (a) =>
            a.outcome !== 'correct' &&
            new Date(a.createdAt).getTime() >= yesterdayStart
        ).length;
        const attemptedSpecIds = new Set(labAttempts.map((a) => a.specimenId));
        const unseenImagesCount = labSpecimens.filter((s) => !attemptedSpecIds.has(s.id)).length;
        const topWeak = labAnalytics.weaknessRanking.slice(0, 3);

        return (
          <section id="home-lab-visual-dashboard" className="card stack-md">
            <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <h2 className="section-title" style={{ margin: 0 }}>
                <Microscope size={18} />
                實驗課切片複習與視覺記憶訓練（FSRS 個人化排程）
              </h2>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className="small muted">快速訓練：</span>
                {[5, 10, 15, 25].map((mins) => (
                  <button
                    key={mins}
                    className="btn btn-sm"
                    onClick={() => onOpenLabCenter?.(mins <= 10 ? 'gallery' : 'ospe')}
                  >
                    <Timer size={13} /> {mins} 分鐘
                  </button>
                ))}
              </div>
            </div>

            <div className="grid-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))' }}>
              <button
                className="card-subtle stack-xs"
                style={{ textAlign: 'left', cursor: 'pointer' }}
                onClick={() => onOpenLabCenter?.('gallery')}
              >
                <span className="small muted">今日切片複習</span>
                <strong style={{ fontSize: '1.25rem' }}>{dueLabSlides} 張</strong>
                <span className="small muted">到期需主動回想辨識</span>
              </button>
              <button
                className="card-subtle stack-xs"
                style={{ textAlign: 'left', cursor: 'pointer' }}
                onClick={() => onOpenLabCenter?.('ospe')}
              >
                <span className="small muted">今日限時跑台</span>
                <strong style={{ fontSize: '1.25rem' }}>{labSpecimens.length} 張圖庫</strong>
                <span className="small muted">OSPE 15–90s 計時自動換站</span>
              </button>
              <button
                className="card-subtle stack-xs"
                style={{ textAlign: 'left', cursor: 'pointer' }}
                onClick={() => onOpenLabCenter?.('compare')}
              >
                <span className="small muted">昨日錯題 / 高信心錯題</span>
                <strong style={{ fontSize: '1.25rem', color: labAnalytics.highConfidenceWrongs.length > 0 ? 'var(--med-danger)' : undefined }}>
                  {yesterdayWrongs} / {labAnalytics.highConfidenceWrongs.length}
                </strong>
                <span className="small muted">自動組並排比較弱點練習</span>
              </button>
              <button
                className="card-subtle stack-xs"
                style={{ textAlign: 'left', cursor: 'pointer' }}
                onClick={() => onOpenLabCenter?.('gallery')}
              >
                <span className="small muted">即將遺忘 / 尚未看過</span>
                <strong style={{ fontSize: '1.25rem' }}>
                  {soonToForgetCount} / {unseenImagesCount}
                </strong>
                <span className="small muted">24h 內到期與未練真實切片</span>
              </button>
            </div>

            <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <strong className="small">考前弱點排行：</strong>
                {topWeak.length === 0 ? (
                  <span className="small muted">
                    尚無跑台作答紀錄（請先至「實驗與跑台」匯入真實切片並作答，絕不以測試資料冒充）
                  </span>
                ) : (
                  topWeak.map((w) => (
                    <span key={w.specimenId} className="badge badge-warn">
                      {w.label}（弱點分 {w.score}）
                    </span>
                  ))
                )}
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button className="btn btn-sm btn-primary" onClick={() => onOpenLabCenter?.('import_drive')}>
                  進入實驗與跑台中心
                </button>
                <button className="btn btn-sm" onClick={() => onOpenLabCenter?.('offline_pack')}>
                  明日實驗課離線包
                </button>
              </div>
            </div>
          </section>
        );
      })()}

      {/* First-version 3-Subject Entry (INT, 微免, MUS) */}
      <section className="card stack-md">
        <div className="row-between">
          <h2 className="section-title" style={{ margin: 0 }}>
            <Sparkles size={18} />
            首版三大核心科目（INT · 微免 · MUS）
          </h2>
          <span className="badge">科研延伸閱讀：依規格第一版暫不啟用</span>
        </div>

        <div className="grid-3">
          <div className="card-subtle stack-sm">
            <div className="row-between">
              <strong>MUS｜肌肉骨骼系統</strong>
              <span className="badge badge-navy">醫學（一）</span>
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              肩關節旋轉肌袖 + 手部骨間肌（DAB/PAD、尺神經損傷推理），含授權 3D 模型載入器與 2D 標註跑台。
            </p>
            <div className="row">
              <button
                className="btn btn-sm btn-primary"
                onClick={() => onContinueStudy('mat_mus_hand_note08', 1, 1)}
              >
                開啟圖解與共筆
              </button>
              <button className="btn btn-sm" onClick={() => onOpenLab('mus')}>
                解剖與跑台
              </button>
            </div>
          </div>

          <div className="card-subtle stack-sm">
            <div className="row-between">
              <strong>INT｜人體導論</strong>
              <span className="badge badge-navy">醫學（一）</span>
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              解剖三切面（Sagittal / Coronal / Axial）與組織切片多倍率放大辨識，連動 M123 人導 #1 題型。
            </p>
            <div className="row">
              <button
                className="btn btn-sm btn-primary"
                onClick={() => onContinueStudy('mat_int_week01_slides', 1, 1)}
              >
                開啟圖解與簡報
              </button>
              <button className="btn btn-sm" onClick={() => onOpenLab('int')}>
                切面與切片
              </button>
            </div>
          </div>

          <div className="card-subtle stack-sm">
            <div className="row-between">
              <strong>微免｜微生物與免疫</strong>
              <span className="badge badge-navy">醫學（二）</span>
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              MHC Class I vs II 抗原呈現互動比較機轉，支援中途暫停預測下一步，答錯回溯對應胞器與考點。
            </p>
            <div className="row">
              <button
                className="btn btn-sm btn-primary"
                onClick={() => onOpenLab('immuno')}
              >
                進入 MHC 互動機轉
              </button>
            </div>
          </div>
        </div>

        {/* Concept Quick Overview */}
        <div className="stack-sm">
          <strong className="small muted">目前已建立知識點清冊（{knowledgePoints.length} 個核心考點）</strong>
          <div className="row">
            {knowledgePoints.map((kp) => (
              <span key={kp.id} className="badge">
                <CheckCircle2 size={12} /> [{kp.subject}] {kp.titleZh}
              </span>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
