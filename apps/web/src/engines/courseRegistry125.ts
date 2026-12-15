/**
 * Stage 12.5 — Data-Driven Dynamic Course Registry & Multi-Label Classifier
 *
 * - Supports all existing courses (微免, INT, MUS, INF, PUL, 組織實驗, 大體實驗, 神解, 微免實驗, 病理實驗, 生理實驗)
 *   AND any newly discovered / custom courses without hardcoded exclusions.
 * - Fixes single-keyword misclassification:
 *   * INF virus lecture != 微免
 *   * PUL lung histology slide -> both PUL and 組織學實驗
 *   * 神經解剖 != MUS (even though it contains 解剖)
 *   * "跑台" indicates exam format, NOT automatically 大體解剖
 * - Supports user-defined folder rules ("往後套用這個資料夾") scoped to (accountKey, rootFolderId).
 */

export interface CourseClassificationResult {
  primaryCourseId: string;
  courseIds: string[];
  courseLabel: string;
  isLab: boolean;
  isUnclassified: boolean;
  matchedRule: 'user_folder_rule' | 'path_and_title_rules' | 'unclassified_fallback';
}

export interface UserFolderCourseRule {
  id: string; // `${scopeKey}::${folderPath}`
  scopeKey: string;
  folderPath: string;
  courseId: string;
  courseLabel: string;
  updatedAt: string;
}

export interface DynamicCourseDefinition {
  id: string;
  label: string;
  aliases: string[];
  isLab?: boolean;
}

export const BUILTIN_COURSE_REGISTRY: DynamicCourseDefinition[] = [
  { id: 'IMMUNO_MICRO', label: '微生物及免疫學', aliases: ['微免', '微生物', '免疫', 'immuno', 'micro', 'mhc', 'bcr', 'tcr'] },
  { id: 'INT', label: '基礎醫學整合 / 人體導論 (INT)', aliases: ['人導', '人體導論', '基礎醫學整合', 'int', '組織學', '胚胎'] },
  { id: 'MUS', label: '肌肉骨骼系統 (MUS)', aliases: ['肌骨', 'mus', '骨骼肌肉', '肌肉骨骼'] },
  { id: 'INF', label: '感染症與微生物 (INF)', aliases: ['inf', '感染', '傳染病', '感染症'] },
  { id: 'PUL', label: '呼吸系統 (PUL)', aliases: ['pul', '呼吸', '肺臟', '胸腔內科'] },
  { id: 'HISTOLOGY_LAB', label: '組織學實驗', aliases: ['組織學實驗', '組織實', 'histology lab'], isLab: true },
  { id: 'PATHOLOGY_LAB', label: '病理學實驗', aliases: ['病理學實驗', '病理實', 'pathology lab', '病理'], isLab: true },
  { id: 'GROSS_ANATOMY_LAB', label: '大體解剖學實驗', aliases: ['大體解剖', '大體實驗', 'gross anatomy'], isLab: true },
  { id: 'NEURO_ANATOMY_LAB', label: '神經解剖學', aliases: ['神經解剖', '神解', 'neuroanatomy'], isLab: true },
  { id: 'PHYSIOLOGY_LAB', label: '生理學實驗', aliases: ['生理學實驗', '生理實', 'physiology lab'], isLab: true },
  { id: 'MICRO_IMMUNO_LAB', label: '微免實驗', aliases: ['微免實驗', '微生物實驗', '免疫實驗'], isLab: true },
];

const FOLDER_RULES_KEY = 'medatlas_user_folder_course_rules_v1';

export function loadUserFolderCourseRules(scopeKey?: string): UserFolderCourseRule[] {
  try {
    const raw = localStorage.getItem(FOLDER_RULES_KEY);
    const all = raw ? (JSON.parse(raw) as UserFolderCourseRule[]) : [];
    return scopeKey ? all.filter((r) => r.scopeKey === scopeKey) : all;
  } catch {
    return [];
  }
}

export function saveUserFolderCourseRule(rule: UserFolderCourseRule): UserFolderCourseRule[] {
  const all = loadUserFolderCourseRules();
  const next = [...all.filter((r) => r.id !== rule.id), rule];
  try {
    localStorage.setItem(FOLDER_RULES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function removeUserFolderCourseRule(ruleId: string): UserFolderCourseRule[] {
  const next = loadUserFolderCourseRules().filter((r) => r.id !== ruleId);
  try {
    localStorage.setItem(FOLDER_RULES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

/**
 * Pure multi-label classifier shared across web & tested against identical cases as Windows sync.
 */
export function classifyMaterialCourse125(params: {
  folderPath: string;
  fileName: string;
  scopeKey?: string;
  userRules?: UserFolderCourseRule[];
}): CourseClassificationResult {
  const normPath = params.folderPath.normalize('NFKC');
  const normName = params.fileName.normalize('NFKC');
  const hay = `${normPath} / ${normName}`.toLowerCase();

  // 1. User-verified folder rule takes highest priority
  const rules = params.scopeKey ? (params.userRules ?? loadUserFolderCourseRules(params.scopeKey)) : [];
  const pathKey = normPath.toLowerCase().replace(/\/+$/, '');
  const matchedUserRule = rules
    .filter(r => r.scopeKey === params.scopeKey && typeof r.folderPath === 'string')
    .map(r => ({ r, prefix: r.folderPath.normalize('NFKC').toLowerCase().replace(/\/+$/, '') }))
    .filter(({ prefix }) => prefix && (pathKey === prefix || pathKey.startsWith(prefix + '/')))
    .sort((a, b) => b.prefix.length - a.prefix.length)[0]?.r;
  if (matchedUserRule) {
    return {
      primaryCourseId: matchedUserRule.courseId,
      courseIds: [matchedUserRule.courseId],
      courseLabel: matchedUserRule.courseLabel,
      isLab: matchedUserRule.courseId.endsWith('_LAB'),
      isUnclassified: false,
      matchedRule: 'user_folder_rule',
    };
  }

  const courseIds: string[] = [];
  let isLab = /實驗|跑台|ospe|spotter|玻片/.test(hay);

  // 2. Specific compound rules BEFORE generic keywords (prevents 神經解剖 -> MUS, INF 病毒 -> 微免, 跑台 -> 大體)
  if (/神經解剖|神解|neuroanatomy/.test(hay)) {
    courseIds.push('NEURO_ANATOMY_LAB');
    isLab = true;
  }
  if (/組織學實驗|組織實|histology\s*lab/.test(hay)) {
    courseIds.push('HISTOLOGY_LAB');
    isLab = true;
  }
  if (/病理學實驗|病理實|pathology\s*lab|病理/.test(hay)) {
    courseIds.push('PATHOLOGY_LAB');
    isLab = true;
  }
  if (/大體解剖|大體實驗|gross\s*anatomy/.test(hay)) {
    courseIds.push('GROSS_ANATOMY_LAB');
    isLab = true;
  }
  if (/生理學實驗|生理實|physiology\s*lab/.test(hay)) {
    courseIds.push('PHYSIOLOGY_LAB');
    isLab = true;
  }
  if (/微免實驗|微生物實驗|免疫實驗/.test(hay)) {
    courseIds.push('MICRO_IMMUNO_LAB');
    isLab = true;
  }

  // PUL + lung histology multi-label
  if (/\bpul\b|呼吸系統|呼吸內科/.test(hay)) {
    courseIds.push('PUL');
    if (/組織|切片|histology/.test(hay) && !courseIds.includes('HISTOLOGY_LAB')) {
      courseIds.push('HISTOLOGY_LAB');
      isLab = true;
    }
  }

  // INF (must not be swallowed by 微免 just because it mentions 病毒/細菌)
  if (/\binf\b|感染症|傳染病/.test(hay)) {
    courseIds.push('INF');
  } else if (/微免|微生物|免疫|\bimmuno\b|\bmicro\b|\bmhc\b|\bbcr\b|\btcr\b/.test(hay) && !courseIds.includes('MICRO_IMMUNO_LAB')) {
    courseIds.push('IMMUNO_MICRO');
  }

  if (/\bmus\b|肌骨|肌肉骨骼|骨骼肌肉/.test(hay)) {
    courseIds.push('MUS');
  }
  if (/\bint\b|人導|人體導論|基礎醫學整合/.test(hay)) {
    courseIds.push('INT');
  }

  // 3. Dynamic discovery: if folder path has a clear course folder name (e.g. "6. 藥理學" or "大三/心臟內科"),
  //    create a stable dynamic course ID instead of dropping it!
  if (courseIds.length === 0) {
    const segments = normPath
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s && s !== normName && !/^(考古共筆彙整|(?:\d+\.\s*)?大[一二三四五六][上下]?|上課簡報|共筆|筆記|考古|第一次考試|第二次考試)$/i.test(s));
    const candidate = segments[0];
    if (candidate && candidate.length >= 2 && candidate.length <= 32 && /[\p{L}\p{N}]/u.test(candidate)) {
      const slug = `CUSTOM_${candidate.replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '')}`;
      return {
        primaryCourseId: slug,
        courseIds: [slug],
        courseLabel: candidate,
        isLab,
        isUnclassified: false,
        matchedRule: 'path_and_title_rules',
      };
    }

    return {
      primaryCourseId: 'UNCLASSIFIED',
      courseIds: ['UNCLASSIFIED'],
      courseLabel: '未分類／待核對',
      isLab,
      isUnclassified: true,
      matchedRule: 'unclassified_fallback',
    };
  }

  const primary = courseIds[0];
  const def = BUILTIN_COURSE_REGISTRY.find((c) => c.id === primary);
  return {
    primaryCourseId: primary,
    courseIds,
    courseLabel: def?.label ?? primary,
    isLab,
    isUnclassified: false,
    matchedRule: 'path_and_title_rules',
  };
}
