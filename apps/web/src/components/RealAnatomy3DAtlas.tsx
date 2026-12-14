import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  Search,
  Eye,
  EyeOff,
  RotateCcw,
  Maximize2,
  Minimize2,
  Layers,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Timer,
  Crosshair,
  BookOpen,
  BarChart3,
  ShieldCheck,
} from 'lucide-react';

interface StructureEducation {
  category: 'bone' | 'muscle' | 'vessel' | 'nerve';
  origin?: string;
  insertion?: string;
  innervation?: string;
  action?: string;
  blood_supply?: string;
  landmarks?: string[];
  articulations?: string[];
  muscle_attachments?: string[];
  nerve_roots?: string;
  course?: string;
  motor_function?: string;
  sensory_distribution?: string;
  common_injury_sites?: string;
  clinical_manifestations?: string;
  clinical_correlation?: string;
  sources?: string[];
}

export interface AnatomyStructureEntry {
  structure_id: string;
  group_id: string;
  name_en: string;
  name_zh: string;
  laterality: 'left' | 'right' | 'midline';
  system: string;
  region: string;
  fma_ids: string[];
  official_fma_names: string[];
  source_obj_files: string[];
  glb_relative_url: string;
  glb_bytes: number;
  vertex_count: number;
  face_count: number;
  bounds_min_m: [number, number, number];
  bounds_max_m: [number, number, number];
  centroid_m: [number, number, number];
  education: StructureEducation;
  technical_status: string;
  anatomical_verification_status: string;
}

interface AnatomyManifest {
  active_stage: string;
  license_and_source: {
    source_name: string;
    download_page: string;
    license_url: string;
    license_update_notice: string;
    license: string;
    attribution: string;
    downloaded_at: string;
  };
  camera_framing: {
    upper_limb: {
      global_bounds_min_m: [number, number, number];
      global_bounds_max_m: [number, number, number];
      global_center_m: [number, number, number];
    };
  };
  taxonomy: {
    systems: Record<string, number>;
    regions: Record<string, number>;
  };
  stats: {
    downloaded_obj_count: number;
    matched_obj_count: number;
    unidentified_obj_count: number;
    converted_glb_count: number;
    total_glb_size_bytes: number;
    upper_limb_matched_groups: number;
    upper_limb_missing_groups: number;
  };
  structures: AnatomyStructureEntry[];
}

interface MissingStructureEntry {
  group_id: string;
  name_en: string;
  name_zh: string;
  system: string;
  region: string;
  reason: string;
  z_anatomy_evaluation: {
    candidate_source: string;
    candidate_license: string;
    integration_gate: string;
  };
}

type SpotterMode =
  | 'explore'
  | 'identify_3d'
  | 'hide_name_click'
  | 'timed_spotter'
  | 'muscle_oi'
  | 'innervation'
  | 'clinical_injury'
  | 'wrong_review'
  | 'weakness';

interface QuizCard {
  id: string;
  structureId: string;
  prompt: string;
  options?: string[];
  correctAnswer: string;
  explanation: string;
  clickTargetStructureId?: string;
}

const SPOTTER_STATS_KEY = 'medatlas_3d_spotter_stats_v1';

interface SpotterStatRecord {
  attempts: number;
  wrong: number;
  nextDueIso: string;
}

function loadSpotterStats(): Record<string, SpotterStatRecord> {
  try {
    return JSON.parse(localStorage.getItem(SPOTTER_STATS_KEY) || '{}');
  } catch {
    return {};
  }
}

export const RealAnatomy3DAtlas: React.FC = () => {
  const [manifest, setManifest] = useState<AnatomyManifest | null>(null);
  const [missingList, setMissingList] = useState<MissingStructureEntry[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadedCount, setLoadedCount] = useState(0);
  const [loadMs, setLoadMs] = useState<number | null>(null);

  // Interactive viewer state
  const [sideFilter, setSideFilter] = useState<'right' | 'left' | 'both'>('right');
  const [visibleSystems, setVisibleSystems] = useState<Record<string, boolean>>({
    'Skeletal System': true,
    'Muscular System': true,
    'Cardiovascular System': true,
  });
  const [muscleOpacity, setMuscleOpacity] = useState<number>(0.82);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isolatedId, setIsolatedId] = useState<string | null>(null);
  const [hiddenIds, setHiddenIds] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [nameDisplay, setNameDisplay] = useState<'bilingual' | 'en' | 'hidden'>('bilingual');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showMissingDrawer, setShowMissingDrawer] = useState(false);

  // Spotter & Quiz state (Section 7 — 9 modes)
  const [spotterMode, setSpotterMode] = useState<SpotterMode>('explore');
  const [activeQuiz, setActiveQuiz] = useState<QuizCard | null>(null);
  const [quizFeedback, setQuizFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [timedLeftSec, setTimedLeftSec] = useState<number>(0);
  const [timedScore, setTimedScore] = useState({ correct: 0, total: 0 });
  const [spotterStats, setSpotterStats] = useState<Record<string, SpotterStatRecord>>(() =>
    loadSpotterStats()
  );

  // Three.js refs
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const loadedObjectsRef = useRef<Map<string, THREE.Object3D>>(new Map());
  const raycasterRef = useRef(new THREE.Raycaster());
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);

  // 1. Load official manifest & missing structures JSON
  useEffect(() => {
    let cancelled = false;
    async function loadMeta() {
      try {
        const [mRes, missRes] = await Promise.all([
          fetch('./anatomy/anatomy-manifest.json'),
          fetch('./anatomy/missing-structures.json'),
        ]);
        if (!mRes.ok) throw new Error(`無法讀取 anatomy-manifest.json (HTTP ${mRes.status})`);
        const mData = (await mRes.json()) as AnatomyManifest;
        const missData = missRes.ok ? await missRes.json() : { missing_structures: [] };
        if (!cancelled) {
          setManifest(mData);
          setMissingList(missData.missing_structures ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : '載入解剖清單失敗');
        }
      }
    }
    loadMeta();
    return () => {
      cancelled = true;
    };
  }, []);

  // Structures matching current laterality filter (lazy load by side for optimal iPad GPU memory)
  const activeStructures = useMemo(() => {
    if (!manifest) return [];
    return manifest.structures.filter(
      (s) => sideFilter === 'both' || s.laterality === sideFilter
    );
  }, [manifest, sideFilter]);

  const selectedStructure = useMemo(
    () => manifest?.structures.find((s) => s.structure_id === selectedId) ?? null,
    [manifest, selectedId]
  );

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !manifest) return [];
    return manifest.structures
      .filter(
        (s) =>
          s.name_en.toLowerCase().includes(q) ||
          s.name_zh.toLowerCase().includes(q) ||
          s.fma_ids.some((f) => f.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [manifest, searchQuery]);

  // Camera framing helper (computes view around right/left/both arm WITHOUT ever moving meshes!)
  const focusCameraOnBounds = useCallback(
    (center: [number, number, number], view: 'anterior' | 'posterior' | 'lateral' | 'reset' = 'anterior', dist = 0.85) => {
      const cam = cameraRef.current;
      const ctrl = controlsRef.current;
      if (!cam || !ctrl) return;
      const [cx, cy, cz] = center;
      ctrl.target.set(cx, cy, cz);
      if (view === 'posterior') {
        cam.position.set(cx, cy + 0.05, cz - dist);
      } else if (view === 'lateral') {
        const sign = cx >= 0 ? 1 : -1;
        cam.position.set(cx + sign * dist, cy + 0.04, cz + 0.15);
      } else {
        cam.position.set(cx, cy + 0.05, cz + dist);
      }
      ctrl.update();
    },
    []
  );

  const getActiveCenter = useCallback((): [number, number, number] => {
    if (sideFilter === 'right') return [-0.21, 1.04, 0.07];
    if (sideFilter === 'left') return [0.21, 1.04, 0.07];
    return manifest?.camera_framing.upper_limb.global_center_m ?? [0, 1.04, 0.07];
  }, [sideFilter, manifest]);

  // 2. Initialize Three.js WebGL scene once
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const width = mount.clientWidth || 720;
    const height = mount.clientHeight || 520;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#eef3f9');
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.02, 20);
    camera.position.set(-0.21, 1.09, 0.92);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    mount.innerHTML = '';
    mount.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // Studio medical atlas lighting
    const hemi = new THREE.HemisphereLight(0xffffff, 0x3b4d63, 1.15);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
    keyLight.position.set(1.5, 2.5, 2.5);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0xdbe8f8, 0.65);
    rimLight.position.set(-2.0, 1.2, -2.0);
    scene.add(rimLight);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(-0.21, 1.04, 0.07);
    controls.minDistance = 0.15;
    controls.maxDistance = 3.0;
    controls.update();
    controlsRef.current = controls;

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const onResize = () => {
      if (!mount || !rendererRef.current || !cameraRef.current) return;
      const w = mount.clientWidth || 640;
      const h = mount.clientHeight || 520;
      cameraRef.current.aspect = w / h;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      controls.dispose();
      // Release all GPU buffers & materials cleanly
      loadedObjectsRef.current.forEach((obj) => {
        obj.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const mesh = child as THREE.Mesh;
            mesh.geometry?.dispose();
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            mats.forEach((m) => m?.dispose());
          }
        });
      });
      loadedObjectsRef.current.clear();
      renderer.dispose();
    };
  }, []);

  // 3. Lazy-load real official BodyParts3D GLB files for the active sideFilter (caching loaded meshes)
  useEffect(() => {
    if (!manifest || !sceneRef.current) return;
    const scene = sceneRef.current;
    const loader = new GLTFLoader();
    const startTs = performance.now();
    let cancelled = false;

    const toLoad = activeStructures.filter((s) => !loadedObjectsRef.current.has(s.structure_id));
    if (toLoad.length === 0) {
      setLoadedCount(activeStructures.length);
      return;
    }

    let done = activeStructures.length - toLoad.length;
    const loadOne = (entry: AnatomyStructureEntry) =>
      new Promise<void>((resolve) => {
        loader.load(
          entry.glb_relative_url,
          (gltf) => {
            if (cancelled) {
              resolve();
              return;
            }
            const root = gltf.scene;
            root.name = entry.structure_id;
            root.userData = {
              structureId: entry.structure_id,
              system: entry.system,
              laterality: entry.laterality,
            };
            root.traverse((child) => {
              if ((child as THREE.Mesh).isMesh) {
                const mesh = child as THREE.Mesh;
                mesh.userData = {
                  structureId: entry.structure_id,
                  system: entry.system,
                };
                const oldMat = mesh.material as THREE.MeshStandardMaterial;
                const colorHex =
                  entry.system === 'Skeletal System'
                    ? 0xe8e0ce
                    : entry.system === 'Muscular System'
                      ? 0xb54b4b
                      : 0xc42c34;
                const mat = new THREE.MeshStandardMaterial({
                  color: colorHex,
                  roughness: entry.system === 'Skeletal System' ? 0.55 : 0.62,
                  metalness: 0.04,
                  side: THREE.DoubleSide,
                });
                if (oldMat?.dispose) oldMat.dispose();
                mesh.material = mat;
              }
            });
            scene.add(root);
            loadedObjectsRef.current.set(entry.structure_id, root);
            done += 1;
            setLoadedCount(done);
            resolve();
          },
          undefined,
          () => resolve()
        );
      });

    (async () => {
      const BATCH_SIZE = 4;
      for (let i = 0; i < toLoad.length; i += BATCH_SIZE) {
        if (cancelled) return;
        await Promise.all(toLoad.slice(i, i + BATCH_SIZE).map(loadOne));
      }
      if (!cancelled) {
        setLoadMs(Math.round(performance.now() - startTs));
        focusCameraOnBounds(getActiveCenter(), 'anterior', sideFilter === 'both' ? 1.15 : 0.85);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [manifest, activeStructures, sideFilter, focusCameraOnBounds, getActiveCenter]);

  // 4. Sync visibility, layer opacity, isolation & selection highlight onto Three.js meshes
  useEffect(() => {
    loadedObjectsRef.current.forEach((obj, sid) => {
      const sys = obj.userData.system as string;
      const lat = obj.userData.laterality as string;
      const sideOk = sideFilter === 'both' || lat === sideFilter;
      const sysOk = visibleSystems[sys] !== false;
      const hidden = Boolean(hiddenIds[sid]);
      const isolatedOk = !isolatedId || isolatedId === sid;

      obj.visible = sideOk && sysOk && !hidden && isolatedOk;

      const isSelected = selectedId === sid;
      const isQuizTarget =
        spotterMode === 'identify_3d' && activeQuiz?.structureId === sid;

      obj.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
          if (!mat) return;
          const targetOpacity =
            sys === 'Muscular System' && !isSelected && !isQuizTarget ? muscleOpacity : 1.0;
          mat.transparent = targetOpacity < 0.99;
          mat.opacity = targetOpacity;
          if (isQuizTarget) {
            mat.emissive.setHex(0x1f7a53);
            mat.emissiveIntensity = 0.55;
          } else if (isSelected) {
            mat.emissive.setHex(0x2c6aa0);
            mat.emissiveIntensity = 0.45;
          } else {
            mat.emissive.setHex(0x000000);
            mat.emissiveIntensity = 0;
          }
        }
      });
    });
  }, [sideFilter, visibleSystems, hiddenIds, isolatedId, selectedId, muscleOpacity, spotterMode, activeQuiz]);

  // Record Spotter SRS / weakness stat
  const recordSpotterOutcome = useCallback((structureId: string, correct: boolean) => {
    setSpotterStats((prev) => {
      const cur = prev[structureId] ?? { attempts: 0, wrong: 0, nextDueIso: new Date().toISOString() };
      const nextDays = correct ? Math.min(30, Math.max(1, (cur.attempts - cur.wrong + 1) * 2)) : 1;
      const updated: Record<string, SpotterStatRecord> = {
        ...prev,
        [structureId]: {
          attempts: cur.attempts + 1,
          wrong: cur.wrong + (correct ? 0 : 1),
          nextDueIso: new Date(Date.now() + nextDays * 86400_000).toISOString(),
        },
      };
      try {
        localStorage.setItem(SPOTTER_STATS_KEY, JSON.stringify(updated));
      } catch {
        // ignore quota errors
      }
      return updated;
    });
  }, []);

  // Build quiz card for verified structures ONLY
  const generateNextQuiz = useCallback(
    (mode: SpotterMode) => {
      if (activeStructures.length === 0) return;
      setQuizFeedback(null);

      const muscles = activeStructures.filter((s) => s.system === 'Muscular System');
      const wrongPool = activeStructures.filter((s) => (spotterStats[s.structure_id]?.wrong ?? 0) > 0);
      const pool = mode === 'wrong_review' && wrongPool.length > 0 ? wrongPool : activeStructures;

      const pick = pool[Math.floor(Math.random() * pool.length)];

      if (mode === 'hide_name_click' || mode === 'timed_spotter' || mode === 'wrong_review') {
        setNameDisplay('hidden');
        setActiveQuiz({
          id: `q_${Date.now()}`,
          structureId: pick.structure_id,
          prompt: `請在 3D 模型中點選「${pick.name_zh}（${pick.name_en}）」`,
          correctAnswer: pick.structure_id,
          clickTargetStructureId: pick.structure_id,
          explanation: `${pick.name_zh}（${pick.name_en}）屬於 ${pick.system}，FMA: ${pick.fma_ids.join(', ')}。`,
        });
        return;
      }

      if (mode === 'identify_3d') {
        setNameDisplay('hidden');
        const distractors = activeStructures
          .filter((s) => s.group_id !== pick.group_id)
          .sort(() => Math.random() - 0.5)
          .slice(0, 3);
        const options = [pick, ...distractors]
          .sort(() => Math.random() - 0.5)
          .map((s) => `${s.name_zh} (${s.name_en})`);
        focusCameraOnBounds(pick.centroid_m, 'anterior', 0.55);
        setActiveQuiz({
          id: `q_${Date.now()}`,
          structureId: pick.structure_id,
          prompt: '請問 3D 場景中以綠色高亮標示的解剖構造為何？',
          options,
          correctAnswer: `${pick.name_zh} (${pick.name_en})`,
          explanation: `正確答案：${pick.name_zh}（${pick.name_en}）。${pick.education.clinical_correlation ?? ''}`,
        });
        return;
      }

      if (mode === 'muscle_oi' && muscles.length > 0) {
        const m = muscles[Math.floor(Math.random() * muscles.length)];
        const distractors = muscles
          .filter((x) => x.group_id !== m.group_id && x.education.insertion)
          .sort(() => Math.random() - 0.5)
          .slice(0, 3)
          .map((x) => x.education.insertion!);
        const options = [...new Set([m.education.insertion!, ...distractors])].sort(
          () => Math.random() - 0.5
        );
        setSelectedId(m.structure_id);
        focusCameraOnBounds(m.centroid_m, 'anterior', 0.52);
        setActiveQuiz({
          id: `q_${Date.now()}`,
          structureId: m.structure_id,
          prompt: `【肌肉起止點測驗】關於「${m.name_zh}（${m.name_en}）」的止點（Insertion），下列何者正確？`,
          options,
          correctAnswer: m.education.insertion!,
          explanation: `起點：${m.education.origin}｜止點：${m.education.insertion}（來源：${m.education.sources?.join(', ')}）`,
        });
        return;
      }

      if (mode === 'innervation' && muscles.length > 0) {
        const m = muscles[Math.floor(Math.random() * muscles.length)];
        const allNerves = [
          'Axillary nerve (C5, C6)',
          'Suprascapular nerve (C5, C6)',
          'Musculocutaneous nerve (C5, C6)',
          'Radial nerve (C6, C7, C8)',
          'Upper and lower subscapular nerves (C5, C6)',
        ];
        const options = [
          m.education.innervation!,
          ...allNerves.filter((n) => n !== m.education.innervation).slice(0, 3),
        ].sort(() => Math.random() - 0.5);
        setSelectedId(m.structure_id);
        focusCameraOnBounds(m.centroid_m, 'anterior', 0.52);
        setActiveQuiz({
          id: `q_${Date.now()}`,
          structureId: m.structure_id,
          prompt: `【神經支配測驗】「${m.name_zh}（${m.name_en}）」主要由哪一條神經支配？`,
          options,
          correctAnswer: m.education.innervation!,
          explanation: `${m.name_zh} 由 ${m.education.innervation} 支配；主要動作：${m.education.action}。`,
        });
        return;
      }

      if (mode === 'clinical_injury' && muscles.length > 0) {
        const m = muscles[Math.floor(Math.random() * muscles.length)];
        const options = [
          `${m.name_zh} (${m.name_en})`,
          ...muscles
            .filter((x) => x.group_id !== m.group_id)
            .slice(0, 3)
            .map((x) => `${x.name_zh} (${x.name_en})`),
        ].sort(() => Math.random() - 0.5);
        setActiveQuiz({
          id: `q_${Date.now()}`,
          structureId: m.structure_id,
          prompt: `【臨床神經損傷情境】${m.education.clinical_correlation} 請問上述表現最直接對應下列哪條經驗證之肌肉？`,
          options,
          correctAnswer: `${m.name_zh} (${m.name_en})`,
          explanation: `支配神經：${m.education.innervation}｜動作：${m.education.action}`,
        });
      }
    },
    [activeStructures, spotterStats, focusCameraOnBounds]
  );

  // Timed Spotter countdown
  useEffect(() => {
    if (spotterMode !== 'timed_spotter' || timedLeftSec <= 0) return;
    const id = window.setInterval(() => setTimedLeftSec((t) => Math.max(0, t - 1)), 1000);
    return () => window.clearInterval(id);
  }, [spotterMode, timedLeftSec]);

  // 5. Raycaster click / Apple Pencil tap selection
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerDownPosRef.current || !mountRef.current || !cameraRef.current) return;
    const dist = Math.hypot(
      e.clientX - pointerDownPosRef.current.x,
      e.clientY - pointerDownPosRef.current.y
    );
    pointerDownPosRef.current = null;
    if (dist > 7) return; // User was orbiting/panning, not tapping to select

    const rect = mountRef.current.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );

    const visibleMeshes: THREE.Object3D[] = [];
    loadedObjectsRef.current.forEach((obj) => {
      if (obj.visible) visibleMeshes.push(obj);
    });

    raycasterRef.current.setFromCamera(ndc, cameraRef.current);
    const hits = raycasterRef.current.intersectObjects(visibleMeshes, true);
    if (hits.length === 0) return;

    const hitSid = hits[0].object.userData.structureId as string | undefined;
    if (!hitSid) return;

    setSelectedId(hitSid);

    // If inside a 3D click-spotter mode, grade the tap immediately!
    if (activeQuiz?.clickTargetStructureId) {
      const ok = hitSid === activeQuiz.clickTargetStructureId;
      recordSpotterOutcome(activeQuiz.clickTargetStructureId, ok);
      if (spotterMode === 'timed_spotter') {
        setTimedScore((s) => ({ correct: s.correct + (ok ? 1 : 0), total: s.total + 1 }));
      }
      const clickedEntry = manifest?.structures.find((s) => s.structure_id === hitSid);
      setQuizFeedback({
        ok,
        text: ok
          ? `答對！${activeQuiz.explanation}`
          : `點選錯誤：您點到的是「${clickedEntry?.name_zh ?? hitSid}（${clickedEntry?.name_en ?? ''}）」。${activeQuiz.explanation}`,
      });
    }
  };

  const handleToggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      setIsFullscreen((v) => !v);
    }
  };

  const weaknessList = useMemo(() => {
    if (!manifest) return [];
    return Object.entries(spotterStats)
      .filter(([, st]) => st.wrong > 0)
      .sort((a, b) => b[1].wrong - a[1].wrong)
      .map(([sid, st]) => ({
        structure: manifest.structures.find((s) => s.structure_id === sid),
        ...st,
      }))
      .filter((x) => x.structure);
  }, [manifest, spotterStats]);

  if (loadError) {
    return (
      <div className="card notice-banner notice-warn">
        3D 解剖清單載入失敗：{loadError}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="stack-md"
      style={
        isFullscreen
          ? { background: 'var(--bg-canvas)', padding: 16, overflow: 'auto', height: '100dvh' }
          : undefined
      }
    >
      {/* Top Status & Search Bar */}
      <div className="card stack-sm">
        <div className="row-between">
          <div>
            <h2 className="section-title" style={{ margin: 0 }}>
              真實 3D 人體解剖圖譜｜第一階段：上肢解剖（BodyParts3D 4.0 · CC BY 4.0）
            </h2>
            <span className="small muted">
              已載入真實 GLB：{loadedCount} / {activeStructures.length} 個（總計 {manifest?.structures.length ?? 0} 雙側構造 · 保留原始解剖空間關係）
              {loadMs !== null ? ` · 載入耗時 ${loadMs} ms` : ''}
            </span>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <button
              id="btn-missing-structures"
              className="btn btn-sm"
              onClick={() => setShowMissingDrawer((v) => !v)}
            >
              <AlertTriangle size={14} /> 缺失構造清單（{missingList.length}）
            </button>
            <button className="btn btn-sm" onClick={handleToggleFullscreen}>
              {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              {isFullscreen ? '退出全螢幕' : '全螢幕'}
            </button>
          </div>
        </div>

        {/* Search & Locate + Laterality + Layer Controls */}
        <div className="row" style={{ gap: 8 }}>
          <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
            <div className="row" style={{ gap: 6 }}>
              <Search size={15} color="var(--text-muted)" />
              <input
                id="input-anatomy-search"
                className="input"
                placeholder="搜尋中英文名稱或 FMA ID（如：Supraspinatus、鎖骨、Humerus）..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            {searchMatches.length > 0 && (
              <div
                className="card stack-sm"
                style={{
                  position: 'absolute',
                  top: 44,
                  left: 0,
                  right: 0,
                  zIndex: 30,
                  padding: 8,
                }}
              >
                {searchMatches.map((m) => (
                  <button
                    key={m.structure_id}
                    className="btn btn-sm"
                    style={{ justifyContent: 'space-between' }}
                    onClick={() => {
                      if (sideFilter !== 'both' && m.laterality !== sideFilter) {
                        setSideFilter('both');
                      }
                      setSelectedId(m.structure_id);
                      setSearchQuery('');
                      focusCameraOnBounds(m.centroid_m, 'anterior', 0.48);
                    }}
                  >
                    <span>
                      {m.name_zh} ({m.name_en})
                    </span>
                    <span className="badge">{m.system.split(' ')[0]}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="row" style={{ gap: 4 }}>
            <button
              className={`btn btn-sm ${sideFilter === 'right' ? 'btn-primary' : ''}`}
              onClick={() => setSideFilter('right')}
            >
              右側上肢
            </button>
            <button
              className={`btn btn-sm ${sideFilter === 'left' ? 'btn-primary' : ''}`}
              onClick={() => setSideFilter('left')}
            >
              左側上肢
            </button>
            <button
              className={`btn btn-sm ${sideFilter === 'both' ? 'btn-primary' : ''}`}
              onClick={() => setSideFilter('both')}
            >
              雙側對照
            </button>
          </div>
        </div>

        {/* Layer & Viewpoint Controls */}
        <div className="row-between">
          <div className="row" style={{ gap: 6 }}>
            <button
              className={`btn btn-sm ${visibleSystems['Skeletal System'] ? 'btn-active' : ''}`}
              onClick={() =>
                setVisibleSystems((v) => ({ ...v, 'Skeletal System': !v['Skeletal System'] }))
              }
            >
              骨骼系統
            </button>
            <button
              className={`btn btn-sm ${visibleSystems['Muscular System'] ? 'btn-active' : ''}`}
              onClick={() =>
                setVisibleSystems((v) => ({ ...v, 'Muscular System': !v['Muscular System'] }))
              }
            >
              肌肉系統
            </button>
            <button
              className={`btn btn-sm ${visibleSystems['Cardiovascular System'] ? 'btn-active' : ''}`}
              onClick={() =>
                setVisibleSystems((v) => ({
                  ...v,
                  'Cardiovascular System': !v['Cardiovascular System'],
                }))
              }
            >
              動脈血管
            </button>
            <button
              className="btn btn-sm"
              onClick={() =>
                setVisibleSystems({
                  'Skeletal System': true,
                  'Muscular System': !visibleSystems['Muscular System'],
                  'Cardiovascular System': true,
                })
              }
            >
              <Layers size={14} /> 骨骼／肌肉快速切換
            </button>
            <label className="row small muted" style={{ gap: 6 }}>
              肌肉透明度
              <input
                type="range"
                min={0.15}
                max={1}
                step={0.05}
                value={muscleOpacity}
                onChange={(e) => setMuscleOpacity(Number(e.target.value))}
              />
            </label>
          </div>

          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-sm"
              onClick={() =>
                focusCameraOnBounds(getActiveCenter(), 'anterior', sideFilter === 'both' ? 1.15 : 0.85)
              }
            >
              前視角
            </button>
            <button
              className="btn btn-sm"
              onClick={() =>
                focusCameraOnBounds(getActiveCenter(), 'posterior', sideFilter === 'both' ? 1.15 : 0.85)
              }
            >
              後視角
            </button>
            <button
              className="btn btn-sm"
              onClick={() =>
                focusCameraOnBounds(getActiveCenter(), 'lateral', sideFilter === 'both' ? 1.15 : 0.85)
              }
            >
              側視角
            </button>
            <button
              className="btn btn-sm"
              onClick={() => {
                setIsolatedId(null);
                setHiddenIds({});
                focusCameraOnBounds(getActiveCenter(), 'reset', sideFilter === 'both' ? 1.15 : 0.85);
              }}
            >
              <RotateCcw size={14} /> 恢復視角與顯示
            </button>
            <button
              className="btn btn-sm"
              onClick={() =>
                setNameDisplay((m) => (m === 'bilingual' ? 'en' : m === 'en' ? 'hidden' : 'bilingual'))
              }
            >
              {nameDisplay === 'bilingual'
                ? '名稱：中英'
                : nameDisplay === 'en'
                  ? '名稱：純英文'
                  : '名稱：已隱藏'}
            </button>
          </div>
        </div>
      </div>

      {/* Missing Structures Transparent Audit Drawer */}
      {showMissingDrawer && (
        <div className="card stack-sm" style={{ borderLeft: '4px solid var(--med-warn)' }}>
          <div className="row-between">
            <strong>
              BodyParts3D 4.0 缺失構造待補清單（{missingList.length} 項上肢周圍神經 — 嚴禁以任意幾何體冒充）
            </strong>
            <button className="btn btn-sm" onClick={() => setShowMissingDrawer(false)}>
              關閉
            </button>
          </div>
          <div className="grid-2">
            {missingList.map((ms) => (
              <div key={ms.group_id} className="card-subtle stack-sm small">
                <div className="row-between">
                  <strong>
                    {ms.name_zh}（{ms.name_en}）
                  </strong>
                  <span className="badge badge-warn">無 3D 模型</span>
                </div>
                <span className="muted">{ms.reason}</span>
                <span className="muted">
                  次選評估：Z-Anatomy（{ms.z_anatomy_evaluation.candidate_license}）— {ms.z_anatomy_evaluation.integration_gate}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Spotter / Anatomy Exam Mode Bar (Section 7) */}
      <div className="card stack-sm">
        <div className="row-between">
          <strong className="small">
            <Crosshair size={14} style={{ verticalAlign: 'middle' }} /> 解剖跑台與測驗模式（僅納入經驗證之真實 BodyParts3D 構造）
          </strong>
          {spotterMode === 'timed_spotter' && (
            <span className="badge badge-danger">
              <Timer size={13} /> 剩餘 {timedLeftSec} 秒 · 得分 {timedScore.correct}/{timedScore.total}
            </span>
          )}
        </div>
        <div className="row" style={{ gap: 6 }}>
          {(
            [
              ['explore', '自由探索'],
              ['identify_3d', '1. 辨識高亮構造'],
              ['hide_name_click', '2. 隱藏名稱點選 3D'],
              ['timed_spotter', '3. 限時跑台 (60s)'],
              ['muscle_oi', '4. 肌肉起止點'],
              ['innervation', '5. 神經支配'],
              ['clinical_injury', '6. 神經損傷情境'],
              ['wrong_review', '7. 錯題複習'],
              ['weakness', '8-9. SRS 與弱點分析'],
            ] as [SpotterMode, string][]
          ).map(([m, label]) => (
            <button
              key={m}
              className={`btn btn-sm ${spotterMode === m ? 'btn-primary' : ''}`}
              onClick={() => {
                setSpotterMode(m);
                setQuizFeedback(null);
                if (m === 'explore') {
                  setActiveQuiz(null);
                  setNameDisplay('bilingual');
                } else if (m === 'weakness') {
                  setActiveQuiz(null);
                } else {
                  if (m === 'timed_spotter') {
                    setTimedLeftSec(60);
                    setTimedScore({ correct: 0, total: 0 });
                  }
                  generateNextQuiz(m);
                }
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Active Quiz Prompt */}
        {activeQuiz && spotterMode !== 'explore' && spotterMode !== 'weakness' && (
          <div className="card-subtle stack-sm">
            <div className="row-between">
              <strong>{activeQuiz.prompt}</strong>
              <button className="btn btn-sm btn-primary" onClick={() => generateNextQuiz(spotterMode)}>
                下一題 →
              </button>
            </div>
            {activeQuiz.options && (
              <div className="grid-2">
                {activeQuiz.options.map((opt) => (
                  <button
                    key={opt}
                    className="option-btn"
                    onClick={() => {
                      const ok = opt === activeQuiz.correctAnswer;
                      recordSpotterOutcome(activeQuiz.structureId, ok);
                      setQuizFeedback({
                        ok,
                        text: ok ? `答對！${activeQuiz.explanation}` : `答錯。${activeQuiz.explanation}`,
                      });
                    }}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            )}
            {quizFeedback && (
              <div className={`notice-banner small ${quizFeedback.ok ? '' : 'notice-warn'}`}>
                {quizFeedback.ok ? (
                  <CheckCircle2 size={14} style={{ verticalAlign: 'middle' }} />
                ) : (
                  <XCircle size={14} style={{ verticalAlign: 'middle' }} />
                )}{' '}
                {quizFeedback.text}
              </div>
            )}
          </div>
        )}

        {/* Weakness & SRS Panel */}
        {spotterMode === 'weakness' && (
          <div className="card-subtle stack-sm small">
            <strong>
              <BarChart3 size={14} style={{ verticalAlign: 'middle' }} /> 個人解剖跑台弱點與 SRS 排程
            </strong>
            {weaknessList.length === 0 ? (
              <span className="muted">尚無跑台錯題紀錄；完成幾題點選或起止點測驗後將自動統計弱點。</span>
            ) : (
              weaknessList.map((w) => (
                <div key={w.structure!.structure_id} className="row-between">
                  <span>
                    {w.structure!.name_zh}（{w.structure!.name_en}）
                  </span>
                  <span>
                    答錯 {w.wrong}/{w.attempts} 次 · 下次複習：{w.nextDueIso.slice(0, 10)}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Main 3D WebGL Canvas + Educational Inspector */}
      <div className="reader-layout">
        {/* Left: Real Three.js WebGL Viewport */}
        <section className="card stack-sm" style={{ padding: 12 }}>
          <div
            ref={mountRef}
            id="medatlas-3d-viewport"
            onPointerDown={handleCanvasPointerDown}
            onPointerUp={handleCanvasPointerUp}
            style={{
              width: '100%',
              height: isFullscreen ? '68dvh' : 520,
              borderRadius: 10,
              overflow: 'hidden',
              cursor: 'grab',
              touchAction: 'none',
            }}
          />
          <div className="row-between small muted">
            <span>操作：單指／滑鼠拖曳旋轉 · 雙指縮放與平移 · 輕點構造或用 Apple Pencil 點選檢視細節</span>
            <span>座標軸：+X 病人左側 · +Y 頭側 · +Z 腹側（無單獨置中失真）</span>
          </div>
        </section>

        {/* Right: Structure List + Traceable Medical Education Panel */}
        <aside className="card stack-md" style={{ maxHeight: 580, overflowY: 'auto' }}>
          {selectedStructure ? (
            <div className="stack-sm">
              <div className="row-between">
                <div>
                  <h3 className="section-title" style={{ margin: 0 }}>
                    {nameDisplay === 'hidden'
                      ? '（名稱已隱藏 — 跑台模式）'
                      : nameDisplay === 'en'
                        ? selectedStructure.name_en
                        : `${selectedStructure.name_zh}`}
                  </h3>
                  {nameDisplay === 'bilingual' && (
                    <span className="small muted">{selectedStructure.name_en}</span>
                  )}
                </div>
                <span className="badge badge-navy">
                  {selectedStructure.laterality === 'right' ? '右側 Right' : '左側 Left'}
                </span>
              </div>

              {/* Isolate / Hide / Focus buttons */}
              <div className="row" style={{ gap: 6 }}>
                <button
                  className={`btn btn-sm ${isolatedId === selectedStructure.structure_id ? 'btn-primary' : ''}`}
                  onClick={() =>
                    setIsolatedId((cur) =>
                      cur === selectedStructure.structure_id ? null : selectedStructure.structure_id
                    )
                  }
                >
                  <Eye size={13} /> {isolatedId === selectedStructure.structure_id ? '取消單獨顯示' : '單獨顯示'}
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    setHiddenIds((prev) => ({
                      ...prev,
                      [selectedStructure.structure_id]: !prev[selectedStructure.structure_id],
                    }))
                  }
                >
                  <EyeOff size={13} /> 隱藏此構造
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => focusCameraOnBounds(selectedStructure.centroid_m, 'anterior', 0.45)}
                >
                  <Crosshair size={13} /> 聚焦
                </button>
              </div>

              {/* Traceable Educational Data (Section 6) */}
              <div className="stack-sm small">
                {selectedStructure.education.origin && (
                  <div className="card-subtle">
                    <strong>起點 Origin：</strong>
                    {selectedStructure.education.origin}
                  </div>
                )}
                {selectedStructure.education.insertion && (
                  <div className="card-subtle">
                    <strong>止點 Insertion：</strong>
                    {selectedStructure.education.insertion}
                  </div>
                )}
                {selectedStructure.education.innervation && (
                  <div className="card-subtle" style={{ borderLeft: '3px solid var(--med-nerve)' }}>
                    <strong>神經支配 Innervation：</strong>
                    {selectedStructure.education.innervation}
                  </div>
                )}
                {selectedStructure.education.action && (
                  <div className="card-subtle">
                    <strong>主要動作 Action：</strong>
                    {selectedStructure.education.action}
                  </div>
                )}
                {selectedStructure.education.blood_supply && (
                  <div className="card-subtle">
                    <strong>血液供應 Blood Supply：</strong>
                    {selectedStructure.education.blood_supply}
                  </div>
                )}
                {selectedStructure.education.landmarks && (
                  <div className="card-subtle">
                    <strong>解剖標誌 Landmarks：</strong>
                    {selectedStructure.education.landmarks.join('、')}
                  </div>
                )}
                {selectedStructure.education.articulations && (
                  <div className="card-subtle">
                    <strong>關節連接 Articulations：</strong>
                    {selectedStructure.education.articulations.join('；')}
                  </div>
                )}
                {selectedStructure.education.muscle_attachments && (
                  <div className="card-subtle">
                    <strong>肌肉附著 Muscle Attachments：</strong>
                    {selectedStructure.education.muscle_attachments.join('、')}
                  </div>
                )}
                {selectedStructure.education.course && (
                  <div className="card-subtle">
                    <strong>走向 Course：</strong>
                    {selectedStructure.education.course}
                  </div>
                )}
                {selectedStructure.education.clinical_correlation && (
                  <div className="card-subtle" style={{ borderLeft: '3px solid var(--med-artery)' }}>
                    <strong>臨床關聯 Clinical Correlation：</strong>
                    {selectedStructure.education.clinical_correlation}
                  </div>
                )}
                <div className="small muted">
                  <BookOpen size={12} style={{ verticalAlign: 'middle' }} /> 來源追溯：
                  {selectedStructure.education.sources?.join(' · ')}｜FMA：
                  {selectedStructure.fma_ids.slice(0, 4).join(', ')}｜頂點數：
                  {selectedStructure.vertex_count.toLocaleString()}
                </div>
              </div>
            </div>
          ) : (
            <div className="notice-banner small">
              請直接點擊左側 3D 模型中的任一骨骼、肌肉或動脈，或從下方清單選取構造以檢視起止點、神經支配與臨床關聯。
            </div>
          )}

          {/* Structure Directory List */}
          <div className="stack-sm">
            <strong className="small">本區域已載入構造（{activeStructures.length} 個）</strong>
            {activeStructures.map((s) => (
              <div
                key={s.structure_id}
                className="row-between card-subtle"
                style={{
                  padding: '6px 10px',
                  borderColor: selectedId === s.structure_id ? 'var(--brand-navy)' : undefined,
                  cursor: 'pointer',
                }}
                onClick={() => {
                  setSelectedId(s.structure_id);
                  focusCameraOnBounds(s.centroid_m, 'anterior', 0.48);
                }}
              >
                <span className="small">
                  {nameDisplay === 'hidden'
                    ? `[已隱藏] ${s.system.split(' ')[0]}`
                    : nameDisplay === 'en'
                      ? s.name_en
                      : `${s.name_zh} (${s.name_en})`}
                </span>
                <button
                  className="btn btn-sm"
                  style={{ minHeight: 26, padding: '2px 6px' }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setHiddenIds((prev) => ({ ...prev, [s.structure_id]: !prev[s.structure_id] }));
                  }}
                >
                  {hiddenIds[s.structure_id] ? <EyeOff size={12} /> : <Eye size={12} />}
                </button>
              </div>
            ))}
          </div>
        </aside>
      </div>

      {/* Official CC BY 4.0 Attribution Footer (Section 9) */}
      <footer className="card-subtle row-between small muted">
        <span>
          <ShieldCheck size={14} style={{ verticalAlign: 'middle' }} />{' '}
          <strong>
            BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International.
          </strong>{' '}
          （保留原始解剖座標轉檔為 GLB；缺失神經未以幾何體冒充）
        </span>
        <div className="row" style={{ gap: 10 }}>
          <a href="./anatomy/ATTRIBUTION.md" target="_blank" rel="noreferrer">
            ATTRIBUTION.md
          </a>
          <a href="./anatomy/anatomy-validation-report.md" target="_blank" rel="noreferrer">
            驗證報告
          </a>
          <a href="./anatomy/missing-structures.json" target="_blank" rel="noreferrer">
            缺失清單
          </a>
        </div>
      </footer>
    </div>
  );
};
