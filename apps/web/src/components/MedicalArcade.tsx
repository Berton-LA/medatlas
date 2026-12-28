import React, { useEffect, useMemo, useState } from 'react';
import { RotateCcw, ArrowLeft, Compass, Timer, CheckCircle2, XCircle, Trophy } from 'lucide-react';
import { PulsoAvatar, type MascotMood } from './MedAtlasMascot';

export type ArcadeGameId =
  | 'cell_sort'
  | 'biochem_path'
  | 'anatomy_locate'
  | 'nerve_lesion'
  | 'histo_sprint'
  | 'immune_sim'
  | 'clinical_case';

interface ArcadeHistoryEntry {
  gameId: ArcadeGameId;
  correct: number;
  wrong: number;
  total: number;
  playedAt: string;
}

const HISTORY_KEY = 'medatlas_arcade_history_v1';

function loadHistory(): ArcadeHistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 60) : [];
  } catch {
    return [];
  }
}

function saveHistory(entries: ArcadeHistoryEntry[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, 60)));
  } catch {
    // ignore storage quota errors cleanly
  }
}

const GAME_META: Array<{
  id: ArcadeGameId;
  title: string;
  mechanic: string;
  icon: string;
  goal: string;
  sourceNote: string;
}> = [
  {
    id: 'cell_sort',
    title: '1. 細胞與分子分類',
    mechanic: '分桶歸類配對',
    icon: '🧬',
    goal: '區分 MHC Class I、MHC Class II 與核轉運／胞器相關分子。',
    sourceNote: '微免 MHC 與抗原呈現／細胞生物學教學整理',
  },
  {
    id: 'biochem_path',
    title: '2. 生化路徑重建',
    mechanic: '步驟排序重建',
    icon: '⚗️',
    goal: '排出糖解作用（Glycolysis）關鍵步驟順序，定位第一個錯誤連結。',
    sourceNote: '基礎生化代謝教學整理（標準教材路徑）',
  },
  {
    id: 'anatomy_locate',
    title: '3. 解剖構造定位',
    mechanic: '互動 SVG 熱區定位',
    icon: '🦴',
    goal: '在上肢教學示意圖中點選對應神經／肌肉／骨性區域，支援縮放檢視。',
    sourceNote: '教學示意圖（非真實標本，正式跑台請至實驗與跑台）',
  },
  {
    id: 'nerve_lesion',
    title: '4. 神經損傷推理',
    mechanic: '多階段連鎖推論',
    icon: '⚡',
    goal: '由損傷部位依序推導受影響肌肉動作與典型臨床感覺缺損。',
    sourceNote: '上肢周圍神經解剖教學整理',
  },
  {
    id: 'histo_sprint',
    title: '5. 組織學快速判讀',
    mechanic: '限時／不限時形態判讀',
    icon: '🔬',
    goal: '分辨上皮組織與結締組織核心形態特徵（可切換 15 秒限時）。',
    sourceNote: '教學示意圖（非真實切片，正式跑台請至實驗與跑台）',
  },
  {
    id: 'immune_sim',
    title: '6. 免疫反應模擬',
    mechanic: '節點連鎖啟動',
    icon: '🛡',
    goal: '依序啟動外源抗原呈現與 CD4+ Helper T 細胞活化的關鍵節點。',
    sourceNote: '微免 MHC Class II 路徑教學整理',
  },
  {
    id: 'clinical_case',
    title: '7. 臨床情境推理',
    mechanic: '五階段診療模擬',
    icon: '🩺',
    goal: '由病史、假設、檢查選擇、結果判讀到鑑別診斷逐步推理。',
    sourceNote: '虛構教學病例（僅供主動回憶練習）',
  },
];

interface Props {
  onOpenAtlas: () => void;
}

export const MedicalArcade: React.FC<Props> = ({ onOpenAtlas }) => {
  const [activeGame, setActiveGame] = useState<ArcadeGameId | null>(null);
  const [history, setHistory] = useState<ArcadeHistoryEntry[]>(loadHistory);
  const [lastResult, setLastResult] = useState<{
    gameId: ArcadeGameId;
    correct: number;
    wrong: number;
    total: number;
    summary: string;
  } | null>(null);

  const recordResult = (gameId: ArcadeGameId, correct: number, wrong: number, total: number, summary: string) => {
    const entry: ArcadeHistoryEntry = {
      gameId,
      correct,
      wrong,
      total,
      playedAt: new Date().toISOString(),
    };
    const next = [entry, ...history];
    setHistory(next);
    saveHistory(next);
    setLastResult({ gameId, correct, wrong, total, summary });
  };

  const resetGame = () => setLastResult(null);

  const mood: MascotMood = useMemo(() => {
    if (!lastResult) return activeGame ? 'thinking' : 'idle';
    return lastResult.wrong === 0 ? 'celebrate' : 'happy';
  }, [lastResult, activeGame]);

  const activeMeta = GAME_META.find((g) => g.id === activeGame);

  const playCountByGame = useMemo(() => {
    const map = new Map<ArcadeGameId, { plays: number; best: number }>();
    for (const h of history) {
      const cur = map.get(h.gameId) ?? { plays: 0, best: 0 };
      const pct = h.total > 0 ? Math.round((h.correct / h.total) * 100) : 0;
      map.set(h.gameId, { plays: cur.plays + 1, best: Math.max(cur.best, pct) });
    }
    return map;
  }, [history]);

  if (!activeGame) {
    return (
      <div className="stack-lg ma-page">
        <section className="card stack-sm">
          <div className="row-between" style={{ gap: 12, flexWrap: 'wrap' }}>
            <div className="row" style={{ gap: 12, alignItems: 'center' }}>
              <PulsoAvatar mood="idle" size={48} />
              <div>
                <h1 style={{ margin: 0, fontSize: '1.35rem' }}>
                  醫學互動訓練場 Medical Arcade
                </h1>
                <p className="muted small" style={{ margin: '4px 0 0' }}>
                  7 種獨立互動機制。訓練紀錄保存於本機（共 <strong>{history.length}</strong> 回），<strong>不會污染正式模考分數與國考統計</strong>。
                </p>
              </div>
            </div>
            <button type="button" className="btn btn-sm" onClick={onOpenAtlas}>
              <Compass size={15} aria-hidden /> 前往人體知識地圖
            </button>
          </div>
        </section>

        <section className="ma2-arcade-grid" id="arcade-game-list">
          {GAME_META.map((g) => {
            const stat = playCountByGame.get(g.id);
            return (
              <article key={g.id} className="ma2-arcade-card" id={`arcade-card-${g.id}`}>
                <div className="row-between" style={{ gap: 8 }}>
                  <span className="ma2-arcade-icon" aria-hidden>{g.icon}</span>
                  <span className="badge badge-navy">{g.mechanic}</span>
                </div>
                <h2 style={{ margin: 0, fontSize: '1.05rem' }}>{g.title}</h2>
                <p className="small muted" style={{ margin: 0, flex: 1 }}>{g.goal}</p>
                <div className="small muted">
                  {stat ? `已遊玩 ${stat.plays} 回｜最佳 ${stat.best}%` : '尚未遊玩'}
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  id={`btn-start-${g.id}`}
                  onClick={() => {
                    setLastResult(null);
                    setActiveGame(g.id);
                  }}
                >
                  開始挑戰
                </button>
              </article>
            );
          })}
        </section>
      </div>
    );
  }

  return (
    <div className="stack-lg ma-page">
      <section className="card stack-sm">
        <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 10, alignItems: 'center' }}>
            <PulsoAvatar mood={mood} size={42} />
            <div>
              <h1 style={{ margin: 0, fontSize: '1.25rem' }}>
                {activeMeta?.icon} {activeMeta?.title}
              </h1>
              <div className="small muted">
                {activeMeta?.mechanic} ｜ 來源：{activeMeta?.sourceNote}
              </div>
            </div>
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" onClick={onOpenAtlas}>
              <Compass size={14} aria-hidden /> 回查知識地圖
            </button>
            <button
              type="button"
              className="btn btn-sm"
              id="btn-arcade-back"
              onClick={() => {
                setActiveGame(null);
                setLastResult(null);
              }}
            >
              <ArrowLeft size={14} aria-hidden /> 返回 7 種訓練
            </button>
          </div>
        </div>
      </section>

      {lastResult ? (
        <section className="card stack-md" id="arcade-result-panel">
          <div className="row" style={{ gap: 10, alignItems: 'center' }}>
            <Trophy size={26} color="#f59e0b" aria-hidden />
            <h2 style={{ margin: 0 }}>完成：{activeMeta?.title}</h2>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <span className="badge badge-ok">答對 {lastResult.correct} / {lastResult.total}</span>
            <span className={`badge ${lastResult.wrong > 0 ? 'badge-warn' : 'badge-ok'}`}>
              答錯 {lastResult.wrong} 題
            </span>
            <span className="badge badge-navy">獨立於正式模考計分</span>
          </div>
          <p style={{ margin: 0 }}>{lastResult.summary}</p>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary"
              id="btn-arcade-retry"
              onClick={resetGame}
            >
              <RotateCcw size={15} aria-hidden /> 再玩一次
            </button>
            <button type="button" className="btn" onClick={onOpenAtlas}>
              回知識地圖補強概念
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setActiveGame(null);
                setLastResult(null);
              }}
            >
              選擇其他訓練
            </button>
          </div>
        </section>
      ) : (
        <section className="card stack-md" id={`arcade-stage-${activeGame}`}>
          {activeGame === 'cell_sort' && (
            <CellSortGame onDone={(c, w, t, s) => recordResult('cell_sort', c, w, t, s)} />
          )}
          {activeGame === 'biochem_path' && (
            <BiochemPathGame onDone={(c, w, t, s) => recordResult('biochem_path', c, w, t, s)} />
          )}
          {activeGame === 'anatomy_locate' && (
            <AnatomyLocateGame onDone={(c, w, t, s) => recordResult('anatomy_locate', c, w, t, s)} />
          )}
          {activeGame === 'nerve_lesion' && (
            <NerveLesionGame onDone={(c, w, t, s) => recordResult('nerve_lesion', c, w, t, s)} />
          )}
          {activeGame === 'histo_sprint' && (
            <HistoSprintGame onDone={(c, w, t, s) => recordResult('histo_sprint', c, w, t, s)} />
          )}
          {activeGame === 'immune_sim' && (
            <ImmuneSimGame onDone={(c, w, t, s) => recordResult('immune_sim', c, w, t, s)} />
          )}
          {activeGame === 'clinical_case' && (
            <ClinicalCaseGame onDone={(c, w, t, s) => recordResult('clinical_case', c, w, t, s)} />
          )}
        </section>
      )}
    </div>
  );
};

/* ============================================================================
 * 1. Cell & Molecule Bucket Sorting Game
 * ============================================================================ */
const SORT_ITEMS = [
  { id: 'tap', label: 'TAP1 / TAP2', bucket: 'mhc1', note: '將胞質胜肽送入 ER 供 MHC Class I 裝載。' },
  { id: 'cd8', label: 'CD8+ T 細胞辨識', bucket: 'mhc1', note: 'MHC Class I 呈現內源抗原給 CD8+ Tc。' },
  { id: 'hladm', label: 'HLA-DM', bucket: 'mhc2', note: '協助移除 MHC Class II 上的 CLIP 片段。' },
  { id: 'cd74', label: 'Ii (CD74) / CLIP', bucket: 'mhc2', note: '保護 MHC Class II 胜肽結合溝免於提前結合內源胜肽。' },
  { id: 'nls', label: 'NLS（核定位訊號）', bucket: 'target', note: '經 Importin 引導蛋白進入細胞核。' },
  { id: 'srp', label: 'SRP（訊號辨識粒子）', bucket: 'target', note: '暫停轉譯並導引核糖體至 ER 膜。' },
] as const;

const BUCKETS = [
  { id: 'mhc1', title: 'MHC Class I 路徑' },
  { id: 'mhc2', title: 'MHC Class II 路徑' },
  { id: 'target', title: '蛋白質胞內定位' },
] as const;

const CellSortGame: React.FC<{ onDone: (c: number, w: number, t: number, s: string) => void }> = ({ onDone }) => {
  const [selectedId, setSelectedId] = useState<string>(SORT_ITEMS[0].id);
  const [placed, setPlaced] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState(false);

  const assign = (bucketId: string) => {
    if (!selectedId || checked) return;
    setPlaced((prev) => ({ ...prev, [selectedId]: bucketId }));
    const nextUnplaced = SORT_ITEMS.find((it) => it.id !== selectedId && !placed[it.id]);
    if (nextUnplaced) setSelectedId(nextUnplaced.id);
  };

  const allPlaced = SORT_ITEMS.every((it) => Boolean(placed[it.id]));
  const correctCount = SORT_ITEMS.filter((it) => placed[it.id] === it.bucket).length;
  const wrongCount = SORT_ITEMS.length - correctCount;

  return (
    <div className="stack-md">
      <p className="small muted" style={{ margin: 0 }}>
        先點選一個分子卡片，再點選上方目標分類桶完成歸類（支援鍵盤與觸控）。
      </p>

      {/* Unplaced pool */}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {SORT_ITEMS.filter((it) => !placed[it.id]).map((it) => (
          <button
            key={it.id}
            type="button"
            className={`btn btn-sm ${selectedId === it.id ? 'btn-primary' : ''}`}
            id={`sort-chip-${it.id}`}
            onClick={() => setSelectedId(it.id)}
          >
            {it.label}
          </button>
        ))}
      </div>

      {/* Buckets */}
      <div className="ma2-buckets">
        {BUCKETS.map((b) => {
          const items = SORT_ITEMS.filter((it) => placed[it.id] === b.id);
          return (
            <div key={b.id} className={`ma2-bucket ${!checked && selectedId ? 'is-active' : ''}`}>
              <button
                type="button"
                className="btn btn-sm"
                id={`sort-bucket-${b.id}`}
                style={{ width: '100%', marginBottom: 8, fontWeight: 700 }}
                disabled={checked}
                onClick={() => assign(b.id)}
              >
                放入：{b.title}
              </button>
              <div className="stack-xs">
                {items.map((it) => {
                  const ok = it.bucket === b.id;
                  return (
                    <div
                      key={it.id}
                      className={`ma2-step-chip ${checked ? (ok ? 'is-ok' : 'is-wrong') : ''}`}
                    >
                      <span className="small">{it.label}</span>
                      {!checked && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            const next = { ...placed };
                            delete next[it.id];
                            setPlaced(next);
                            setSelectedId(it.id);
                          }}
                        >
                          移出
                        </button>
                      )}
                      {checked && (
                        <span className="small">{ok ? '✓' : '✗'}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {checked && (
        <div className={wrongCount === 0 ? 'ma2-feedback-ok' : 'ma2-feedback-wrong'}>
          <strong>判分結果：答對 {correctCount}／答錯 {wrongCount}</strong>
          <ul className="small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {SORT_ITEMS.map((it) => (
              <li key={it.id}>
                <strong>{it.label}</strong>（{placed[it.id] === it.bucket ? '正確' : '錯誤'}）：{it.note}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {!checked ? (
          <button
            type="button"
            className="btn btn-primary"
            id="btn-sort-check"
            disabled={!allPlaced}
            onClick={() => setChecked(true)}
          >
            檢查分類結果（{Object.keys(placed).length} / {SORT_ITEMS.length}）
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            id="btn-sort-finish"
            onClick={() =>
              onDone(
                correctCount,
                wrongCount,
                SORT_ITEMS.length,
                `完成分子分類：正確 ${correctCount} 項、誤分 ${wrongCount} 項。TAP1/2 與 CD8 屬 MHC I，HLA-DM 與 Ii/CLIP 屬 MHC II，SRP/NLS 屬蛋白質胞內定位。`
              )
            }
          >
            儲存本回合結果
          </button>
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. Biochemistry Pathway Rebuilder
 * ============================================================================ */
const GLYCOLYSIS_CORRECT = [
  'Glucose → Glucose-6-P（Hexokinase / Glucokinase）',
  'Glucose-6-P → Fructose-6-P',
  'Fructose-6-P → Fructose-1,6-BP（PFK-1 限速步驟）',
  'G3P → 1,3-BPG（產生 NADH）',
  'PEP → Pyruvate（Pyruvate kinase 產生 ATP）',
];

const BiochemPathGame: React.FC<{ onDone: (c: number, w: number, t: number, s: string) => void }> = ({ onDone }) => {
  const [order, setOrder] = useState<string[]>([
    GLYCOLYSIS_CORRECT[2],
    GLYCOLYSIS_CORRECT[0],
    GLYCOLYSIS_CORRECT[4],
    GLYCOLYSIS_CORRECT[1],
    GLYCOLYSIS_CORRECT[3],
  ]);
  const [checked, setChecked] = useState(false);

  const move = (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= order.length || checked) return;
    const next = [...order];
    [next[idx], next[target]] = [next[target], next[idx]];
    setOrder(next);
  };

  const firstWrongIdx = order.findIndex((step, i) => step !== GLYCOLYSIS_CORRECT[i]);
  const correctPositions = order.filter((step, i) => step === GLYCOLYSIS_CORRECT[i]).length;
  const wrongPositions = order.length - correctPositions;

  return (
    <div className="stack-md">
      <p className="small muted" style={{ margin: 0 }}>
        使用「上移／下移」排出糖解作用（Glycolysis）由前到後的正確順序。檢查後將標示<strong>第一個錯誤連結</strong>。
      </p>
      <div className="stack-xs">
        {order.map((step, i) => {
          const isOk = step === GLYCOLYSIS_CORRECT[i];
          return (
            <div
              key={step}
              className={`ma2-step-chip ${checked ? (isOk ? 'is-ok' : 'is-wrong') : ''}`}
            >
              <span className="small">
                <strong>#{i + 1}</strong> {step}
                {checked && i === firstWrongIdx && <span className="badge badge-warn" style={{ marginLeft: 6 }}>第一個錯誤連結</span>}
              </span>
              {!checked && (
                <div className="row" style={{ gap: 4 }}>
                  <button type="button" className="btn btn-sm" onClick={() => move(i, -1)} disabled={i === 0} aria-label="上移">↑</button>
                  <button type="button" className="btn btn-sm" onClick={() => move(i, 1)} disabled={i === order.length - 1} aria-label="下移">↓</button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {checked && (
        <div className={firstWrongIdx === -1 ? 'ma2-feedback-ok' : 'ma2-feedback-wrong'}>
          {firstWrongIdx === -1
            ? '完全正確！糖解作用 5 個關鍵步驟排序正確無誤。'
            : `第 ${firstWrongIdx + 1} 個位置為第一個錯誤連結，正確應為：${GLYCOLYSIS_CORRECT[firstWrongIdx]}`}
        </div>
      )}

      <div className="row" style={{ gap: 8 }}>
        {!checked ? (
          <button type="button" className="btn btn-primary" id="btn-path-check" onClick={() => setChecked(true)}>
            檢查路徑順序
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            id="btn-path-finish"
            onClick={() =>
              onDone(
                correctPositions,
                wrongPositions,
                order.length,
                `糖解路徑檢查完成：位置正確 ${correctPositions} / ${order.length}，錯誤 ${wrongPositions}。核心調控酶為 PFK-1（不可逆限速步驟）。`
              )
            }
          >
            儲存本回合結果
          </button>
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. Interactive SVG Anatomy Hotspot Locator
 * ============================================================================ */
const ANAT_TARGETS = [
  { id: 'axillary', prompt: '請點選可能因「肱骨外科頸骨折」受損的神經區域（Axillary nerve / 三角肌外展）', cx: 88, cy: 78, note: '腋神經（C5–C6）繞行肱骨外科頸，支配三角肌（外展 15–90°）。' },
  { id: 'radial', prompt: '請點選可能因「肱骨中段骨折」受損的神經區域（Radial nerve / 垂腕）', cx: 120, cy: 145, note: '橈神經行經橈神經溝，受傷造成伸腕無力（Wrist drop）。' },
  { id: 'median', prompt: '請點選經過「腕隧道」的正中神經區域（Median nerve / 大魚際肌）', cx: 186, cy: 232, note: '正中神經於腕隧道受壓會影響大魚際肌與橈側 3.5 指感覺。' },
] as const;

const AnatomyLocateGame: React.FC<{ onDone: (c: number, w: number, t: number, s: string) => void }> = ({ onDone }) => {
  const [step, setStep] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [correct, setCorrect] = useState(0);
  const [wrong, setWrong] = useState(0);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const cur = ANAT_TARGETS[step];

  const handlePick = (id: string) => {
    if (feedback) return;
    const ok = id === cur.id;
    if (ok) setCorrect((c) => c + 1);
    else setWrong((w) => w + 1);
    setFeedback({
      ok,
      text: `${ok ? '命中目標！' : '位置有誤。'}${cur.note}`,
    });
  };

  const next = () => {
    if (step + 1 >= ANAT_TARGETS.length) {
      onDone(
        correct,
        wrong,
        ANAT_TARGETS.length,
        `上肢解剖定位完成：命中 ${correct} / ${ANAT_TARGETS.length} 題，誤選 ${wrong} 題。建議搭配 3D 解剖圖譜對照真實骨性標記。`
      );
    } else {
      setStep((s) => s + 1);
      setFeedback(null);
    }
  };

  return (
    <div className="stack-md">
      <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
        <span className="badge badge-navy">第 {step + 1} / {ANAT_TARGETS.length} 題 ｜ 教學示意圖</span>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="btn btn-sm" onClick={() => setZoom((z) => (z === 1 ? 1.25 : 1))}>
            {zoom === 1 ? '放大 1.25×' : '恢復 1×'}
          </button>
        </div>
      </div>
      <p style={{ margin: 0, fontWeight: 600 }}>{cur.prompt}</p>

      <div style={{ overflow: 'auto', textAlign: 'center', background: 'var(--bg-canvas)', borderRadius: 12, padding: 12, border: '1px solid var(--border-subtle)' }}>
        <svg
          viewBox="0 0 260 280"
          style={{ width: `${Math.round(250 * zoom)}px`, maxWidth: '100%', height: 'auto', transition: 'width 0.2s ease' }}
          role="img"
          aria-label="上肢三大周圍神經教學示意圖"
        >
          {/* Stylized upper limb bone/silhouette */}
          <path
            d="M72 48 Q95 36 112 64 L148 164 L208 242 Q216 254 202 260 L182 252 L126 178 L80 96 Z"
            fill="rgba(17,100,102,0.12)"
            stroke="rgba(17,100,102,0.5)"
            strokeWidth="2.5"
          />
          {ANAT_TARGETS.map((t) => (
            <g
              key={t.id}
              className="ma2-hotspot"
              role="button"
              tabIndex={0}
              aria-label={`熱區 ${t.id}`}
              id={`anat-spot-${t.id}`}
              onClick={() => handlePick(t.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handlePick(t.id);
                }
              }}
            >
              <circle
                cx={t.cx}
                cy={t.cy}
                r="16"
                fill={
                  feedback && t.id === cur.id
                    ? '#16a34a'
                    : '#0284c7'
                }
                stroke="#fff"
                strokeWidth="3"
                className="ma2-hotspot-dot"
              />
              <text x={t.cx} y={t.cy + 4} textAnchor="middle" fill="#fff" fontSize="11" fontWeight="700">
                ?
              </text>
            </g>
          ))}
        </svg>
      </div>

      {feedback && (
        <div className={feedback.ok ? 'ma2-feedback-ok' : 'ma2-feedback-wrong'}>
          {feedback.text}
        </div>
      )}

      {feedback && (
        <button type="button" className="btn btn-primary" id="btn-anat-next" onClick={next}>
          {step + 1 >= ANAT_TARGETS.length ? '查看結算結果' : '下一題'}
        </button>
      )}
    </div>
  );
};

/* ============================================================================
 * 4. Nerve Lesion Multi-stage Deduction
 * ============================================================================ */
const NERVE_STAGES = [
  {
    q: '階段 1：患者「腋下長期使用拐杖」後無法伸腕（Wrist drop），最可能受損的是哪一條神經？',
    options: ['橈神經 Radial nerve', '尺神經 Ulnar nerve', '肌皮神經 Musculocutaneous nerve'],
    answer: 0,
    note: '腋下壓迫可影響橈神經後索分支，造成伸肌群麻痺。',
  },
  {
    q: '階段 2：若確認為尺神經於「內上髁」受損，下列哪組動作／現象最典型？',
    options: ['大魚際肌萎縮', '手指內收與外展無力（骨間肌受影響）', '無法屈肘'],
    answer: 1,
    note: '尺神經支配大部分手部骨間肌，損傷影響 PAD/DAB。',
  },
];

const NerveLesionGame: React.FC<{ onDone: (c: number, w: number, t: number, s: string) => void }> = ({ onDone }) => (
  <MultiStageQuiz
    stages={NERVE_STAGES}
    summaryPrefix="神經損傷推理完成"
    onDone={onDone}
  />
);

/* ============================================================================
 * 5. Histology Sprint (Timed 15s / Untimed toggle + Original SVG Schematic)
 * ============================================================================ */
const HISTO_ITEMS = [
  {
    q: '觀察教學示意圖：單層扁平細胞緊密排列，細胞核扁長突出管腔（非真實切片），最符合？',
    svgType: 'squamous' as const,
    options: ['Simple squamous epithelium（單層扁平上皮）', 'Pseudostratified ciliated columnar epithelium', 'Dense regular connective tissue'],
    answer: 0,
    note: '單層扁平上皮利於擴散，見於肺泡壁與血管內皮。',
  },
  {
    q: '觀察教學示意圖：平行緻密排列之膠原纖維束，夾雜細長纖維細胞核（非真實切片），最符合？',
    svgType: 'dense' as const,
    options: ['Simple cuboidal epithelium', 'Dense regular connective tissue（緻密規則結締組織）', 'Hyaline cartilage'],
    answer: 1,
    note: '緻密規則結締組織抵抗單方向拉力，典型代表為肌腱與韌帶。',
  },
];

const HistoSprintGame: React.FC<{ onDone: (c: number, w: number, t: number, s: string) => void }> = ({ onDone }) => {
  const [timed, setTimed] = useState(true);
  const [secLeft, setSecLeft] = useState(15);
  const [idx, setIdx] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [wrong, setWrong] = useState(0);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!timed || feedback || secLeft <= 0) return;
    const id = window.setTimeout(() => setSecLeft((s) => s - 1), 1000);
    return () => window.clearTimeout(id);
  }, [timed, feedback, secLeft]);

  const cur = HISTO_ITEMS[idx];
  const pick = (optIdx: number) => {
    if (feedback) return;
    const ok = optIdx === cur.answer;
    if (ok) setCorrect((c) => c + 1);
    else setWrong((w) => w + 1);
    setFeedback({ ok, text: `${ok ? '判讀正確！' : '判讀錯誤。'}${cur.note}` });
  };

  const next = () => {
    if (idx + 1 >= HISTO_ITEMS.length) {
      onDone(
        correct,
        wrong,
        HISTO_ITEMS.length,
        `組織學快判完成：正確 ${correct} / ${HISTO_ITEMS.length}，錯誤 ${wrong}。正式真實切片辨識請至「實驗與跑台」。`
      );
    } else {
      setIdx((i) => i + 1);
      setFeedback(null);
      setSecLeft(15);
    }
  };

  return (
    <div className="stack-md">
      <div className="row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
        <span className="badge badge-navy">教學示意圖（非真實切片）｜ 第 {idx + 1}/{HISTO_ITEMS.length} 題</span>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="btn btn-sm" onClick={() => setTimed((t) => !t)}>
            <Timer size={14} aria-hidden /> {timed ? `限時：${secLeft}s（切為不限時）` : '不限時（切為 15s）'}
          </button>
        </div>
      </div>
      <div style={{ background: '#fdf2f8', border: '1px solid #f9a8d4', borderRadius: 12, padding: 14, textAlign: 'center' }}>
        <svg viewBox="0 0 280 110" style={{ width: '100%', maxWidth: 320, height: 'auto' }} role="img" aria-label="組織形態教學示意圖">
          {cur.svgType === 'squamous' ? (
            <>
              <line x1="16" y1="78" x2="264" y2="78" stroke="#be185d" strokeWidth="3" />
              {[40, 100, 160, 220].map((x) => (
                <g key={x}>
                  <path d={`M${x - 28} 76 Q${x} 54 ${x + 28} 76`} fill="#fbcfe8" stroke="#9d174d" strokeWidth="2" />
                  <ellipse cx={x} cy="69" rx="10" ry="3.5" fill="#4c1d95" />
                </g>
              ))}
            </>
          ) : (
            <>
              {[22, 42, 62, 82].map((y) => (
                <path key={y} d={`M14 ${y} Q90 ${y - 6} 160 ${y} T266 ${y}`} fill="none" stroke="#db2777" strokeWidth="10" opacity="0.65" />
              ))}
              {[70, 145, 215].map((x, i) => (
                <ellipse key={x} cx={x} cy={32 + i * 20} rx="12" ry="2.8" fill="#312e81" />
              ))}
            </>
          )}
        </svg>
      </div>
      <p style={{ margin: 0, fontWeight: 600 }}>{cur.q}</p>
      <div className="stack-xs">
        {cur.options.map((opt, i) => (
          <button
            key={opt}
            type="button"
            className="btn"
            style={{ justifyContent: 'flex-start', textAlign: 'left' }}
            id={`histo-opt-${i}`}
            disabled={Boolean(feedback)}
            onClick={() => pick(i)}
          >
            {String.fromCharCode(65 + i)}. {opt}
          </button>
        ))}
      </div>
      {feedback && (
        <div className={feedback.ok ? 'ma2-feedback-ok' : 'ma2-feedback-wrong'}>
          {feedback.text}
        </div>
      )}
      {feedback && (
        <button type="button" className="btn btn-primary" id="btn-histo-next" onClick={next}>
          {idx + 1 >= HISTO_ITEMS.length ? '查看結算結果' : '下一題'}
        </button>
      )}
    </div>
  );
};

/* ============================================================================
 * 6. Immune Reaction Cascade Simulator
 * ============================================================================ */
const IMMUNE_STAGES = [
  {
    q: '節點 1：APC 吞噬外源性細菌蛋白後，哪一個分子負責保護 MHC Class II 的結合溝避免提前裝載內源胜肽？',
    options: ['TAP1/TAP2', 'Invariant chain Ii（CD74）→ CLIP', 'Perforin'],
    answer: 1,
    note: 'Ii（CD74）於 ER 佔據 MHC II 結合溝，經切割後留下 CLIP。',
  },
  {
    q: '節點 2：在酸化的內體／溶小體融合囊泡中，哪個分子催化移除 CLIP 並裝載外源胜肽？',
    options: ['HLA-DM', 'CD8', 'MHC Class I alpha chain'],
    answer: 0,
    note: 'HLA-DM 促成 CLIP 置換為高親和力的外源抗原胜肽。',
  },
];

const ImmuneSimGame: React.FC<{ onDone: (c: number, w: number, t: number, s: string) => void }> = ({ onDone }) => (
  <MultiStageQuiz
    stages={IMMUNE_STAGES}
    summaryPrefix="免疫反應模擬完成"
    onDone={onDone}
  />
);

/* ============================================================================
 * 7. Clinical Case Reasoning Walkthrough
 * ============================================================================ */
const CLINICAL_STAGES = [
  {
    q: '【虛構教學病例】階段 1：病史採集 — 62 歲男性爬樓梯時出現胸骨後悶痛，休息 5 分鐘緩解。首要假設為？',
    options: ['穩定型心絞痛（Stable angina）', '急性單純性鼻竇炎', '腕隧道症候群'],
    answer: 0,
    note: '勞力誘發、休息緩解之胸骨後悶痛高度提示心肌缺血（穩定型心絞痛）。',
  },
  {
    q: '階段 2：初步處置與檢驗選擇 — 若症狀持續超過 20 分鐘且冒冷汗，下列何者為最優先檢查？',
    options: ['12 導程心電圖（ECG）與 Troponin', '手腕 X 光', '腦脊髓液穿刺'],
    answer: 0,
    note: '需立即排除急性冠心症（ACS），優先執行 12 導程 ECG 與心肌旋轉蛋白檢驗。',
  },
];

const ClinicalCaseGame: React.FC<{ onDone: (c: number, w: number, t: number, s: string) => void }> = ({ onDone }) => (
  <MultiStageQuiz
    stages={CLINICAL_STAGES}
    summaryPrefix="臨床情境推理完成"
    onDone={onDone}
  />
);

/* Shared helper for multi-stage interactive deduction games */
const MultiStageQuiz: React.FC<{
  stages: Array<{ q: string; options: string[]; answer: number; note: string }>;
  summaryPrefix: string;
  onDone: (c: number, w: number, t: number, s: string) => void;
}> = ({ stages, summaryPrefix, onDone }) => {
  const [step, setStep] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [wrong, setWrong] = useState(0);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const cur = stages[step];
  const pick = (i: number) => {
    if (feedback) return;
    const ok = i === cur.answer;
    if (ok) setCorrect((c) => c + 1);
    else setWrong((w) => w + 1);
    setFeedback({
      ok,
      text: `${ok ? '推理正確！' : '推理有落差。'}${cur.note}`,
    });
  };

  const next = () => {
    if (step + 1 >= stages.length) {
      onDone(
        correct,
        wrong,
        stages.length,
        `${summaryPrefix}：答對 ${correct} / ${stages.length}，答錯 ${wrong}。建議回查知識地圖並搭配延遲複習。`
      );
    } else {
      setStep((s) => s + 1);
      setFeedback(null);
    }
  };

  return (
    <div className="stack-md">
      <div className="row" style={{ gap: 6 }}>
        {stages.map((_, i) => (
          <span key={i} className={`badge ${i === step ? 'badge-navy' : i < step ? 'badge-ok' : ''}`}>
            {i < step ? '✓ ' : ''}步驟 {i + 1}
          </span>
        ))}
      </div>
      <p style={{ margin: 0, fontWeight: 600 }}>{cur.q}</p>
      <div className="stack-xs">
        {cur.options.map((opt, i) => (
          <button
            key={opt}
            type="button"
            className="btn"
            style={{ justifyContent: 'flex-start', textAlign: 'left' }}
            id={`stage-opt-${i}`}
            disabled={Boolean(feedback)}
            onClick={() => pick(i)}
          >
            {String.fromCharCode(65 + i)}. {opt}
          </button>
        ))}
      </div>
      {feedback && (
        <div className={feedback.ok ? 'ma2-feedback-ok' : 'ma2-feedback-wrong'} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {feedback.ok ? <CheckCircle2 size={18} color="#16a34a" aria-hidden /> : <XCircle size={18} color="#dc2626" aria-hidden />}
          <span>{feedback.text}</span>
        </div>
      )}
      {feedback && (
        <button type="button" className="btn btn-primary" id="btn-stage-next" onClick={next}>
          {step + 1 >= stages.length ? '查看結算結果' : '下一步'}
        </button>
      )}
    </div>
  );
};
