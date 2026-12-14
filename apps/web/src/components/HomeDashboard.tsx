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
} from 'lucide-react';
import type {
  AppSettings,
  AttemptRecord,
  KnowledgePoint,
  Material,
  SrsState,
} from '../types/models';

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
  onUpdateSettings,
}) => {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);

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
