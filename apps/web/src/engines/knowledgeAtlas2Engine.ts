/**
 * MedAtlas 2.0 — Human System Knowledge Atlas (§08) & Confusable Concepts (§12)
 *
 * - Covers all 13 medical systems required by the spec.
 * - Strictly separates exploration stamps (`exploredNodeIds`) from real mastery (`AttemptRecord` + `SrsState`).
 * - Shares `knowledgePointId` across systems/courses so mastery is always consistent everywhere.
 */

import type { AttemptRecord, KnowledgePoint, SrsState } from '../types/models';

export interface AtlasSystemDef {
  id: string;
  nameZh: string;
  nameEn: string;
  icon: string;
  description: string;
  relatedKeywords: string[];
  defaultOrgans: string[];
}

export const KNOWLEDGE_ATLAS_SYSTEMS: AtlasSystemDef[] = [
  { id: 'cardiovascular', nameZh: '心血管系統', nameEn: 'Cardiovascular', icon: '♥', description: '心臟構造、傳導系統、冠狀動脈與血流動力學', relatedKeywords: ['心', '動脈', '靜脈', 'heart', 'coronary', 'aorta', '血管'], defaultOrgans: ['心臟', '主動脈', '冠狀動脈', '腔靜脈'] },
  { id: 'respiratory', nameZh: '呼吸系統', nameEn: 'Respiratory', icon: '🫁', description: '氣道、肺臟、肺泡氣體交換與通氣調控', relatedKeywords: ['肺', '氣管', '呼吸', 'pul', 'lung', 'trachea', 'alveoli'], defaultOrgans: ['氣管', '支氣管', '右肺', '左肺', '橫膈'] },
  { id: 'digestive', nameZh: '消化系統', nameEn: 'Digestive', icon: '◎', description: '消化道各段、肝膽胰與消化吸收生理', relatedKeywords: ['胃', '腸', '肝', '膽', '胰', '食道', 'stomach', 'liver', 'colon'], defaultOrgans: ['食道', '胃', '十二指腸', '肝臟', '膽囊', '胰臟'] },
  { id: 'nervous', nameZh: '神經系統', nameEn: 'Nervous', icon: '⚡', description: '中樞神經、周邊神經、神經徑路與損傷定位', relatedKeywords: ['神經', '腦', '脊髓', 'nerve', 'brain', 'cord', 'plexus'], defaultOrgans: ['大腦半球', '小腦', '腦幹', '脊髓', '周邊神經'] },
  { id: 'musculoskeletal', nameZh: '肌肉骨骼系統', nameEn: 'Musculoskeletal', icon: '◈', description: '骨骼、關節、肌群起止點與上/下肢神經支配', relatedKeywords: ['mus', '肌', '骨', '關節', '手', '前臂', '肩', '股', 'brach', 'interosseous'], defaultOrgans: ['上肢骨肌', '下肢骨肌', '骨間肌', '肩旋轉肌袖'] },
  { id: 'urinary', nameZh: '泌尿系統', nameEn: 'Urinary', icon: '◇', description: '腎元過濾、濃縮稀釋、酸鹼平衡與膀胱', relatedKeywords: ['腎', '膀胱', '尿', 'kidney', 'bladder', 'nephron'], defaultOrgans: ['右腎', '左腎', '輸尿管', '膀胱'] },
  { id: 'reproductive', nameZh: '生殖系統', nameEn: 'Reproductive', icon: '○', description: '生殖器官構造、配子生成與內分泌軸線', relatedKeywords: ['生殖', '攝護腺', '子宮', '卵巢', 'prostate', 'uterus'], defaultOrgans: ['攝護腺', '子宮（教材補充）', '卵巢（教材補充）'] },
  { id: 'endocrine', nameZh: '內分泌系統', nameEn: 'Endocrine', icon: '✦', description: '下視丘–腦垂腺軸、甲狀腺、腎上腺與胰島', relatedKeywords: ['內分泌', '腎上腺', '甲狀腺', '胰島', 'adrenal', 'thyroid', 'hormone'], defaultOrgans: ['腦垂腺', '甲狀腺', '腎上腺', '胰島'] },
  { id: 'immune', nameZh: '免疫系統', nameEn: 'Immune', icon: '⬡', description: '先天/後天免疫、MHC 抗原呈現、T/B 細胞與抗體', relatedKeywords: ['immuno', '免疫', 'mhc', 'bcr', 'tcr', 'hla', 'clip', '抗原', '微免'], defaultOrgans: ['胸腺', '脾臟', '淋巴結', '樹突細胞'] },
  { id: 'hematology', nameZh: '血液系統', nameEn: 'Hematology', icon: '●', description: '造血、紅血球、白血球、凝血與血型', relatedKeywords: ['血', '凝血', '貧血', 'rbc', 'wbc', 'platelet', 'heme'], defaultOrgans: ['骨髓', '紅血球', '白血球', '血小板'] },
  { id: 'integumentary', nameZh: '皮膚系統', nameEn: 'Integumentary', icon: '▭', description: '表皮、真皮、皮下組織與皮膚附屬器', relatedKeywords: ['皮', '上皮', 'epithel', 'skin', 'dermis'], defaultOrgans: ['表皮', '真皮', '皮下組織', '毛囊與腺體'] },
  { id: 'cell_mol', nameZh: '細胞與分子生物學', nameEn: 'Cell & Molecular Bio', icon: '⬢', description: '胞器運輸、SRP/NLS、DNA 複製、轉錄與轉譯', relatedKeywords: ['細胞', 'dna', 'rna', 'srp', 'nls', 'trna', 'flja', 'fljb', 'flic', '結締組織', 'int'], defaultOrgans: ['細胞核', '內質網', '高基氏體', '核糖體'] },
  { id: 'biochem', nameZh: '生物化學與代謝', nameEn: 'Biochemistry & Metabolism', icon: '⟁', description: '糖解作用、TCA 循環、尿素循環、脂肪酸代謝與酵素動力學', relatedKeywords: ['生化', '代謝', '糖解', 'tca', '尿素', 'atp', 'glycolysis', 'urea'], defaultOrgans: ['糖解作用', 'TCA 循環', '尿素循環', 'β-氧化'] },
];

export type MasteryStatus6 =
  | 'not_learned'          // 未學習
  | 'initial_understanding'// 初步理解
  | 'not_proficient'       // 尚未熟練
  | 'needs_review'         // 需要複習
  | 'mastered'             // 已掌握
  | 'mastered_may_forget'; // 曾掌握但可能遺忘

export interface MasteryEvaluation {
  status: MasteryStatus6;
  labelZh: string;
  symbol: string; // non-color accessibility cue!
  badgeClass: string;
  evidenceCount: number;
  lastObservedAt?: string;
  rationale: string;
}

export const MASTERY_LABELS: Record<MasteryStatus6, { labelZh: string; symbol: string; badgeClass: string }> = {
  not_learned: { labelZh: '未學習', symbol: '○', badgeClass: 'badge' },
  initial_understanding: { labelZh: '初步理解', symbol: '◔', badgeClass: 'badge badge-navy' },
  not_proficient: { labelZh: '尚未熟練', symbol: '◑', badgeClass: 'badge badge-warn' },
  needs_review: { labelZh: '需要複習', symbol: '!', badgeClass: 'badge badge-danger' },
  mastered: { labelZh: '已掌握', symbol: '★', badgeClass: 'badge badge-ok' },
  mastered_may_forget: { labelZh: '曾掌握但可能遺忘', symbol: '◷', badgeClass: 'badge badge-warn' },
};

/**
 * Computes one of 6 mastery states strictly from real AttemptRecord + SrsState evidence.
 * Visiting a node in the atlas NEVER raises mastery!
 */
export function evaluateKpMastery6(
  kpId: string,
  attempts: readonly AttemptRecord[],
  srsStates: readonly SrsState[],
  nowMs: number = Date.now()
): MasteryEvaluation {
  const kpAttempts = attempts
    .filter((a) => a.knowledgePointIds.includes(kpId) && a.creditType !== 'bonus_all_credit')
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const srs = srsStates.find((s) => s.knowledgePointId === kpId);

  if (kpAttempts.length === 0 && (!srs || srs.reps === 0)) {
    return {
      status: 'not_learned',
      ...MASTERY_LABELS.not_learned,
      evidenceCount: 0,
      rationale: '資料不足（尚無有效作答紀錄；單純瀏覽地圖不計入掌握度）',
    };
  }

  const latest = kpAttempts[0];
  const lastObservedAt = latest?.createdAt ?? srs?.lastReviewedAt;
  const dueMs = srs ? new Date(srs.dueAt).getTime() : 0;
  const isOverdue = Boolean(srs && dueMs > 0 && nowMs > dueMs);
  const recentCorrect = latest?.creditType === 'earned';
  const hasUncertainLatest = Boolean(latest && (latest.isStarred || latest.isGuessed || latest.usedHint));

  // Previously mastered (reps >= 2 or stabilityDays >= 3) but now overdue
  if (srs && (srs.reps >= 2 || srs.stabilityDays >= 3) && isOverdue) {
    return {
      status: 'mastered_may_forget',
      ...MASTERY_LABELS.mastered_may_forget,
      evidenceCount: kpAttempts.length,
      lastObservedAt,
      rationale: `曾達 ${srs.stabilityDays} 天穩定間隔，但已超過到期日，建議延遲再測確認`,
    };
  }

  if (srs && srs.reps >= 2 && srs.stabilityDays >= 3 && recentCorrect && !hasUncertainLatest) {
    return {
      status: 'mastered',
      ...MASTERY_LABELS.mastered,
      evidenceCount: kpAttempts.length,
      lastObservedAt,
      rationale: `已累積 ${srs.reps} 次獨立無提示答對（間隔 ${srs.stabilityDays} 天）`,
    };
  }

  if (!recentCorrect && kpAttempts.length > 0) {
    return {
      status: 'needs_review',
      ...MASTERY_LABELS.needs_review,
      evidenceCount: kpAttempts.length,
      lastObservedAt,
      rationale: '最近一次有效作答錯誤，已排入優先補強與錯因回查',
    };
  }

  if (hasUncertainLatest || (srs && srs.lapses > 0)) {
    return {
      status: 'not_proficient',
      ...MASTERY_LABELS.not_proficient,
      evidenceCount: kpAttempts.length,
      lastObservedAt,
      rationale: hasUncertainLatest
        ? '最近答對但標記星號／猜答／使用提示，需獨立再測確認'
        : `曾有 ${srs?.lapses ?? 0} 次遺忘紀錄，尚未達穩定掌握`,
    };
  }

  return {
    status: 'initial_understanding',
    ...MASTERY_LABELS.initial_understanding,
    evidenceCount: kpAttempts.length,
    lastObservedAt,
    rationale: '已有初步答對紀錄，建議隔日無提示延遲再測以確認長期保留',
  };
}

export function mapKnowledgePointToSystems(kp: KnowledgePoint): string[] {
  const hay = `${kp.titleZh} ${kp.titleEn} ${kp.subject} ${kp.keyTermsEn.join(' ')}`.toLowerCase();
  const matched = KNOWLEDGE_ATLAS_SYSTEMS.filter((sys) =>
    sys.relatedKeywords.some((kw) => hay.includes(kw.toLowerCase()))
  ).map((s) => s.id);
  return matched.length > 0 ? matched : ['cell_mol'];
}

export interface ConfusableConceptPair {
  id: string;
  systemId: string;
  title: string;
  items: Array<{
    term: string;
    keyFeature: string;
    locationOrRole: string;
    examTrap: string;
  }>;
  authoritySource: string;
  discriminationPrompt: string;
  answerHint: string;
}

/**
 * Curated confusable concept pairs explicitly requested in MedAtlas 2.0 §12:
 * SRP vs NLS, aminoacyl-tRNA vs peptidyl-tRNA, FljA/FljB/FliC, immune markers, nerve injury vs muscle function.
 */
export const CONFUSABLE_CONCEPT_PAIRS: ConfusableConceptPair[] = [
  {
    id: 'conf_srp_nls',
    systemId: 'cell_mol',
    title: 'SRP（訊號辨識粒子） vs NLS（核定位訊號）',
    items: [
      {
        term: 'SRP (Signal Recognition Particle)',
        keyFeature: '結合新生多肽 N 端疏水訊號胜肽',
        locationOrRole: '暫停轉譯並將核糖體導向粗糙內質網（RER）膜上 SRP 受體',
        examTrap: '不是核內運輸訊號，也非進入粒線體的訊號。',
      },
      {
        term: 'NLS (Nuclear Localization Signal)',
        keyFeature: '富含鹼性胺基酸（Lys / Arg）之序列',
        locationOrRole: '由 Importin 辨識，經核孔複合體（Ran-GTP 調控）送入細胞核',
        examTrap: '運輸完成後通常不會被切除，與 ER 訊號胜肽不同。',
      },
    ],
    authoritySource: 'Alberts Molecular Biology of the Cell / 教學比較摘要（待與個人課程簡報頁碼核對）',
    discriminationPrompt: '若某分泌性蛋白質誤接一段富含 Lys/Arg 的序列而缺少 N 端疏水肽，最可能滯留於哪裡？',
    answerHint: '富含 Lys/Arg 屬 NLS → 會被導向細胞核，而非進入內質網分泌路徑。',
  },
  {
    id: 'conf_trna_sites',
    systemId: 'cell_mol',
    title: 'Aminoacyl-tRNA（A 位） vs Peptidyl-tRNA（P 位）',
    items: [
      {
        term: 'Aminoacyl-tRNA',
        keyFeature: '攜帶「單一個」剛要加入的新胺基酸',
        locationOrRole: '經 EF-Tu / eEF1α（消耗 GTP）送入核糖體 A 位（Aminoacyl site）',
        examTrap: '起始甲硫胺酸 tRNA（fMet-tRNA）例外直接進入 P 位。',
      },
      {
        term: 'Peptidyl-tRNA',
        keyFeature: '攜帶「正在延長中的整條多肽鏈」',
        locationOrRole: '位於核糖體 P 位（Peptidyl site），將多肽鏈轉移給 A 位的新胺基酸',
        examTrap: '胜肽鍵形成由 rRNA（peptidyl transferase 核酶）催化，不是蛋白質酵素。',
      },
    ],
    authoritySource: 'Lehninger Biochemistry / 教學比較摘要（待與個人課程簡報頁碼核對）',
    discriminationPrompt: '肽鏈轉移反應（peptide bond formation）發生時，正在延長的整條多肽鏈位於核糖體哪一位點？',
    answerHint: '轉移前位於 P 位（Peptidyl-tRNA），轉移後接在 A 位新進胺基酸上，再經 EF-G 易位。',
  },
  {
    id: 'conf_flja_fljb_flic',
    systemId: 'immune',
    title: '沙門氏菌鞭毛相變異：FljA / FljB / FliC',
    items: [
      {
        term: 'FljB',
        keyFeature: '第二相（Phase 2）鞭毛蛋白基因',
        locationOrRole: '與 FljA 位於同一操縱子，受 Hin invertase 翻轉啟動子控制',
        examTrap: '活化時同時表現 FljA，因此不會同時做出 FliC。',
      },
      {
        term: 'FljA',
        keyFeature: 'FliC 基因的轉錄／轉譯抑制因子（repressor）',
        locationOrRole: '與 FljB 共同轉錄，負責抑制 FliC 表現以維持單一鞭毛相',
        examTrap: 'FljA 本身不是鞭毛結構蛋白！',
      },
      {
        term: 'FliC',
        keyFeature: '第一相（Phase 1）鞭毛蛋白基因',
        locationOrRole: '僅在啟動子翻轉關閉 FljB/FljA 操縱子時表現',
        examTrap: '屬細菌抗原變異逃避宿主的經典例子。',
      },
    ],
    authoritySource: 'Jawetz Medical Microbiology / 教學比較摘要（待與個人課程簡報頁碼核對）',
    discriminationPrompt: '哪一個因子不是鞭毛結構蛋白，而是負責抑制另一相鞭毛表現的調控蛋白？',
    answerHint: 'FljA 為 FliC 的抑制因子；FljB 與 FliC 才是兩相鞭毛結構蛋白。',
  },
  {
    id: 'conf_immune_markers',
    systemId: 'immune',
    title: '免疫細胞核心標記：MHC I/II、CD4/CD8、HLA-DM/CLIP',
    items: [
      {
        term: 'MHC Class I + CD8',
        keyFeature: '表現於幾乎所有有核細胞，結合 8–10 aa 內源胜肽',
        locationOrRole: 'TAP1/2 運入 ER；CD8 結合 α3 區',
        examTrap: '記憶法則 1 × 8 = 8；例外為 cDC1 交叉呈現外源抗原。',
      },
      {
        term: 'MHC Class II + CD4',
        keyFeature: '僅專業 APC（DC / 巨噬 / B），結合 13–25 aa 外源胜肽',
        locationOrRole: 'Ii (CD74) 保護溝槽 → MIIC 中 HLA-DM 移除 CLIP；CD4 結合 β2 區',
        examTrap: '記憶法則 2 × 4 = 8；缺乏 HLA-DM 會導致表面卡滿 CLIP。',
      },
    ],
    authoritySource: 'Abbas 10e Ch. 6 / Janeway 10e Ch. 6',
    discriminationPrompt: '若先天缺陷導致 HLA-DM 無法運作，APC 表面 MHC Class II 溝槽會滯留哪個片段？',
    answerHint: '滯留 CLIP（Ii/CD74 降解後之佔位短肽）。',
  },
  {
    id: 'conf_upper_limb_nerves',
    systemId: 'musculoskeletal',
    title: '上肢周圍神經損傷 vs 肌肉功能（正中／尺／橈神經）',
    items: [
      {
        term: '尺神經（Ulnar nerve, C8–T1）',
        keyFeature: '支配手部骨間肌（DAB/PAD）、內側兩條蚓狀肌與小魚際肌',
        locationOrRole: '手肘肱骨內上髁後方（肘隧道）或腕部 Guyon canal 易受壓',
        examTrap: '腕部損傷爪狀手更明顯（Ulnar paradox）。',
      },
      {
        term: '正中神經（Median nerve, C6–T1）',
        keyFeature: '支配魚際肌（除內收拇指肌）與外側兩條蚓狀肌',
        locationOrRole: '腕隧道症候群（Carpal tunnel syndrome）常見壓迫處',
        examTrap: '高處損傷出現「祈禱手（hand of benediction）」；低處出現「猿手（ape hand）」。',
      },
      {
        term: '橈神經（Radial nerve, C5–T1）',
        keyFeature: '支配手臂與前臂所有伸肌群（BEST）',
        locationOrRole: '肱骨幹中段螺旋溝骨折易損傷',
        examTrap: '典型表現為垂腕（wrist drop），但手指無法完全外展並非橈神經所致（外展由尺神經骨間肌負責）。',
      },
    ],
    authoritySource: 'Moore Clinically Oriented Anatomy（教學比較摘要）',
    discriminationPrompt: '患者能正常伸腕但無法用手指夾住紙張（Froment sign 陽性），最可能傷及哪條神經？',
    answerHint: '尺神經（支配拇指內收肌與手部骨間肌）。',
  },
];
