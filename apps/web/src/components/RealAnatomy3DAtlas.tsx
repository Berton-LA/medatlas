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
  ShieldCheck,
  Download,
  Trash2,
  RefreshCw,
  HardDrive,
} from 'lucide-react';
import {
  eligibleAtlas12,
  matchesSide12,
  regionFrame12,
  type AtlasSide12,
} from '../engines/atlasRegion12';
import {
  deleteAnatomyRegionPack,
  downloadAnatomyRegionPack,
  loadOfflineMetaStore,
  verifyAnatomyRegionOfflineIntegrity,
  type OfflineMetaStore,
} from '../engines/atlasOfflineCache';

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
  laterality: AtlasSide12;
  system: string;
  region: string;
  region_id?: string;
  shared_regions?: string[];
  fma_ids: string[];
  official_fma_names: string[];
  source_obj_files: string[];
  glb_relative_url: string;
  glb_bytes: number;
  glb_sha256?: string;
  vertex_count: number;
  face_count: number;
  bounds_min_m: [number, number, number];
  bounds_max_m: [number, number, number];
  centroid_m: [number, number, number];
  education: StructureEducation;
  technical_status: string;
  anatomical_verification_status: string;
}

interface MissingStructureEntry {
  group_id: string;
  name_en: string;
  name_zh: string;
  system: string;
  region: string;
  region_id?: string;
  reason: string;
  z_anatomy_evaluation?: {
    candidate_source: string;
    candidate_license: string;
    integration_gate: string;
  };
}

interface CatalogRegionSummary {
  region_id: string;
  name_zh: string;
  name_en: string;
  manifest_url: string;
  structure_count: number;
  shared_count: number;
  total_glb_bytes: number;
  total_face_count: number;
  missing_count: number;
  pre_reviewed_count: number;
  systems: Record<string, number>;
  bounds_min_m: [number, number, number];
  bounds_max_m: [number, number, number];
}

interface AtlasCatalog {
  catalog_version: string;
  generated_at: string;
  license_and_source: {
    source_name: string;
    download_page: string;
    license_url: string;
    license_update_notice: string;
    license: string;
    attribution: string;
    downloaded_at: string;
  };
  global_stats: {
    region_count: number;
    unique_structure_count: number;
    total_unique_glb_bytes: number;
    total_unique_face_count: number;
    missing_structure_count: number;
  };
  regions: CatalogRegionSummary[];
}

interface RegionManifest {
  manifest_version: string;
  generated_at: string;
  region_id: string;
  name_zh: string;
  name_en: string;
  bounds_min_m: [number, number, number];
  bounds_max_m: [number, number, number];
  stats: {
    structure_count: number;
    total_glb_bytes: number;
    total_face_count: number;
    missing_count: number;
    systems: Record<string, number>;
  };
  structures: AnatomyStructureEntry[];
  missing_structures: MissingStructureEntry[];
}

type SpotterMode = 'explore' | 'identify_3d' | 'hide_name_click' | 'timed_spotter';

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
const MANUAL_REVIEWS_KEY = 'medatlas_3d_manual_reviews_v1';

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

export function loadManualReviews(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(MANUAL_REVIEWS_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function systemColorHex(system: string): number {
  switch (system) {
    case 'Skeletal System':
      return 0xe8e0ce;
    case 'Muscular System':
      return 0xb54b4b;
    case 'Cardiovascular System':
      return 0xc42c34;
    case 'Venous System':
      return 0x406cb2;
    case 'Nervous System':
      return 0xd8ae3a;
    case 'Respiratory System':
      return 0xd69498;
    case 'Digestive System':
      return 0xc2865c;
    case 'Urinary & Endocrine System':
      return 0x9270a8;
    case 'Lymphatic & Immune System':
      return 0x70a880;
    default:
      return 0x9aa8ba;
  }
}

function disposeObject3D(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => m?.dispose());
    }
  });
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// A keyed station uses the same renderer and licensed assets as the atlas.
type StationProps={region:string; target:string; onReady:()=>void; onUnavailable:()=>void}
export const RealAnatomy3DAtlas: React.FC<{station?:StationProps;initialRegion?:string}> = ({station,initialRegion}) => {
  const targetId=station?.target
  const [context,setContext]=useState(true)
  // Thin catalog + active region manifest (loaded on demand)
  const [catalog, setCatalog] = useState<AtlasCatalog | null>(null);
  const [activeRegionId, setActiveRegionId] = useState<string>(station?.region ?? initialRegion ?? 'upper_limb');
  const [regionManifest, setRegionManifest] = useState<RegionManifest | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingRegion, setLoadingRegion] = useState(false);
  const [loadedCount, setLoadedCount] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const [loadMs, setLoadMs] = useState<number | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [renderedIdsVersion, setRenderedIdsVersion] = useState(0);

  // Interactive viewer state
  const [sideFilter, setSideFilter] = useState<'right' | 'left' | 'both'>('both');
  const [visibleSystems, setVisibleSystems] = useState<Record<string, boolean>>({});
  const [muscleOpacity, setMuscleOpacity] = useState<number>(0.85);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isolatedId, setIsolatedId] = useState<string | null>(null);
  const [hiddenIds, setHiddenIds] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [nameDisplay, setNameDisplay] = useState<'bilingual' | 'en' | 'hidden'>('bilingual');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showMissingDrawer, setShowMissingDrawer] = useState(false);
  const [showOfflineDrawer, setShowOfflineDrawer] = useState(false);

  // Manual anatomical verification & Quiz state (max 10 per round, Test Mode supported)
  const [manualReviews, setManualReviews] = useState<Record<string, boolean>>(() => loadManualReviews());
  const [spotterMode, setSpotterMode] = useState<SpotterMode>('explore');
  const [testMode, setTestMode] = useState(false);
  const [quizPool, setQuizPool] = useState<AnatomyStructureEntry[]>([]);
  const [quizIndex, setQuizIndex] = useState(0);
  const [activeQuiz, setActiveQuiz] = useState<QuizCard | null>(null);
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [quizFeedback, setQuizFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [timedLeftSec, setTimedLeftSec] = useState<number>(0);
  const [timedScore, setTimedScore] = useState({ correct: 0, total: 0 });
  const [spotterStats, setSpotterStats] = useState<Record<string, SpotterStatRecord>>(() => loadSpotterStats());
  const [quizNotice, setQuizNotice] = useState<string | null>(null);

  // Per-region iPad offline cache state
  const [offlineStore, setOfflineStore] = useState<OfflineMetaStore>(() => loadOfflineMetaStore());
  const [offlineBusyRegion, setOfflineBusyRegion] = useState<string | null>(null);
  const [offlineProgress, setOfflineProgress] = useState<{ done: number; total: number; bytes: number } | null>(null);
  const [offlineMsg, setOfflineMsg] = useState<string | null>(null);
  const [storageQuota, setStorageQuota] = useState<{ usageMb: string; quotaMb: string } | null>(null);
  const offlineAbortRef = useRef<AbortController | null>(null);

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
  const regionReqSeqRef = useRef(0);

  // 1. Load thin catalog on mount (NEVER downloads whole body!)
  useEffect(() => {
    if(targetId)return
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('./anatomy/atlas-catalog.json');
        if (!res.ok) throw new Error(`無法讀取 atlas-catalog.json (HTTP ${res.status})`);
        const data = (await res.json()) as AtlasCatalog;
        if (!cancelled) setCatalog(data);
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : '載入全身解剖目錄失敗');
      }
    })();
    if (navigator.storage?.estimate) {
      navigator.storage
        .estimate()
        .then((est) => {
          if (est.quota) {
            setStorageQuota({
              usageMb: ((est.usage ?? 0) / (1024 * 1024)).toFixed(1),
              quotaMb: (est.quota / (1024 * 1024)).toFixed(0),
            });
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, []);

  // 2. Load active region manifest ON DEMAND with AbortController & stale-response cancellation
  const loadRegionManifest = useCallback(
    async (regionId: string) => {
      const seq = ++regionReqSeqRef.current;
      const ctrl = new AbortController();
      setLoadingRegion(true);
      setLoadError(null);
      setSelectedId(null);
      setIsolatedId(null);
      setHiddenIds({});
      setSpotterMode('explore');
      setActiveQuiz(null);
      setQuizNotice(null);

      try {
        const res = await fetch(`./anatomy/regions/${regionId}.json`, { signal: ctrl.signal });
        if (!res.ok) throw new Error(`無法載入分區清單 ${regionId} (HTTP ${res.status})`);
        const data = (await res.json()) as RegionManifest;
        if (seq !== regionReqSeqRef.current) return; // stale response discarded
        setRegionManifest(data);
        const sysInit: Record<string, boolean> = {};
        Object.keys(data.stats.systems).forEach((sys) => {
          sysInit[sys] = true;
        });
        setVisibleSystems(sysInit);
      } catch (err) {
        if (seq !== regionReqSeqRef.current) return;
        setLoadError(err instanceof Error ? err.message : '載入分區資料失敗');
      } finally {
        if (seq === regionReqSeqRef.current) setLoadingRegion(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadRegionManifest(activeRegionId);
  }, [activeRegionId, loadRegionManifest]);

  // Reviewed structure IDs: preserves original upper_limb verified items + user manual confirmations
  const reviewedIdSet = useMemo(() => {
    const set = new Set<string>();
    if (regionManifest) {
      for (const s of regionManifest.structures) {
        const preVerified =
          regionManifest.region_id === 'upper_limb' ||
          s.anatomical_verification_status === 'verified' ||
          s.anatomical_verification_status === 'verified_by_user';
        const userFlag = manualReviews[s.structure_id];
        if (userFlag === true || (userFlag !== false && preVerified)) {
          set.add(s.structure_id);
        }
      }
    }
    return set;
  }, [regionManifest, manualReviews]);

  // Structures matching current laterality filter via Stage 12 `matchesSide12`
  const activeStructures = useMemo(() => {
    if (!regionManifest) return [];
    const candidates=regionManifest.structures.filter((s) => matchesSide12(s.laterality, sideFilter));
    if(!targetId)return candidates;
    const target=candidates.find(s=>s.structure_id===targetId)
    if(!target)return []
    const distance=(s:AnatomyStructureEntry)=>Math.hypot(...s.centroid_m.map((x,i)=>x-target.centroid_m[i]))
    const nearby=candidates.filter(s=>s!==target && (s.laterality===target.laterality || s.laterality==='midline'))
      .sort((a,b)=>distance(a)-distance(b)).slice(0,6)
    return [target,...nearby]
  }, [regionManifest, sideFilter,targetId]);

  const visibleStructures = useMemo(() => {
    return activeStructures.filter(
      (s) =>
        visibleSystems[s.system] !== false &&
        !hiddenIds[s.structure_id] &&
        (!isolatedId || isolatedId === s.structure_id)
    );
  }, [activeStructures, visibleSystems, hiddenIds, isolatedId]);

  // Eligible quiz pool via Stage 12 `eligibleAtlas12` (rendered + visible + reviewed + unique ID)
  const renderedVisibleIdSet = useMemo(() => {
    void renderedIdsVersion;
    const set = new Set<string>();
    loadedObjectsRef.current.forEach((obj, sid) => {
      if (obj.visible) set.add(sid);
    });
    return set;
  }, [renderedIdsVersion, visibleStructures, loadedCount]);

  const eligibleQuizStructures = useMemo(() => {
    if (!regionManifest) return [];
    return eligibleAtlas12(visibleStructures, renderedVisibleIdSet, reviewedIdSet);
  }, [regionManifest, visibleStructures, renderedVisibleIdSet, reviewedIdSet]);

  const selectedStructure = useMemo(
    () => regionManifest?.structures.find((s) => s.structure_id === selectedId) ?? null,
    [regionManifest, selectedId]
  );

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !regionManifest) return [];
    return regionManifest.structures
      .filter(
        (s) =>
          s.name_en.toLowerCase().includes(q) ||
          s.name_zh.toLowerCase().includes(q) ||
          s.fma_ids.some((f) => f.toLowerCase().includes(q))
      )
      .slice(0, 10);
  }, [regionManifest, searchQuery]);

  // Dynamic camera framing using Stage 12 `regionFrame12` (NEVER moves meshes, NEVER hardcodes upper-limb coords!)
  const frameCameraToEntries = useCallback(
    (entries: AnatomyStructureEntry[], view: 'anterior' | 'posterior' | 'lateral' = 'anterior') => {
      const cam = cameraRef.current;
      const ctrl = controlsRef.current;
      const mount = mountRef.current;
      if (!cam || !ctrl || !mount) return;
      const w = mount.clientWidth || 720;
      const h = mount.clientHeight || 520;
      const aspect = w / Math.max(1, h);
      const frame = regionFrame12(entries, cam.fov, aspect);
      if (!frame) return;

      const { center, radius, distance } = frame;
      const [cx, cy, cz] = center;
      cam.near = Math.max(0.005, distance * 0.02);
      cam.far = Math.max(10, distance + radius * 8);
      cam.aspect = aspect;
      cam.updateProjectionMatrix();

      ctrl.target.set(cx, cy, cz);
      ctrl.minDistance = Math.max(0.05, radius * 0.35);
      ctrl.maxDistance = Math.max(2.5, distance * 3.5);

      if (view === 'posterior') {
        cam.position.set(cx, cy + radius * 0.08, cz - distance);
      } else if (view === 'lateral') {
        const sign = cx >= 0 ? 1 : -1;
        cam.position.set(cx + sign * distance, cy + radius * 0.05, cz + distance * 0.12);
      } else {
        cam.position.set(cx, cy + radius * 0.08, cz + distance);
      }
      ctrl.update();
    },
    []
  );

  // 3. Initialize Three.js WebGL scene once
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const width = mount.clientWidth || 720;
    const height = mount.clientHeight || 520;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#eef3f9');
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.01, 20);
    camera.position.set(0, 1.0, 1.5);
    cameraRef.current = camera;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    mount.innerHTML = '';
    mount.appendChild(renderer.domElement);
    rendererRef.current = renderer;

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
      cameraRef.current.aspect = w / Math.max(1, h);
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      controls.dispose();
      loadedObjectsRef.current.forEach((obj) => disposeObject3D(obj));
      loadedObjectsRef.current.clear();
      renderer.dispose();
    };
  }, []);

  // 4. On-demand GLB loading for active region + GPU disposal of previous region's unused meshes
  useEffect(() => {
    if (!regionManifest || !sceneRef.current || webglUnavailable) return;
    const scene = sceneRef.current;
    const loader = new GLTFLoader();
    const startTs = performance.now();
    let cancelled = false;

    const activeIds = new Set(activeStructures.map((s) => s.structure_id));
    // Dispose & remove meshes no longer in the active region / side selection (free GPU memory!)
    loadedObjectsRef.current.forEach((obj, sid) => {
      if (!activeIds.has(sid)) {
        scene.remove(obj);
        disposeObject3D(obj);
        loadedObjectsRef.current.delete(sid);
      }
    });

    const toLoad = activeStructures.filter((s) => !loadedObjectsRef.current.has(s.structure_id));
    let done = activeStructures.length - toLoad.length;
    let failed = 0;
    setLoadedCount(done);
    setFailedCount(0);

    if (toLoad.length === 0) {
      setRenderedIdsVersion((v) => v + 1);
      frameCameraToEntries(targetId?activeStructures.slice(0,1):activeStructures, 'anterior');
      return;
    }

    const loadOne = (entry: AnatomyStructureEntry) =>
      new Promise<void>((resolve) => {
        loader.load(
          entry.glb_relative_url,
          (gltf) => {
            if (cancelled) {
              disposeObject3D(gltf.scene);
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
                const mat = new THREE.MeshStandardMaterial({
                  color: targetId ? (targetId===entry.structure_id?0x0071ba:0x7489a2) : systemColorHex(entry.system),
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
          () => {
            if (!cancelled) {
              failed += 1;
              setFailedCount(failed);
            }
            resolve();
          }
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
        setRenderedIdsVersion((v) => v + 1);
        frameCameraToEntries(targetId?activeStructures.slice(0,1):activeStructures, 'anterior');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [regionManifest, activeStructures, webglUnavailable, frameCameraToEntries]);

  // 5. Sync visibility, layer opacity, isolation & selection highlight onto Three.js meshes
  useEffect(() => {
    loadedObjectsRef.current.forEach((obj, sid) => {
      const sys = obj.userData.system as string;
      const lat = obj.userData.laterality as AtlasSide12;
      const sideOk = matchesSide12(lat, sideFilter);
      const sysOk = visibleSystems[sys] !== false;
      const hidden = Boolean(hiddenIds[sid]);
      const isolatedOk = !isolatedId || isolatedId === sid;

      obj.visible = sideOk && sysOk && !hidden && isolatedOk && (!targetId||context||sid===targetId);

      const isSelected =
        sid === selectedId ||
        (activeQuiz && spotterMode === 'identify_3d' && sid === activeQuiz.structureId);

      obj.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          const mat = mesh.material as THREE.MeshStandardMaterial;
          if (!mat) return;
          const isMuscle = sys === 'Muscular System';
          const ghost=!!targetId && sid!==targetId
          mat.transparent = ghost || (!targetId && isMuscle && muscleOpacity < 0.99);
          mat.depthWrite=!ghost
          mat.opacity = ghost ? 0.16 : !targetId && isMuscle ? muscleOpacity : 1.0;
          mat.emissive.setHex(isSelected ? 0x1e6091 : 0x000000);
          mat.emissiveIntensity = isSelected ? 0.55 : 0.0;
          mat.needsUpdate = true;
        }
      });
    });
    setRenderedIdsVersion((v) => v + 1);
  }, [sideFilter, visibleSystems, hiddenIds, isolatedId, selectedId, muscleOpacity, activeQuiz, spotterMode,context,targetId,loadedCount]);

  // Helper: record formal stat ONLY when NOT in testMode and NOT duplicate submission
  const recordAttempt = useCallback(
    (structureId: string, correct: boolean) => {
      if (testMode) return;
      setSpotterStats((prev) => {
        const cur = prev[structureId] ?? { attempts: 0, wrong: 0, nextDueIso: new Date().toISOString() };
        const nextDays = correct ? 3 : 1;
        const nextDue = new Date(Date.now() + nextDays * 86400_000).toISOString();
        const updated = {
          ...prev,
          [structureId]: {
            attempts: cur.attempts + 1,
            wrong: cur.wrong + (correct ? 0 : 1),
            nextDueIso: nextDue,
          },
        };
        try {
          localStorage.setItem(SPOTTER_STATS_KEY, JSON.stringify(updated));
        } catch {
          // ignore
        }
        return updated;
      });
    },
    [testMode]
  );

  // Build quiz card for item at idx in pool
  const openQuizCard = useCallback(
    (pool: AnatomyStructureEntry[], idx: number, mode: SpotterMode) => {
      const target = pool[idx];
      if (!target) return;
      // Verify target is rendered & visible before starting countdown
      const obj = loadedObjectsRef.current.get(target.structure_id);
      if (!obj || !obj.visible) {
        setQuizNotice('目標構造尚未在畫面可見，無法計分出題。請確認該系統未隱藏。');
        return;
      }

      setQuizSubmitted(false);
      setQuizFeedback(null);
      setSelectedId(mode === 'hide_name_click' ? null : target.structure_id);
      frameCameraToEntries([target], 'anterior');

      if (mode === 'hide_name_click') {
        setActiveQuiz({
          id: `q_${target.structure_id}_${idx}`,
          structureId: target.structure_id,
          prompt: `請在 3D 畫面中直接點選：${target.name_zh}（${target.name_en}）`,
          correctAnswer: `${target.name_zh} (${target.name_en})`,
          explanation: target.education.clinical_correlation || `${target.name_zh}（${target.fma_ids.join(', ')}）`,
          clickTargetStructureId: target.structure_id,
        });
      } else {
        const distractors = pool
          .filter((s) => s.structure_id !== target.structure_id)
          .slice(0, 3)
          .map((s) => `${s.name_zh} (${s.name_en})`);
        const correctLabel = `${target.name_zh} (${target.name_en})`;
        const options = [correctLabel, ...distractors].sort(() => Math.random() - 0.5);
        setActiveQuiz({
          id: `q_${target.structure_id}_${idx}`,
          structureId: target.structure_id,
          prompt: '請辨認 3D 畫面中藍色高亮的解剖構造名稱（不得依檔名猜測）：',
          options,
          correctAnswer: correctLabel,
          explanation: target.education.clinical_correlation || `${target.name_zh}（${target.fma_ids.join(', ')}）`,
        });
      }
      if (mode === 'timed_spotter') {
        setTimedLeftSec(20);
      }
    },
    [frameCameraToEntries]
  );

  // Start a quiz round (max 10 questions, strictly from `eligibleAtlas12` pool!)
  const startQuizRound = useCallback(
    (mode: SpotterMode) => {
      setQuizNotice(null);
      if (mode === 'explore') {
        setSpotterMode('explore');
        setActiveQuiz(null);
        setQuizFeedback(null);
        return;
      }
      if (eligibleQuizStructures.length === 0) {
        setSpotterMode('explore');
        setActiveQuiz(null);
        setQuizNotice(
          `目前分區「${regionManifest?.name_zh ?? activeRegionId}」尚無「已載入可見且本人已核對」的可出題構造（待核對 ${
            visibleStructures.length
          } 項）。請先點選構造並按「本人標記為已核對」，或切換至已核對的上肢分區。`
        );
        return;
      }
      const shuffled = [...eligibleQuizStructures].sort(() => Math.random() - 0.5).slice(0, 10);
      setSpotterMode(mode);
      setQuizPool(shuffled);
      setQuizIndex(0);
      setTimedScore({ correct: 0, total: 0 });
      openQuizCard(shuffled, 0, mode);
    },
    [eligibleQuizStructures, regionManifest, activeRegionId, visibleStructures.length, openQuizCard]
  );

  // Countdown timer for timed_spotter (only ticks when target is loaded & not yet submitted)
  useEffect(() => {
    if (spotterMode !== 'timed_spotter' || !activeQuiz || quizSubmitted || timedLeftSec <= 0) return;
    const t = window.setTimeout(() => setTimedLeftSec((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [spotterMode, activeQuiz, quizSubmitted, timedLeftSec]);

  useEffect(() => {
    if (spotterMode === 'timed_spotter' && activeQuiz && !quizSubmitted && timedLeftSec === 0) {
      setQuizSubmitted(true);
      setTimedScore((sc) => ({ ...sc, total: sc.total + 1 }));
      recordAttempt(activeQuiz.structureId, false);
      setQuizFeedback({ ok: false, text: `時間到！正確答案：${activeQuiz.correctAnswer}｜${activeQuiz.explanation}` });
    }
  }, [spotterMode, activeQuiz, quizSubmitted, timedLeftSec, recordAttempt]);

  // 6. Raycast click / tap on actual canvas bounding rect (handles touch, hidden & transparent meshes)
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerDownPosRef.current || !rendererRef.current || !cameraRef.current || !sceneRef.current) return;
    const dx = e.clientX - pointerDownPosRef.current.x;
    const dy = e.clientY - pointerDownPosRef.current.y;
    pointerDownPosRef.current = null;
    if (Math.hypot(dx, dy) > 8) return; // drag orbit, not tap/click

    const rect = rendererRef.current.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    raycasterRef.current.setFromCamera(ndc, cameraRef.current);

    const visibleRoots: THREE.Object3D[] = [];
    loadedObjectsRef.current.forEach((obj) => {
      if (obj.visible) visibleRoots.push(obj);
    });
    const hits = raycasterRef.current.intersectObjects(visibleRoots, true);
    const hitObj = hits.find((h) => h.object.visible && h.object.userData?.structureId);
    if (!hitObj) return;

    const sid = hitObj.object.userData.structureId as string;

    if (spotterMode === 'hide_name_click' && activeQuiz && !quizSubmitted) {
      const ok = sid === activeQuiz.clickTargetStructureId;
      setQuizSubmitted(true);
      setTimedScore((sc) => ({ correct: sc.correct + (ok ? 1 : 0), total: sc.total + 1 }));
      recordAttempt(activeQuiz.structureId, ok);
      const clickedEntry = regionManifest?.structures.find((s) => s.structure_id === sid);
      setQuizFeedback({
        ok,
        text: ok
          ? `點選正確！${activeQuiz.correctAnswer}｜${activeQuiz.explanation}`
          : `您點選了「${clickedEntry?.name_zh ?? sid}」，正確目標為「${activeQuiz.correctAnswer}」。${activeQuiz.explanation}`,
      });
      setSelectedId(activeQuiz.structureId);
      return;
    }

    setSelectedId(sid);
  };

  // Manual review toggle for a structure (never auto-conflates conversion with manual verification!)
  const toggleManualReview = (structureId: string, currentlyReviewed: boolean) => {
    setManualReviews((prev) => {
      const next = { ...prev, [structureId]: !currentlyReviewed };
      try {
        localStorage.setItem(MANUAL_REVIEWS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Offline Pack actions
  const handleDownloadRegionOffline = async (regionSummary: CatalogRegionSummary) => {
    setOfflineMsg(null);
    setOfflineBusyRegion(regionSummary.region_id);
    const ctrl = new AbortController();
    offlineAbortRef.current = ctrl;
    try {
      const res = await fetch(regionSummary.manifest_url, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`無法讀取分區清單 (HTTP ${res.status})`);
      const m = (await res.json()) as RegionManifest;
      const files = m.structures.map((s) => ({
        url: s.glb_relative_url,
        sha256: s.glb_sha256 ?? '',
        bytes: s.glb_bytes,
        structure_id: s.structure_id,
      }));
      const state = await downloadAnatomyRegionPack({
        regionId: regionSummary.region_id,
        manifestUrl: regionSummary.manifest_url,
        manifestVersion: m.manifest_version,
        files,
        signal: ctrl.signal,
        onProgress: (done, total, bytes) => setOfflineProgress({ done, total, bytes }),
      });
      setOfflineStore(loadOfflineMetaStore());
      setOfflineMsg(
        state.verifiedComplete
          ? `✓ 已完成「${regionSummary.name_zh}」離線包下載並通過 SHA-256 完整性校驗（${state.downloadedUrls.length} 檔，${formatMb(state.downloadedBytes)}）。`
          : state.lastError || '下載尚未完成，可隨時續傳。'
      );
    } catch (err) {
      setOfflineMsg(`下載中斷：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      offlineAbortRef.current = null;
      setOfflineBusyRegion(null);
      setOfflineProgress(null);
    }
  };

  const handleVerifyRegionOffline = async (regionId: string, nameZh: string) => {
    const res = await verifyAnatomyRegionOfflineIntegrity(regionId);
    setOfflineStore(loadOfflineMetaStore());
    setOfflineMsg(
      res.complete
        ? `✓ 「${nameZh}」離線完整性通過（${res.presentCount}/${res.expectedCount} 檔 SHA-256 吻合）。`
        : `⚠ 「${nameZh}」離線檔案不完整（${res.presentCount}/${res.expectedCount}，缺 ${res.missingUrls.length} 檔），請點「續傳／補齊」。`
    );
  };

  const handleDeleteRegionOffline = async (regionId: string, nameZh: string) => {
    const res = await deleteAnatomyRegionPack(regionId);
    setOfflineStore(loadOfflineMetaStore());
    setOfflineMsg(
      `已刪除「${nameZh}」離線快取 ${res.deletedCount} 檔${
        res.preservedSharedCount > 0 ? `（保留 ${res.preservedSharedCount} 個其他已下載分區共用之跨區檔案）` : ''
      }。`
    );
  };

  const frameReady=!!targetId && loadedObjectsRef.current.has(targetId) && loadedCount+failedCount===activeStructures.length
  const frameFailed=!!targetId && (webglUnavailable || (!!loadError&&!regionManifest&&!loadingRegion) || (!!regionManifest && loadedCount+failedCount===activeStructures.length && !frameReady))
  const ready=station?.onReady,unavailable=station?.onUnavailable
  useEffect(()=>{
    if(frameFailed){unavailable?.();return}
    if(!frameReady || !ready)return
    const id=requestAnimationFrame(()=>ready())
    return ()=>cancelAnimationFrame(id)
  },[frameReady,frameFailed,ready,unavailable])
  if(station)return <section className="stack-xs">
    <div ref={mountRef} style={{width:'100%',height:'clamp(240px,40vh,440px)',borderRadius:14,overflow:'hidden',touchAction:'none'}}/>
    {frameFailed?<div role="alert">3D 模型未能顯示。請檢查 WebGL 或分區離線包，本題不計分。</div>:!frameReady?<small>正在載入模型，尚未開始計時…</small>:
      <div className="row" style={{gap:6,flexWrap:'wrap'}}>
        <button className="btn btn-sm" onClick={()=>setContext(v=>!v)}>{context?'單獨顯示':'顯示鄰近構造'}</button>
        <button className="btn btn-sm" onClick={()=>frameCameraToEntries(activeStructures.slice(0,1),'anterior')}>前面觀</button>
        <button className="btn btn-sm" onClick={()=>frameCameraToEntries(activeStructures.slice(0,1),'posterior')}>後面觀</button>
        <button className="btn btn-sm" onClick={()=>frameCameraToEntries(activeStructures.slice(0,1),'lateral')}>側面觀</button>
        {failedCount>0&&<small>部分鄰近構造未載入</small>}
      </div>}
    <small>藍色為目標，灰色為位置參考。拖曳旋轉，雙指縮放。<a href="./anatomy/ATTRIBUTION.md" target="_blank" rel="noreferrer">BodyParts3D © DBCLS · CC BY 4.0</a></small>
  </section>

  const activeCatalogSummary = catalog?.regions.find((r) => r.region_id === activeRegionId) ?? null;
  const pendingReviewCount = Math.max(0, activeStructures.length - activeStructures.filter((s) => reviewedIdSet.has(s.structure_id)).length);
  const missingCount = regionManifest?.missing_structures.length ?? activeCatalogSummary?.missing_count ?? 0;

  return (
    <div ref={containerRef} className="stack-md" id="real-anatomy-3d-atlas">
      {/* Top Attribution & Global Whole-Body Summary */}
      <div className="card stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h2 className="section-title" style={{ margin: 0 }}>
              <Layers size={18} /> 全身分區 3D 真實解剖圖譜（BodyParts3D 4.0 · CC BY 4.0）
            </h2>
            <div className="small muted">
              統一世界座標系（<code>(x/1000, z/1000, -y/1000)</code>，零單體歸零）· 按需載入分區 · 全球唯一構造{' '}
              <strong>{catalog?.global_stats.unique_structure_count ?? '…'}</strong> 項（
              {catalog ? formatMb(catalog.global_stats.total_unique_glb_bytes) : '…'}）
            </div>
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button
              id="btn-atlas-offline-drawer"
              className={`btn btn-sm ${showOfflineDrawer ? 'btn-primary' : ''}`}
              style={{ minHeight: 38 }}
              onClick={() => setShowOfflineDrawer((v) => !v)}
            >
              <HardDrive size={14} /> iPad 分區離線包
            </button>
            <button
              id="btn-atlas-missing-drawer"
              className={`btn btn-sm ${showMissingDrawer ? 'btn-primary' : ''}`}
              style={{ minHeight: 38 }}
              onClick={() => setShowMissingDrawer((v) => !v)}
            >
              <AlertTriangle size={14} /> 缺模型清單 ({missingCount})
            </button>
            <button
              className="btn btn-sm"
              style={{ minHeight: 38 }}
              onClick={() => {
                if (!document.fullscreenElement && containerRef.current?.requestFullscreen) {
                  void containerRef.current.requestFullscreen();
                  setIsFullscreen(true);
                } else if (document.fullscreenElement) {
                  void document.exitFullscreen();
                  setIsFullscreen(false);
                }
              }}
            >
              {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              {isFullscreen ? '離開全螢幕' : '全螢幕'}
            </button>
          </div>
        </div>

        {/* 8-Region On-Demand Selector Tabs */}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} role="tablist" aria-label="全身八大解剖分區">
          {(catalog?.regions ?? []).map((r) => {
            const isActive = r.region_id === activeRegionId;
            const offlineReady = offlineStore[r.region_id]?.verifiedComplete;
            return (
              <button
                key={r.region_id}
                id={`btn-region-${r.region_id}`}
                role="tab"
                aria-selected={isActive}
                className={`btn btn-sm ${isActive ? 'btn-primary' : ''}`}
                style={{ minHeight: 40 }}
                onClick={() => setActiveRegionId(r.region_id)}
              >
                {r.name_zh} ({r.structure_count})
                {offlineReady && <span title="已通過離線校驗"> ✓</span>}
              </button>
            );
          })}
        </div>

        {/* 4 Separated Status Indicators: 可檢視 / 可練習 / 待核對 / 缺模型 */}
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }} aria-label="分區四態統計">
          <span className="badge badge-navy">可檢視：{activeStructures.length} 項（已載入 {loadedCount}）</span>
          <span className="badge badge-ok">可練習：{eligibleQuizStructures.length} 項</span>
          <span className="badge badge-warn">待核對：{pendingReviewCount} 項</span>
          <span className="badge badge-danger">缺模型：{missingCount} 項（絕不以幾何體冒充）</span>
          {loadMs !== null && <span className="small muted">載入耗時：{loadMs} ms</span>}
          {failedCount > 0 && <span className="badge badge-danger">載入失敗：{failedCount} 項</span>}
        </div>
      </div>

      {/* iPad Per-Region Offline Pack Drawer */}
      {showOfflineDrawer && catalog && (
        <section className="card stack-sm small" id="atlas-offline-pack-panel">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
            <strong>
              <HardDrive size={15} style={{ verticalAlign: 'middle' }} /> iPad 分區離線包管理（獨立快取 <code>medatlas-anatomy-pack-v1</code>）
            </strong>
            {storageQuota && (
              <span className="muted">
                瀏覽器儲存空間：已用 {storageQuota.usageMb} MB ／ 可用配額 {storageQuota.quotaMb} MB
              </span>
            )}
          </div>
          <div className="muted">
            僅下載您勾選的分區，不會偷塞未選區域至快取。跨區共用構造（如髖骨、薦骨、脊髓）於刪除單一分區時會自動保留，不影響其他已下載分區。
          </div>
          {offlineMsg && <div className="notice-banner notice-ok">{offlineMsg}</div>}
          {offlineBusyRegion && offlineProgress && (
            <div className="notice-banner row-between">
              <span>
                下載中（{offlineBusyRegion}）：{offlineProgress.done} / {offlineProgress.total} 檔（
                {formatMb(offlineProgress.bytes)}）
              </span>
              <button className="btn btn-sm" onClick={() => offlineAbortRef.current?.abort()}>
                取消下載
              </button>
            </div>
          )}
          <div className="grid-2">
            {catalog.regions.map((r) => {
              const st = offlineStore[r.region_id];
              const isBusy = offlineBusyRegion === r.region_id;
              return (
                <div key={r.region_id} className="card-subtle stack-xs">
                  <div className="row-between">
                    <strong>
                      {r.name_zh}（{r.structure_count} 檔 · {formatMb(r.total_glb_bytes)}）
                    </strong>
                    <span className={`badge ${st?.verifiedComplete ? 'badge-ok' : st ? 'badge-warn' : ''}`}>
                      {st?.verifiedComplete
                        ? '已離線可用'
                        : st
                          ? `部分 (${st.downloadedUrls.length}/${r.structure_count})`
                          : '未下載'}
                    </span>
                  </div>
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <button
                      id={`btn-offline-dl-${r.region_id}`}
                      className="btn btn-sm btn-primary"
                      disabled={Boolean(offlineBusyRegion)}
                      onClick={() => void handleDownloadRegionOffline(r)}
                    >
                      <Download size={13} /> {isBusy ? '下載中…' : st?.verifiedComplete ? '重新驗證下載' : st ? '續傳／補齊' : '下載此區'}
                    </button>
                    {st && (
                      <>
                        <button
                          className="btn btn-sm"
                          disabled={Boolean(offlineBusyRegion)}
                          onClick={() => void handleVerifyRegionOffline(r.region_id, r.name_zh)}
                        >
                          <RefreshCw size={13} /> 完整性檢查
                        </button>
                        <button
                          id={`btn-offline-del-${r.region_id}`}
                          className="btn btn-sm"
                          disabled={Boolean(offlineBusyRegion)}
                          onClick={() => void handleDeleteRegionOffline(r.region_id, r.name_zh)}
                        >
                          <Trash2 size={13} /> 刪除本區
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Missing Structures Drawer (honest disclosure, zero fake primitives) */}
      {showMissingDrawer && (
        <section className="card stack-xs small" id="atlas-missing-panel">
          <strong>本分區確認缺模型項目（BodyParts3D 4.0 原檔無此構造，絕不以幾何體冒充）：</strong>
          {(regionManifest?.missing_structures ?? []).length === 0 ? (
            <div className="muted">本分區重點項目均具 BodyParts3D 4.0 真實模型。</div>
          ) : (
            (regionManifest?.missing_structures ?? []).map((m) => (
              <div key={m.group_id} className="card-subtle">
                <strong>
                  {m.name_zh} ({m.name_en})
                </strong>{' '}
                <span className="badge badge-danger">{m.system}</span>
                <div className="muted">{m.reason}</div>
              </div>
            ))
          )}
        </section>
      )}

      {/* Filter, Camera, Search & Quiz Control Bar */}
      <div className="card stack-sm">
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          {/* Side Filter using matchesSide12 */}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }} role="group" aria-label="側別篩選">
            <strong className="small">側別：</strong>
            {([
              ['both', '雙側與中線'],
              ['right', '右側＋中線'],
              ['left', '左側＋中線'],
            ] as const).map(([val, label]) => (
              <button
                key={val}
                id={`btn-side-${val}`}
                className={`btn btn-sm ${sideFilter === val ? 'btn-primary' : ''}`}
                onClick={() => setSideFilter(val)}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Camera Views using regionFrame12 */}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn btn-sm" onClick={() => frameCameraToEntries(visibleStructures, 'anterior')}>
              前觀
            </button>
            <button className="btn btn-sm" onClick={() => frameCameraToEntries(visibleStructures, 'posterior')}>
              後觀
            </button>
            <button className="btn btn-sm" onClick={() => frameCameraToEntries(visibleStructures, 'lateral')}>
              側觀
            </button>
            <button
              className="btn btn-sm"
              onClick={() => {
                setIsolatedId(null);
                setHiddenIds({});
                frameCameraToEntries(targetId?activeStructures.slice(0,1):activeStructures, 'anterior');
              }}
            >
              <RotateCcw size={13} /> 重新置中與還原
            </button>
          </div>
        </div>

        {/* System Visibility Toggles + Muscle Opacity + Name Display */}
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {Object.entries(regionManifest?.stats.systems ?? {}).map(([sys, cnt]) => {
              const on = visibleSystems[sys] !== false;
              return (
                <button
                  key={sys}
                  className={`btn btn-sm ${on ? 'btn-primary' : ''}`}
                  onClick={() => setVisibleSystems((prev) => ({ ...prev, [sys]: !on }))}
                >
                  {on ? <Eye size={13} /> : <EyeOff size={13} />} {sys} ({cnt})
                </button>
              );
            })}
          </div>
          <div className="row small" style={{ gap: 8, flexWrap: 'wrap' }}>
            <label className="row" style={{ gap: 4 }}>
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
            <select
              className="select"
              style={{ width: 130 }}
              value={nameDisplay}
              onChange={(e) => setNameDisplay(e.target.value as 'bilingual' | 'en' | 'hidden')}
            >
              <option value="bilingual">中英雙語</option>
              <option value="en">僅英文</option>
              <option value="hidden">隱藏名稱</option>
            </select>
          </div>
        </div>

        {/* Search & Quiz Mode Bar */}
        <div className="row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="row" style={{ gap: 6, flex: 1, minWidth: 220 }}>
            <Search size={15} />
            <input
              className="input"
              placeholder="搜尋本區構造（中文、英文或 FMA ID，例如 Femur / 心臟 / FMA7088）..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <label className="small row" style={{ gap: 4 }}>
              <input type="checkbox" checked={testMode} onChange={(e) => setTestMode(e.target.checked)} />
              測試模式（不改正式紀錄）
            </label>
            <button
              id="btn-atlas-quiz-identify"
              className={`btn btn-sm ${spotterMode === 'identify_3d' ? 'btn-primary' : ''}`}
              onClick={() => startQuizRound('identify_3d')}
            >
              <BookOpen size={13} /> 辨認出題（最多 10 題）
            </button>
            <button
              id="btn-atlas-quiz-click"
              className={`btn btn-sm ${spotterMode === 'hide_name_click' ? 'btn-primary' : ''}`}
              onClick={() => startQuizRound('hide_name_click')}
            >
              <Crosshair size={13} /> 反向點選
            </button>
            <button
              id="btn-atlas-quiz-timed"
              className={`btn btn-sm ${spotterMode === 'timed_spotter' ? 'btn-primary' : ''}`}
              onClick={() => startQuizRound('timed_spotter')}
            >
              <Timer size={13} /> 限時跑台
            </button>
            {spotterMode !== 'explore' && (
              <button className="btn btn-sm" onClick={() => startQuizRound('explore')}>
                結束測驗
              </button>
            )}
          </div>
        </div>

        {searchMatches.length > 0 && (
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {searchMatches.map((m) => (
              <button
                key={m.structure_id}
                className="btn btn-sm"
                onClick={() => {
                  setSelectedId(m.structure_id);
                  setSearchQuery('');
                  frameCameraToEntries([m], 'anterior');
                }}
              >
                {m.name_zh} ({m.name_en}) · {m.fma_ids[0]}
              </button>
            ))}
          </div>
        )}

        {quizNotice && (
          <div className="notice-banner notice-warn small" role="status">
            <AlertTriangle size={14} style={{ verticalAlign: 'middle' }} /> {quizNotice}
          </div>
        )}
        {loadError && (
          <div className="notice-banner notice-danger small row-between">
            <span>{loadError}</span>
            <button className="btn btn-sm" onClick={() => void loadRegionManifest(activeRegionId)}>
              重試載入
            </button>
          </div>
        )}
      </div>

      {/* Main 3D Stage + Inspector / Quiz Sidebar */}
      <div className="reader-layout">
        {/* Left: 3D WebGL Viewport (or accessible fallback list if WebGL unavailable) */}
        <section className="card stack-xs" style={{ padding: 10 }}>
          {webglUnavailable ? (
            <div className="stack-sm small" style={{ padding: 16 }}>
              <strong>此環境不支援 WebGL 3D 繪製，已切換為文字構造清單模式：</strong>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {visibleStructures.map((s) => (
                  <button key={s.structure_id} className="btn btn-sm" onClick={() => setSelectedId(s.structure_id)}>
                    {s.name_zh} ({s.name_en})
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div
              ref={mountRef}
              onPointerDown={handleCanvasPointerDown}
              onPointerUp={handleCanvasPointerUp}
              style={{
                width: '100%',
                height: isFullscreen ? '78vh' : 500,
                borderRadius: 10,
                overflow: 'hidden',
                cursor: spotterMode === 'hide_name_click' ? 'crosshair' : 'grab',
                touchAction: 'none',
                position: 'relative',
              }}
            />
          )}
          {loadingRegion && <div className="small muted">正在按需載入分區清單與真實 GLB 模型…</div>}
        </section>

        {/* Right: Active Quiz Card OR Structure Inspector & Manual Verification */}
        <aside className="card stack-sm">
          {spotterMode !== 'explore' && activeQuiz ? (
            <div className="stack-sm" id="atlas-active-quiz-panel">
              <div className="row-between">
                <strong>
                  3D 跑台測驗 · 第 {quizIndex + 1} / {quizPool.length} 題
                  {testMode ? '（測試模式）' : ''}
                </strong>
                {spotterMode === 'timed_spotter' && (
                  <span className={`badge ${timedLeftSec <= 5 ? 'badge-danger' : 'badge-navy'}`}>
                    剩餘 {timedLeftSec} 秒
                  </span>
                )}
              </div>
              <div className="small muted">
                得分：{timedScore.correct} / {timedScore.total}（重複提交不重複計分）
              </div>
              <div style={{ fontWeight: 600 }}>{activeQuiz.prompt}</div>

              {activeQuiz.options && (
                <div className="stack-xs">
                  {activeQuiz.options.map((opt) => (
                    <button
                      key={opt}
                      className="option-btn"
                      disabled={quizSubmitted}
                      onClick={() => {
                        if (quizSubmitted) return;
                        const ok = opt === activeQuiz.correctAnswer;
                        setQuizSubmitted(true);
                        setTimedScore((sc) => ({ correct: sc.correct + (ok ? 1 : 0), total: sc.total + 1 }));
                        recordAttempt(activeQuiz.structureId, ok);
                        setQuizFeedback({
                          ok,
                          text: ok
                            ? `答對！${activeQuiz.correctAnswer}｜${activeQuiz.explanation}`
                            : `答錯：您選了「${opt}」，正確答案為「${activeQuiz.correctAnswer}」。${activeQuiz.explanation}`,
                        });
                      }}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              )}

              {!quizSubmitted && spotterMode === 'hide_name_click' && (
                <div className="small muted">請直接在左側 3D 模型上點選目標構造（交卷後才顯示解析）。</div>
              )}

              {quizSubmitted && quizFeedback && (
                <div className={`notice-banner small ${quizFeedback.ok ? 'notice-ok' : 'notice-warn'}`}>
                  {quizFeedback.ok ? (
                    <CheckCircle2 size={14} style={{ verticalAlign: 'middle' }} />
                  ) : (
                    <XCircle size={14} style={{ verticalAlign: 'middle' }} />
                  )}{' '}
                  {quizFeedback.text}
                </div>
              )}

              {quizSubmitted && (
                <button
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    if (quizIndex + 1 < quizPool.length) {
                      const nextIdx = quizIndex + 1;
                      setQuizIndex(nextIdx);
                      openQuizCard(quizPool, nextIdx, spotterMode);
                    } else {
                      setSpotterMode('explore');
                      setActiveQuiz(null);
                      setQuizNotice(
                        `測驗完成！本輪得分 ${timedScore.correct} / ${quizPool.length}${
                          testMode ? '（測試模式：正式學習紀錄零變更）' : ''
                        }。`
                      );
                    }
                  }}
                >
                  {quizIndex + 1 < quizPool.length ? '下一題 →' : '完成本輪測驗'}
                </button>
              )}
            </div>
          ) : selectedStructure ? (
            <div className="stack-sm small" id="atlas-structure-inspector">
              <div className="row-between">
                <strong style={{ fontSize: '1rem' }}>
                  {nameDisplay === 'hidden'
                    ? '（已隱藏名稱）'
                    : nameDisplay === 'en'
                      ? selectedStructure.name_en
                      : `${selectedStructure.name_zh} (${selectedStructure.name_en})`}
                </strong>
                <span className={`badge ${reviewedIdSet.has(selectedStructure.structure_id) ? 'badge-ok' : 'badge-warn'}`}>
                  {reviewedIdSet.has(selectedStructure.structure_id) ? '已核對（可出題）' : '待核對（僅檢視）'}
                </span>
              </div>

              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className="badge badge-navy">{selectedStructure.system}</span>
                <span className="badge">側別：{selectedStructure.laterality}</span>
                <span className="badge">{selectedStructure.fma_ids.join(', ')}</span>
                {selectedStructure.shared_regions && selectedStructure.shared_regions.length > 1 && (
                  <span className="badge">跨區共用：{selectedStructure.shared_regions.join(' / ')}</span>
                )}
              </div>

              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <button
                  className="btn btn-sm btn-primary"
                  onClick={() =>
                    toggleManualReview(
                      selectedStructure.structure_id,
                      reviewedIdSet.has(selectedStructure.structure_id)
                    )
                  }
                >
                  <ShieldCheck size={13} />{' '}
                  {reviewedIdSet.has(selectedStructure.structure_id) ? '取消核對狀態' : '本人標記為已核對（納入出題）'}
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    setIsolatedId((cur) => (cur === selectedStructure.structure_id ? null : selectedStructure.structure_id))
                  }
                >
                  {isolatedId === selectedStructure.structure_id ? '取消單獨顯示' : '單獨顯示'}
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    setHiddenIds((prev) => ({ ...prev, [selectedStructure.structure_id]: true }));
                    setSelectedId(null);
                  }}
                >
                  隱藏此構造
                </button>
                <button className="btn btn-sm" onClick={() => frameCameraToEntries([selectedStructure], 'anterior')}>
                  聚焦此構造
                </button>
              </div>

              {selectedStructure.education.origin && (
                <div>
                  <strong>起點（Origin）：</strong> {selectedStructure.education.origin}
                </div>
              )}
              {selectedStructure.education.insertion && (
                <div>
                  <strong>止點（Insertion）：</strong> {selectedStructure.education.insertion}
                </div>
              )}
              {selectedStructure.education.innervation && (
                <div>
                  <strong>神經支配：</strong> {selectedStructure.education.innervation}
                </div>
              )}
              {selectedStructure.education.action && (
                <div>
                  <strong>主要動作：</strong> {selectedStructure.education.action}
                </div>
              )}
              {selectedStructure.education.clinical_correlation && (
                <div className="card-subtle">
                  <strong>臨床與解剖重點：</strong> {selectedStructure.education.clinical_correlation}
                </div>
              )}

              <div className="muted">
                模型檔案：{formatMb(selectedStructure.glb_bytes)} · {selectedStructure.face_count.toLocaleString()} 三角面 · 來源：BodyParts3D 4.0 (CC BY 4.0)
              </div>
              {spotterStats[selectedStructure.structure_id] && (
                <div className="muted">
                  個人練習統計：作答 {spotterStats[selectedStructure.structure_id].attempts} 次、錯{' '}
                  {spotterStats[selectedStructure.structure_id].wrong} 次
                </div>
              )}
            </div>
          ) : (
            <div className="stack-sm small">
              <strong>本區構造清單（點擊聚焦或直接點選左側 3D 模型）</strong>
              <div className="muted">
                目前分區：{regionManifest?.name_zh ?? activeRegionId} · 顯示 {visibleStructures.length} 項
              </div>
              <div style={{ maxHeight: 410, overflowY: 'auto' }} className="stack-xs">
                {visibleStructures.map((s) => (
                  <button
                    key={s.structure_id}
                    className="btn btn-sm"
                    style={{ justifyContent: 'space-between', textAlign: 'left' }}
                    onClick={() => {
                      setSelectedId(s.structure_id);
                      frameCameraToEntries([s], 'anterior');
                    }}
                  >
                    <span>
                      {nameDisplay === 'hidden'
                        ? '（已隱藏）'
                        : nameDisplay === 'en'
                          ? s.name_en
                          : `${s.name_zh} (${s.name_en})`}
                    </span>
                    <span className={`badge ${reviewedIdSet.has(s.structure_id) ? 'badge-ok' : 'badge-warn'}`}>
                      {reviewedIdSet.has(s.structure_id) ? '可練' : '待核'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
