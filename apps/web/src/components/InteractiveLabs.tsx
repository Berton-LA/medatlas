import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  Layers,
  EyeOff,
  Eye,
  RotateCcw,
  Upload,
  Microscope,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  ZoomIn,
  ZoomOut,
  Shuffle,
} from 'lucide-react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

interface Props {
  initialTab?: 'mus' | 'int' | 'immuno';
}

interface AnatomyStructure {
  id: string;
  region: 'shoulder' | 'hand';
  nameZh: string;
  nameEn: string;
  fmaId: string;
  origin: string;
  insertion: string;
  action: string;
  innervation: string;
  clinicalInjury: string;
  xPct: number;
  yPct: number;
}

const MUS_STRUCTURES: AnatomyStructure[] = [
  {
    id: 'dorsal_interossei',
    region: 'hand',
    nameZh: '背側骨間肌（第 1–4 條）',
    nameEn: 'Dorsal Interossei (DAB)',
    fmaId: 'FMA:37419',
    origin: '相鄰兩掌骨之相對側面（雙羽狀）',
    insertion: '第 2–4 指近端指骨底與伸肌擴張部（中指左右兩側各附一條）',
    action: '手指外展（DAB = Dorsal ABduct），協助屈曲 MCP、伸展 IP',
    innervation: 'Deep branch of ulnar nerve (C8, T1)',
    clinicalInjury: '尺神經受損 → 無法張開第 2–4 指；遠端 Guyon canal 受傷產生明顯尺爪手。',
    xPct: 36,
    yPct: 38,
  },
  {
    id: 'palmar_interossei',
    region: 'hand',
    nameZh: '掌側骨間肌（3 條）',
    nameEn: 'Palmar Interossei (PAD)',
    fmaId: 'FMA:37418',
    origin: '第 2、4、5 掌骨面向中指軸線之側面',
    insertion: '第 2、4、5 指近端指骨底與伸肌擴張部（中指無掌側骨間肌）',
    action: '手指內收朝向中指（PAD = Palmar ADduct）',
    innervation: 'Deep branch of ulnar nerve (C8, T1)',
    clinicalInjury: '尺神經受損 → 無法夾緊手指間紙片（配合 Adductor pollicis 無力出現 Froment sign）。',
    xPct: 64,
    yPct: 48,
  },
  {
    id: 'lumbricals',
    region: 'hand',
    nameZh: '蚓狀肌（第 1–4 條）',
    nameEn: 'Lumbricals of Hand',
    fmaId: 'FMA:37420',
    origin: '深指屈肌（FDP）肌腱',
    insertion: '第 2–5 指伸肌擴張部橈側',
    action: '屈曲 MCP 關節並同時伸展 PIP / DIP 關節',
    innervation: '第 1–2：Median nerve；第 3–4：Deep branch of ulnar nerve',
    clinicalInjury: '尺神經麻痺使第 4–5 指失去 MCP 屈曲與 IP 伸展平衡 → 尺爪手；肘部高位傷因 FDP 同時無力反而爪形較輕（Ulnar paradox）。',
    xPct: 50,
    yPct: 68,
  },
  {
    id: 'supraspinatus',
    region: 'shoulder',
    nameZh: '棘上肌',
    nameEn: 'Supraspinatus',
    fmaId: 'FMA:9629',
    origin: '肩胛骨棘上窩（Supraspinous fossa）',
    insertion: '肱骨大結節上壓跡（Superior facet of greater tubercle）',
    action: '啟動肩關節外展最初 0°–15° 並穩定肱骨頭',
    innervation: 'Suprascapular nerve (C5, C6)',
    clinicalInjury: '旋轉肌袖最常撕裂部位；Empty can test (Jobe test) 陽性、外展啟動困難。',
    xPct: 35,
    yPct: 26,
  },
  {
    id: 'infraspinatus',
    region: 'shoulder',
    nameZh: '棘下肌',
    nameEn: 'Infraspinatus',
    fmaId: 'FMA:32546',
    origin: '肩胛骨棘下窩',
    insertion: '肱骨大結節中壓跡',
    action: '肩關節外轉（Lateral rotation）',
    innervation: 'Suprascapular nerve (C5, C6)',
    clinicalInjury: '肩胛上切跡或棘盂切跡壓迫導致外轉無力。',
    xPct: 65,
    yPct: 42,
  },
  {
    id: 'teres_minor',
    region: 'shoulder',
    nameZh: '小圓肌',
    nameEn: 'Teres minor',
    fmaId: 'FMA:32550',
    origin: '肩胛骨外側緣上 2/3',
    insertion: '肱骨大結節下壓跡',
    action: '肩關節外轉並穩定肩關節',
    innervation: 'Axillary nerve (C5, C6)',
    clinicalInjury: '肱骨外科頸骨折或肩關節前脫位傷及腋神經 → 外展 (Deltoid) 與外轉 (Teres minor) 無力 + 三角肌區皮膚麻木。',
    xPct: 66,
    yPct: 64,
  },
  {
    id: 'subscapularis',
    region: 'shoulder',
    nameZh: '肩胛下肌',
    nameEn: 'Subscapularis',
    fmaId: 'FMA:13413',
    origin: '肩胛下窩（Subscapular fossa）',
    insertion: '肱骨小結節（Lesser tubercle — 唯一附著小結節之旋轉肌袖）',
    action: '肩關節內轉（Medial rotation）與內收',
    innervation: 'Upper and lower subscapular nerves (C5, C6)',
    clinicalInjury: 'Lift-off test 或 Belly-press test 陽性。',
    xPct: 34,
    yPct: 58,
  },
];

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

export const InteractiveLabs: React.FC<Props> = ({ initialTab = 'mus' }) => {
  const [labTab, setLabTab] = useState<'mus' | 'int' | 'immuno'>(initialTab);

  // MUS state
  const [musRegion, setMusRegion] = useState<'hand' | 'shoulder'>('hand');
  const [selectedStructureId, setSelectedStructureId] = useState<string>('dorsal_interossei');
  const [showEnOnly, setShowEnOnly] = useState(false);
  const [hideLabels, setHideLabels] = useState(false);
  const [spotterTargetId, setSpotterTargetId] = useState<string | null>(null);
  const [spotterResult, setSpotterResult] = useState<string | null>(null);

  // Authorized 3D GLB viewer state (BodyParts3D / Z-Anatomy)
  const threeMountRef = useRef<HTMLDivElement | null>(null);
  const [loaded3dMeta, setLoaded3dMeta] = useState<{
    fileName: string;
    author: string;
    license: string;
    meshCount: number;
  } | null>(null);
  const [modelOpacity, setModelOpacity] = useState<number>(1);
  const loadedGroupRef = useRef<THREE.Object3D | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);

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

  const regionStructures = MUS_STRUCTURES.filter((s) => s.region === musRegion);
  const selectedStructure =
    regionStructures.find((s) => s.id === selectedStructureId) ?? regionStructures[0];

  // Update 3D mesh opacity cleanly when user adjusts transparency slider
  useEffect(() => {
    if (!loadedGroupRef.current) return;
    loadedGroupRef.current.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((m) => {
          m.transparent = modelOpacity < 0.99;
          m.opacity = modelOpacity;
          m.needsUpdate = true;
        });
      }
    });
  }, [modelOpacity]);

  // Load user-provided authorized .glb (BodyParts3D CC BY-SA 2.1 JP / Z-Anatomy CC BY-SA 4.0)
  const handleAuthorizedGlbUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !threeMountRef.current) return;
    const buffer = await file.arrayBuffer();

    const mount = threeMountRef.current;
    mount.innerHTML = '';
    const width = mount.clientWidth || 520;
    const height = 360;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#eef3f9');
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.01, 1000);
    camera.position.set(0, 0.4, 2.2);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(width, height);
    mount.appendChild(renderer.domElement);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x334155, 1.3);
    scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffffff, 1.1);
    dir.position.set(3, 5, 4);
    scene.add(dir);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;

    const loader = new GLTFLoader();
    loader.parse(
      buffer,
      '',
      (gltf) => {
        const root = gltf.scene;
        const box = new THREE.Box3().setFromObject(root);
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        root.position.sub(center);
        root.scale.setScalar(1.4 / maxDim);
        scene.add(root);
        loadedGroupRef.current = root;

        let meshes = 0;
        root.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) meshes += 1;
        });

        setLoaded3dMeta({
          fileName: file.name,
          author: 'BodyParts3D (DBCLS) / Z-Anatomy（使用者本機匯入之授權模型）',
          license: 'CC BY-SA 2.1 JP / CC BY-SA 4.0',
          meshCount: meshes,
        });

        const animate = () => {
          requestAnimationFrame(animate);
          controls.update();
          renderer.render(scene, camera);
        };
        animate();
      },
      () => {
        setSpotterResult('GLB 解析失敗，請確認檔案為有效之 Z-Anatomy / BodyParts3D .glb 格式。');
      }
    );
  };

  const handleRandom3dAngle = () => {
    if (!cameraRef.current) return;
    const theta = Math.random() * Math.PI * 2;
    const phi = 0.4 + Math.random() * 1.1;
    const r = 2.2;
    cameraRef.current.position.set(
      r * Math.sin(phi) * Math.cos(theta),
      r * Math.cos(phi),
      r * Math.sin(phi) * Math.sin(theta)
    );
    cameraRef.current.lookAt(0, 0, 0);
  };

  const startSpotterQuiz = () => {
    setHideLabels(true);
    const pick = regionStructures[Math.floor(Math.random() * regionStructures.length)];
    setSpotterTargetId(pick.id);
    setSpotterResult(`跑台題：請在圖譜中點擊「${pick.nameEn}（${pick.nameZh}）」的位置！`);
  };

  const currentMhcSteps = MHC_STEPS.filter((s) => s.pathway === mhcPathway);
  const currentMhcStep = currentMhcSteps[mhcStepIdx] ?? currentMhcSteps[0];

  return (
    <div className="stack-lg">
      {/* Lab Subject Switcher */}
      <div className="card row-between">
        <div className="row" style={{ gap: 8 }}>
          <button
            className={`btn btn-sm ${labTab === 'mus' ? 'btn-primary' : ''}`}
            onClick={() => setLabTab('mus')}
          >
            <Box size={15} /> MUS｜肩關節與手部骨間肌
          </button>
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
        <span className="badge">後續擴充預留：INF · PUL · 病理 · 大體實驗</span>
      </div>

      {/* ================= MUS LAB ================= */}
      {labTab === 'mus' && (
        <div className="stack-md">
          <div className="notice-banner notice-warn small">
            <strong>3D 模型誠實授權規則：</strong>
            嚴禁以膠囊或方塊等任意幾何體冒充真實解剖構造。系統已內建 Three.js 授權 `.glb` 載入器（對應{' '}
            <strong>BodyParts3D · CC BY-SA 2.1 JP</strong> 與 <strong>Z-Anatomy · CC BY-SA 4.0</strong>）；
            在您匯入 `.glb` 前，提供下方 2D 標註解剖與神經損傷跑台練習，並明列 3D 模型待匯入驗證。
          </div>

          <div className="card row-between">
            <div className="row" style={{ gap: 6 }}>
              <button
                className={`btn btn-sm ${musRegion === 'hand' ? 'btn-active' : ''}`}
                onClick={() => {
                  setMusRegion('hand');
                  setSelectedStructureId('dorsal_interossei');
                  setSpotterTargetId(null);
                  setSpotterResult(null);
                }}
              >
                手部骨間肌（DAB / PAD）
              </button>
              <button
                className={`btn btn-sm ${musRegion === 'shoulder' ? 'btn-active' : ''}`}
                onClick={() => {
                  setMusRegion('shoulder');
                  setSelectedStructureId('supraspinatus');
                  setSpotterTargetId(null);
                  setSpotterResult(null);
                }}
              >
                肩關節旋轉肌袖（SITS）
              </button>
              <button className="btn btn-sm" onClick={() => setShowEnOnly((v) => !v)}>
                {showEnOnly ? '目前：純英文術語' : '目前：中英對照'}
              </button>
              <button className="btn btn-sm" onClick={() => setHideLabels((v) => !v)}>
                {hideLabels ? <Eye size={14} /> : <EyeOff size={14} />}
                {hideLabels ? '顯示標籤' : '隱藏標籤自測'}
              </button>
              <button className="btn btn-sm btn-primary" onClick={startSpotterQuiz}>
                隨機跑台抽考
              </button>
            </div>

            <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
              <Upload size={14} /> 匯入授權 3D 模型 (.glb)
              <input
                type="file"
                accept=".glb,.gltf"
                style={{ display: 'none' }}
                onChange={handleAuthorizedGlbUpload}
              />
            </label>
          </div>

          {spotterResult && <div className="notice-banner">{spotterResult}</div>}

          <div className="grid-2">
            {/* Interactive 2D Labeled Plate + Authorized 3D GLB Stage */}
            <section className="card stack-md">
              <div className="row-between">
                <strong className="small">
                  {loaded3dMeta
                    ? `3D 授權檢視器：${loaded3dMeta.fileName}（${loaded3dMeta.meshCount} 結構）`
                    : `2D 標註解剖練習板（${musRegion === 'hand' ? '手部骨間肌' : '肩關節 SITS'}）· 3D 模型待匯入`}
                </strong>
                {loaded3dMeta && (
                  <div className="row" style={{ gap: 6 }}>
                    <Layers size={14} />
                    <input
                      type="range"
                      min={0.15}
                      max={1}
                      step={0.05}
                      value={modelOpacity}
                      onChange={(e) => setModelOpacity(Number(e.target.value))}
                      aria-label="模型透明度"
                    />
                    <button className="btn btn-sm" onClick={handleRandom3dAngle}>
                      <Shuffle size={14} /> 隨機視角
                    </button>
                  </div>
                )}
              </div>

              {/* Three.js container (active once user loads real authorized .glb) */}
              <div
                ref={threeMountRef}
                style={{
                  display: loaded3dMeta ? 'block' : 'none',
                  width: '100%',
                  height: 360,
                  borderRadius: 10,
                  overflow: 'hidden',
                }}
              />
              {loaded3dMeta && (
                <div className="small muted">
                  來源與授權：{loaded3dMeta.author} · {loaded3dMeta.license}
                </div>
              )}

              {/* Honest 2D Interactive Pin Atlas (shown whenever 3D .glb is not loaded) */}
              {!loaded3dMeta && (
                <div
                  style={{
                    position: 'relative',
                    width: '100%',
                    height: 340,
                    background: 'var(--bg-surface-subtle)',
                    border: '1px solid var(--border-strong)',
                    borderRadius: 12,
                    overflow: 'hidden',
                  }}
                >
                  {/* Clean medical reference axis & landmark diagram */}
                  <svg viewBox="0 0 400 300" style={{ width: '100%', height: '100%' }}>
                    {musRegion === 'hand' ? (
                      <>
                        <line x1="200" y1="24" x2="200" y2="275" stroke="#4a6fa5" strokeDasharray="5 5" />
                        <text x="208" y="38" fill="#4a6fa5" fontSize="11" fontWeight="600">
                          第 3 指中軸線（DAB 向外／PAD 向內）
                        </text>
                        <rect x="110" y="70" width="24" height="140" rx="10" fill="#dbe6f3" stroke="#1e3a5f" />
                        <rect x="188" y="55" width="24" height="155" rx="10" fill="#dbe6f3" stroke="#1e3a5f" />
                        <rect x="266" y="75" width="24" height="135" rx="10" fill="#dbe6f3" stroke="#1e3a5f" />
                        <text x="115" y="226" fill="#4a5b73" fontSize="10">MC2</text>
                        <text x="193" y="226" fill="#4a5b73" fontSize="10">MC3</text>
                        <text x="271" y="226" fill="#4a5b73" fontSize="10">MC4</text>
                      </>
                    ) : (
                      <>
                        <path
                          d="M70 80 L230 60 L200 220 Z"
                          fill="#dbe6f3"
                          stroke="#1e3a5f"
                          strokeWidth="1.5"
                        />
                        <circle cx="275" cy="115" r="36" fill="#e6eef7" stroke="#1e3a5f" strokeWidth="1.5" />
                        <rect x="255" y="145" width="40" height="125" rx="12" fill="#e6eef7" stroke="#1e3a5f" />
                        <text x="95" y="145" fill="#4a5b73" fontSize="11">Scapula（肩胛骨）</text>
                        <text x="242" y="118" fill="#4a5b73" fontSize="10">Humeral head</text>
                      </>
                    )}
                  </svg>

                  {/* Interactive Structure Pins */}
                  {regionStructures.map((st) => {
                    const isSel = selectedStructure?.id === st.id;
                    return (
                      <button
                        key={st.id}
                        className={`btn btn-sm ${isSel ? 'btn-primary' : ''}`}
                        style={{
                          position: 'absolute',
                          left: `${st.xPct}%`,
                          top: `${st.yPct}%`,
                          transform: 'translate(-50%, -50%)',
                          minHeight: 32,
                          boxShadow: 'var(--shadow-sm)',
                        }}
                        onClick={() => {
                          setSelectedStructureId(st.id);
                          if (spotterTargetId) {
                            if (st.id === spotterTargetId) {
                              setSpotterResult(`跑台答對！正確辨識「${st.nameEn}（${st.nameZh}）」。`);
                              setSpotterTargetId(null);
                              setHideLabels(false);
                            } else {
                              setSpotterResult(
                                `跑台答錯：您點到的是「${st.nameEn}」，請重新對照附著與軸線再試一次。`
                              );
                            }
                          }
                        }}
                      >
                        {hideLabels ? '？' : showEnOnly ? st.nameEn : st.nameZh}
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Structure Origin / Insertion / Action / Innervation & Nerve Injury Panel */}
            {selectedStructure && (
              <section className="card stack-md">
                <div className="row-between">
                  <div>
                    <h3 className="section-title" style={{ margin: 0 }}>
                      {selectedStructure.nameZh}
                    </h3>
                    <span className="small muted">
                      {selectedStructure.nameEn} · {selectedStructure.fmaId}
                    </span>
                  </div>
                  <span className="badge badge-navy">MUS 核心考點</span>
                </div>

                <div className="stack-sm small">
                  <div className="card-subtle">
                    <strong>起點（Origin）：</strong> {selectedStructure.origin}
                  </div>
                  <div className="card-subtle">
                    <strong>止點（Insertion）：</strong> {selectedStructure.insertion}
                  </div>
                  <div className="card-subtle">
                    <strong>主要動作（Action）：</strong> {selectedStructure.action}
                  </div>
                  <div className="card-subtle" style={{ borderLeft: '3px solid var(--med-nerve)' }}>
                    <strong>神經支配（Innervation）：</strong> {selectedStructure.innervation}
                  </div>
                  <div className="card-subtle" style={{ borderLeft: '3px solid var(--med-artery)' }}>
                    <strong>神經損傷臨床推理：</strong> {selectedStructure.clinicalInjury}
                  </div>
                </div>
              </section>
            )}
          </div>
        </div>
      )}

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
