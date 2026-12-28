/**
 * MedAtlas 2.1 — Section D: Real Histology Slide OSPE Zero-Question Funnel Diagnostics
 *
 * Pure diagnostic inspector explaining clearly why a slide pool produces 0 (or fewer than requested)
 * OSPE stations, identifying the FIRST blocking stage and exact actionable next steps.
 */

export type OspeQuestionMode = 'verified_pin' | 'same_image_switch_structure' | 'click_structure_by_name';

export interface SlideCandidateInput {
  id: string;
  hasReadableBlob: boolean;
  isCorrupted?: boolean;
  isReferenceOnly?: boolean;
  isDuplicate?: boolean;
  inSelectedScope: boolean;
  verificationStatus: string;
  verifiedPinCount: number;
  verifiedRegionCount: number;
  hasConfirmedMask?: boolean;
}

export interface FunnelStageCount {
  key: string;
  label: string;
  passed: number;
  excluded: number;
  remediationHint?: string;
}

export interface OspeDiagnosisReport {
  mode: OspeQuestionMode;
  requestedStations: number;
  availableStations: number;
  totalImages: number;
  firstBlockingStage: string | null;
  stages: FunnelStageCount[];
  exclusionsByReason: Record<string, number>;
  summaryText: string;
}

export function diagnoseOspeZeroQuestions(
  slides: readonly SlideCandidateInput[],
  mode: OspeQuestionMode,
  requestedStations = 5
): OspeDiagnosisReport {
  const exclusionsByReason: Record<string, number> = {};
  const addExcl = (k: string) => {
    exclusionsByReason[k] = (exclusionsByReason[k] ?? 0) + 1;
  };

  let cur = [...slides];
  const stages: FunnelStageCount[] = [];

  const applyStage = (
    key: string,
    label: string,
    predicate: (s: SlideCandidateInput) => boolean,
    remediationHint: string
  ) => {
    const before = cur.length;
    const next = cur.filter((s) => {
      const ok = predicate(s);
      if (!ok) addExcl(key);
      return ok;
    });
    const excluded = before - next.length;
    stages.push({ key, label, passed: next.length, excluded, remediationHint });
    cur = next;
  };

  applyStage(
    'readable_blob',
    '檔案可讀且未損毀',
    (s) => s.hasReadableBlob && !s.isCorrupted,
    '重新連結遺失或損毀的原始切片影像檔。'
  );
  applyStage(
    'non_duplicate',
    '非重複影像',
    (s) => !s.isDuplicate,
    '已自動去重，保留主版本避免重複出題。'
  );
  applyStage(
    'in_scope',
    '符合所選課程／考試範圍',
    (s) => s.inSelectedScope,
    '調整範圍篩選或確認切片單元分類。'
  );
  applyStage(
    'non_reference',
    '非「僅供參考／答案圖」',
    (s) => !s.isReferenceOnly,
    '參考／答案圖僅供檢討，禁止直接進入正式跑台。'
  );
  applyStage(
    'approved',
    '已完成人工審核（未含洩題遮罩缺漏）',
    (s) =>
      s.verificationStatus === 'mask_confirmed_exam_ready' ||
      s.verificationStatus === 'approved' ||
      Boolean(s.hasConfirmedMask),
    '請於圖庫中手動確認答案遮罩並勾選審核完成。'
  );

  if (mode === 'verified_pin') {
    applyStage(
      'mode_eligible',
      '至少 1 個已核對針點構造',
      (s) => s.verifiedPinCount >= 1,
      '請在該切片上標記並核對至少一個針點構造。'
    );
  } else if (mode === 'same_image_switch_structure') {
    applyStage(
      'mode_eligible',
      '同圖至少 2 個不同已核對構造',
      (s) => s.verifiedPinCount >= 2,
      '此模式需要同張切片具備 2 個以上不同已核對構造。'
    );
  } else {
    applyStage(
      'mode_eligible',
      '至少 1 個已核對可點選區域（看名點圖）',
      (s) => s.verifiedRegionCount >= 1,
      '請為此切片建立並核對至少一個可點選構造區域。'
    );
  }

  const availableStations = cur.length;
  const firstBlocking =
    availableStations === 0
      ? stages.find((st) => st.passed === 0 && st.excluded > 0)?.label ??
        (slides.length === 0 ? '圖庫為空（0 張影像）' : null)
      : availableStations < requestedStations
        ? stages.find((st) => st.excluded > 0)?.label ?? null
        : null;

  const summaryText =
    slides.length === 0
      ? '圖庫目前無切片影像，請先匯入本機圖片或連結 Google Drive 教材庫。'
      : availableStations === 0
        ? `目前符合條件之可用站數為 0（共 ${slides.length} 張）。第一個阻斷點：${firstBlocking ?? '請檢查範圍與審核狀態'}。`
        : availableStations < requestedStations
          ? `目前僅有 ${availableStations} 站可用（需求 ${requestedStations} 站），已依安全規則排除未合格切片。`
          : `共 ${availableStations} 站合格可用，可安心啟動跑台。`;

  return {
    mode,
    requestedStations,
    availableStations,
    totalImages: slides.length,
    firstBlockingStage: firstBlocking,
    stages,
    exclusionsByReason,
    summaryText,
  };
}
