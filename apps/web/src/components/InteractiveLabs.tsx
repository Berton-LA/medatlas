import {Stage13} from './Stage13'
import React, { useEffect, useState } from 'react';
import {
  Box,
  RotateCcw,
  Microscope,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { RealAnatomy3DAtlas } from './RealAnatomy3DAtlas';
import { MhcAnatomyUnit } from './MhcAnatomyUnit';

const ClinicalLab=React.lazy(()=>import('./ClinicalLab'))
interface Props {
  initialTab?: 'clinical' | 'mus' | 'int' | 'immuno';
  onReturnToOrigin?: () => void;
  returnLabel?: string;
}

interface MhcStep {
  id: string;
  pathway: 'MHC_I' | 'MHC_II';
  stepNum: number;
  organelle: string;
  title: string;
  detail: string;
  predictPrompt?: string;
  predictOptions?: { id: string; label: string; isCorrect: boolean; feedback: string }[];
}

const MHC_STEPS: MhcStep[] = [
  {
    id: 'mhc1_1',
    pathway: 'MHC_I',
    stepNum: 1,
    organelle: '胞質（Cytosol）',
    title: '內生性抗原由 Proteasome 降解',
    detail: '病毒蛋白或細胞內異常蛋白經泛素標記後，於胞質由免疫蛋白酶體（Immunoproteasome）切為 8–10 個胺基酸胜肽。',
    predictPrompt: '【暫停預測下一步】降解後的胞質胜肽需要透過哪一個轉運蛋白進入內質網（ER）？',
    predictOptions: [
      { id: 'tap', label: 'TAP1 / TAP2 轉運蛋白（消耗 ATP）', isCorrect: true, feedback: '正確！TAP 將胞質胜肽送入 ER 腔室，TAP 缺陷會導致 Bare Lymphocyte Syndrome Type I。' },
      { id: 'hladm', label: 'HLA-DM', isCorrect: false, feedback: '錯誤：HLA-DM 位於 MHC Class II 路徑的酸性內體，負責置換 CLIP。請回顧 MHC I 進入 ER 的轉運步驟。' },
      { id: 'clip', label: 'Invariant chain (Ii)', isCorrect: false, feedback: '錯誤：Ii 鏈只結合 MHC Class II 以防止其在 ER 內誤抓內生性胜肽。' },
    ],
  },
  {
    id: 'mhc1_2',
    pathway: 'MHC_I',
    stepNum: 2,
    organelle: '粗糙內質網（RER）',
    title: 'TAP 轉運並透過 Tapasin 載入 MHC Class I',
    detail: 'ER 內的 MHC Class I（α 鏈 + β2-microglobulin）由 Calnexin / Calreticulin / Tapasin 協助裝載 8–10 aa 胜肽。',
    predictPrompt: '【暫停預測下一步】裝載完成之 MHC Class I 複合物送至細胞表面後，會呈現給哪一類 T 細胞？',
    predictOptions: [
      { id: 'cd8', label: 'CD8+ 毒殺型 T 細胞（Cytotoxic T cell）', isCorrect: true, feedback: '正確！記憶法則 1 × 8 = 8（MHC I → CD8+ T cell），所有有核細胞皆表現 MHC I。' },
      { id: 'cd4', label: 'CD4+ 輔助型 T 細胞', isCorrect: false, feedback: '錯誤：CD4+ 辨識的是 MHC Class II（2 × 4 = 8）。' },
    ],
  },
  {
    id: 'mhc2_1',
    pathway: 'MHC_II',
    stepNum: 1,
    organelle: '內質網（RER）',
    title: 'MHC Class II 與 Invariant chain (Ii) 結合',
    detail: '在專業 APC（樹突細胞、巨噬細胞、B 細胞）之 ER 中，MHC II（α + β 鏈）先與 Ii 鏈結合以堵住胜肽凹槽，避免在 ER 誤抓內生性胜肽。',
    predictPrompt: '【暫停預測下一步】當 MHC II–Ii 囊泡與含外源細菌抗原的酸性內體融合後，Ii 鏈被蛋白酶降解，會在凹槽留下一段占位短肽，稱為什麼？',
    predictOptions: [
      { id: 'clip', label: 'CLIP（Class II-associated invariant chain peptide）', isCorrect: true, feedback: '正確！CLIP 持續占住凹槽直到 HLA-DM 催化交換。' },
      { id: 'b2m', label: 'β2-microglobulin', isCorrect: false, feedback: '錯誤：β2-microglobulin 是 MHC Class I 的結構輕鏈。' },
    ],
  },
  {
    id: 'mhc2_2',
    pathway: 'MHC_II',
    stepNum: 2,
    organelle: 'MIIC 酸性內體／溶體',
    title: 'HLA-DM 催化移除 CLIP 並換上外源胜肽（115-2 醫學二 #19 核心）',
    detail: 'HLA-DM 催化 CLIP 脫離，使外源性 13–25 aa 胜肽結合至開放式兩端的 MHC Class II 凹槽，再送往細胞膜呈現給 CD4+ T 細胞。',
    predictPrompt: '【暫停預測下一步】若某先天免疫缺陷病患缺少 HLA-DM 功能，其 APC 表面 MHC Class II 凹槽會卡滿哪種片段？',
    predictOptions: [
      { id: 'clip_stuck', label: '卡滿 CLIP，無法有效呈現外源抗原給 CD4+ T 細胞', isCorrect: true, feedback: '正確！缺乏 HLA-DM 催化置換時，CLIP 無法釋放，導致外源抗原呈現受阻。' },
      { id: 'viral', label: '改呈現大量胞質病毒蛋白給 CD8+ T 細胞', isCorrect: false, feedback: '錯誤：胞質病毒蛋白由 MHC I 路徑處理，與 HLA-DM 缺失不同。' },
    ],
  },
];

export const InteractiveLabs: React.FC<Props> = ({
  initialTab = 'mus',
  onReturnToOrigin,
  returnLabel,
}) => {
  const [labTab, setLabTab] = useState<'clinical' | 'mus' | 'int' | 'immuno' | 'stage13'>(initialTab);
  useEffect(() => {
    setLabTab(initialTab);
  }, [initialTab]);

  // INT Planes & Histology state
  const [intPlane, setIntPlane] = useState<'axial' | 'sagittal' | 'coronal'>('axial');
  const [histoMag, setHistoMag] = useState<4 | 10 | 40>(10);
  const [histoHideLabels, setHistoHideLabels] = useState(false);

  // Immuno MHC interactive prediction state
  const [mhcPathway, setMhcPathway] = useState<'MHC_I' | 'MHC_II'>('MHC_II');
  const [mhcStepIdx, setMhcStepIdx] = useState(0);
  const [mhcPredictionFeedback, setMhcPredictionFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const currentMhcSteps = MHC_STEPS.filter((s) => s.pathway === mhcPathway);
  const currentMhcStep = currentMhcSteps[mhcStepIdx] ?? currentMhcSteps[0];

  return (
    <div className="stack-lg">
      {/* Lab Subject Switcher */}
      <div className="card row-between">
        <div className="row" style={{ gap: 8, flexWrap:'wrap' }}>
          <button
            className={`btn btn-sm ${labTab === 'mus' ? 'btn-primary' : ''}`}
            onClick={() => setLabTab('mus')}
          >
            <Box size={15} /> 3D 解剖圖譜｜全身八區真實模型（BodyParts3D 4.0）
          </button>
          <button className={labTab==='clinical'?'btn btn-sm btn-primary':'btn btn-sm'} onClick={()=>setLabTab('clinical')}>GNM 頭模 · 上肢 · 腦神經跑台</button>
          <button className={labTab==='stage13'?'btn btn-sm btn-primary':'btn btn-sm'} onClick={()=>setLabTab('stage13')}>全身跑台與神經損傷</button>
          <button
            className={`btn btn-sm ${labTab === 'int' ? 'btn-primary' : ''}`}
            onClick={() => setLabTab('int')}
          >
            <Microscope size={15} /> INT｜解剖切面與組織切片
          </button>
          <button
            className={`btn btn-sm ${labTab === 'immuno' ? 'btn-primary' : ''}`}
            onClick={() => setLabTab('immuno')}
          >
            <ShieldCheck size={15} /> 微免｜MHC I / II 互動預測機轉
          </button>
        </div>
        <span className="badge">延伸練習 · 病理</span>
      </div>

      {/* ================= REAL 3D MUS LAB ================= */}
      {labTab === 'mus' && <RealAnatomy3DAtlas />}
      {labTab==='clinical'&&<React.Suspense fallback={<p>載入區段教學…</p>}><ClinicalLab initial={new URLSearchParams(location.search).get('unit')==='BMUS'?'BMUS':new URLSearchParams(location.search).get('unit')==='ANAT_LAB'?'ANAT_LAB':'BNEU'}/></React.Suspense>}
      {labTab === 'stage13' && <Stage13 />}

      {/* ================= INT LAB ================= */}
      {labTab === 'int' && (
        <div className="grid-2">
          {/* Anatomical Planes */}
          <section className="card stack-md">
            <h3 className="section-title" style={{ margin: 0 }}>
              INT 解剖三切面空間判讀（連動 M123 人導 #1）
            </h3>
            <div className="row" style={{ gap: 6 }}>
              <button
                className={`btn btn-sm ${intPlane === 'axial' ? 'btn-primary' : ''}`}
                onClick={() => setIntPlane('axial')}
              >
                Axial / Transverse（水平）
              </button>
              <button
                className={`btn btn-sm ${intPlane === 'sagittal' ? 'btn-primary' : ''}`}
                onClick={() => setIntPlane('sagittal')}
              >
                Sagittal（矢狀）
              </button>
              <button
                className={`btn btn-sm ${intPlane === 'coronal' ? 'btn-primary' : ''}`}
                onClick={() => setIntPlane('coronal')}
              >
                Coronal / Frontal（冠狀）
              </button>
            </div>

            <div className="card-subtle stack-sm">
              {intPlane === 'axial' && (
                <>
                  <strong>Axial / Transverse Plane（水平面／橫切面）</strong>
                  <p className="small" style={{ margin: 0 }}>
                    將人體劃分為<strong>上（Superior）與下（Inferior）</strong>。臨床 CT/MRI 慣例為「由足側往頭側仰視」，因此畫面<strong>左側＝病人右側（肝臟）</strong>、上方＝腹側（Anterior）、下方＝背側（Posterior）。
                  </p>
                </>
              )}
              {intPlane === 'sagittal' && (
                <>
                  <strong>Sagittal Plane（矢狀面）</strong>
                  <p className="small" style={{ margin: 0 }}>
                    將人體劃分為<strong>左（Left）與右（Right）</strong>。通過正中線者為 Midsagittal（正中矢狀面），最常用於觀察腦幹、胼胝體、脊髓與骨盆正中結構。
                  </p>
                </>
              )}
              {intPlane === 'coronal' && (
                <>
                  <strong>Coronal / Frontal Plane（冠狀面）</strong>
                  <p className="small" style={{ margin: 0 }}>
                    將人體劃分為<strong>前（Anterior）與後（Posterior）</strong>，常用於評估鼻竇、肺門、腎臟雙側對稱性與肩關節旋轉肌袖冠狀走向。
                  </p>
                </>
              )}
            </div>
          </section>

          {/* Histology Multi-magnification Viewer */}
          <section className="card stack-md">
            <div className="row-between">
              <h3 className="section-title" style={{ margin: 0 }}>
                組織切片放大辨識（測試示意切片）
              </h3>
              <div className="row" style={{ gap: 6 }}>
                <button
                  className={`btn btn-sm ${histoMag === 4 ? 'btn-active' : ''}`}
                  onClick={() => setHistoMag(4)}
                >
                  <ZoomOut size={13} /> 4×
                </button>
                <button
                  className={`btn btn-sm ${histoMag === 10 ? 'btn-active' : ''}`}
                  onClick={() => setHistoMag(10)}
                >
                  10×
                </button>
                <button
                  className={`btn btn-sm ${histoMag === 40 ? 'btn-active' : ''}`}
                  onClick={() => setHistoMag(40)}
                >
                  <ZoomIn size={13} /> 40×
                </button>
                <button className="btn btn-sm" onClick={() => setHistoHideLabels((v) => !v)}>
                  {histoHideLabels ? '顯示標註' : '遮蔽跑台'}
                </button>
              </div>
            </div>

            <div
              style={{
                height: 220,
                borderRadius: 10,
                border: '1px solid var(--border-strong)',
                background: '#f8edf4',
                overflow: 'hidden',
                display: 'grid',
                placeItems: 'center',
                position: 'relative',
              }}
            >
              <svg
                viewBox="0 0 360 180"
                style={{
                  width: '100%',
                  height: '100%',
                  transform: `scale(${histoMag === 4 ? 1 : histoMag === 10 ? 1.45 : 2.15})`,
                  transition: 'transform 0.25s ease',
                }}
              >
                {/* Stylized H&E Pseudostratified ciliated columnar epithelium schematic */}
                <rect x="0" y="128" width="360" height="52" fill="#f3c5d8" />
                <line x1="0" y1="128" x2="360" y2="128" stroke="#8e3b6e" strokeWidth="3" />
                {[30, 75, 120, 165, 210, 255, 300, 340].map((x, idx) => (
                  <g key={x}>
                    <rect x={x - 16} y="56" width="32" height="72" fill="#e9a9c8" stroke="#9d4b7c" />
                    <ellipse cx={x} cy={idx % 2 === 0 ? 86 : 110} rx="7" ry="11" fill="#4b296b" />
                    <line x1={x - 8} y1="42" x2={x - 8} y2="56" stroke="#7d3b63" strokeWidth="1.5" />
                    <line x1={x} y1="40" x2={x} y2="56" stroke="#7d3b63" strokeWidth="1.5" />
                    <line x1={x + 8} y1="42" x2={x + 8} y2="56" stroke="#7d3b63" strokeWidth="1.5" />
                  </g>
                ))}
              </svg>
              {!histoHideLabels && (
                <div
                  className="badge badge-navy"
                  style={{ position: 'absolute', bottom: 10, left: 10 }}
                >
                  H&E 染色 · 偽複層柱狀纖毛上皮（所有細胞皆接觸基底膜）· {histoMag}×
                </div>
              )}
            </div>
            <span className="small muted">
              提示：日後授權匯入真實實驗課切片圖後，同一檢視器將直接載入高解析影像供跑台抽考。
            </span>
          </section>
        </div>
      )}

      {/* ================= IMMUNO MHC LAB ================= */}
      {labTab === 'immuno' && currentMhcStep && (
        <div className="stack-md">
          <MhcAnatomyUnit onReturnToOrigin={onReturnToOrigin} returnLabel={returnLabel} />

          <div className="card row-between">
            <div className="row" style={{ gap: 8 }}>
              <button
                className={`btn btn-sm ${mhcPathway === 'MHC_I' ? 'btn-primary' : ''}`}
                onClick={() => {
                  setMhcPathway('MHC_I');
                  setMhcStepIdx(0);
                  setMhcPredictionFeedback(null);
                }}
              >
                MHC Class I（胞內路徑 → CD8+）
              </button>
              <button
                className={`btn btn-sm ${mhcPathway === 'MHC_II' ? 'btn-primary' : ''}`}
                onClick={() => {
                  setMhcPathway('MHC_II');
                  setMhcStepIdx(0);
                  setMhcPredictionFeedback(null);
                }}
              >
                MHC Class II（外源路徑 → CD4+ · 含 115-2 #19）
              </button>
            </div>
            <button
              className="btn btn-sm"
              onClick={() => {
                setMhcStepIdx(0);
                setMhcPredictionFeedback(null);
              }}
            >
              <RotateCcw size={14} /> 重頭推演
            </button>
          </div>

          <div className="grid-2">
            {/* Interactive Stepper & Mid-Pathway Prediction */}
            <section className="card stack-md">
              <div className="row-between">
                <span className="badge badge-navy">
                  步驟 {currentMhcStep.stepNum} / {currentMhcSteps.length} · 胞器：{currentMhcStep.organelle}
                </span>
                <span className="small muted">中途暫停預測模式</span>
              </div>

              <h3 className="section-title" style={{ margin: 0 }}>
                {currentMhcStep.title}
              </h3>
              <p style={{ margin: 0 }}>{currentMhcStep.detail}</p>

              {currentMhcStep.predictPrompt && currentMhcStep.predictOptions && (
                <div className="card-subtle stack-sm">
                  <strong>{currentMhcStep.predictPrompt}</strong>
                  <div className="stack-sm">
                    {currentMhcStep.predictOptions.map((opt) => (
                      <button
                        key={opt.id}
                        className="option-btn"
                        onClick={() => {
                          setMhcPredictionFeedback({ ok: opt.isCorrect, text: opt.feedback });
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {mhcPredictionFeedback && (
                <div
                  className={`notice-banner ${mhcPredictionFeedback.ok ? '' : 'notice-warn'}`}
                >
                  <div className="row-between">
                    <span>
                      {mhcPredictionFeedback.ok ? (
                        <CheckCircle2 size={15} style={{ verticalAlign: 'middle' }} />
                      ) : (
                        <XCircle size={15} style={{ verticalAlign: 'middle' }} />
                      )}{' '}
                      {mhcPredictionFeedback.text}
                    </span>
                    {mhcPredictionFeedback.ok && mhcStepIdx + 1 < currentMhcSteps.length && (
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => {
                          setMhcStepIdx((i) => i + 1);
                          setMhcPredictionFeedback(null);
                        }}
                      >
                        進入下一步 →
                      </button>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* Side-by-Side Comparison Matrix */}
            <section className="card stack-sm">
              <h3 className="section-title" style={{ margin: 0 }}>
                MHC Class I vs Class II 考點速查比較表
              </h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>比較項目</th>
                      <th>MHC Class I</th>
                      <th>MHC Class II</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td><strong>表現細胞</strong></td>
                      <td>所有有核細胞（不含 RBC）</td>
                      <td>專業 APC（DC、巨噬、B 細胞）</td>
                    </tr>
                    <tr>
                      <td><strong>抗原來源</strong></td>
                      <td>胞內（病毒、腫瘤）</td>
                      <td>胞外吞噬（細菌、外源蛋白）</td>
                    </tr>
                    <tr>
                      <td><strong>關鍵裝載分子</strong></td>
                      <td>Proteasome → TAP1/2 → Tapasin</td>
                      <td>ER+Ii → 酸性內體 CLIP → <strong>HLA-DM</strong></td>
                    </tr>
                    <tr>
                      <td><strong>胜肽長度</strong></td>
                      <td>8–10 aa（兩端封閉）</td>
                      <td>13–25 aa（兩端開放）</td>
                    </tr>
                    <tr>
                      <td><strong>對應 T 細胞</strong></td>
                      <td>CD8+（1 × 8 = 8）</td>
                      <td>CD4+（2 × 4 = 8）</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
};
