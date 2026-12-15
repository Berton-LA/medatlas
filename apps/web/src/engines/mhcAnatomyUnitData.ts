/**
 * Stage 11 — Anatomy-skill MHC & Antigen Presentation Interactive Unit Data
 *
 * Strictly grounded in authoritative immunology textbooks:
 * - Abbas AK, Lichtman AH, Pillai S. Cellular and Molecular Immunology, 10th ed. (Ch. 6)
 * - Murphy K, Weaver C. Janeway's Immunobiology, 10th ed. (Ch. 6)
 *
 * All visual schematics are original teaching diagrams (教學示意圖) — NEVER real slides,
 * NEVER official MOEX exam items, and NEVER auto-verified OSPE pins.
 * Local textbook page citations are ONLY populated by querying the user's own authorized
 * IndexedDB page-text index on-device; missing local sources never fabricate page numbers.
 */

export type MhcViewMode = 'compare' | 'mhc1' | 'mhc2' | 'cross_presentation';

export interface MhcStageInfo {
  step: number; // 1..4
  titleZh: string;
  titleEn: string;
  mhc1Summary: string;
  mhc2Summary: string;
  crossPresentationNote: string;
  highlightNodeIds: string[];
  authorityRef: string;
}

export interface MhcRecallQuestion {
  id: string;
  pathway: 'MHC_I' | 'MHC_II' | 'CROSS' | 'COMPARE';
  prompt: string;
  options: Array<{ id: string; label: string }>;
  correctOptionId: string;
  explanation: string;
  authorityRef: string;
  localSearchKeywords: string[];
}

export const MHC_MAX_QUIZ_QUESTIONS = 10;

export const MHC_DIAGRAM_DISCLAIMER =
  '教學示意圖（原創向量互動圖）：僅供免疫機轉理解與自我回想，非真實組織切片、非考選部國考原題、亦非已核對跑台針點。';

export const MHC_AUTHORITY_SOURCES = [
  'Abbas AK et al., Cellular and Molecular Immunology (10th ed.), Ch. 6: Antigen Presentation to T Lymphocytes',
  'Murphy K & Weaver C, Janeway’s Immunobiology (10th ed.), Ch. 6: Antigen Presentation to T Lymphocytes',
];

export const MHC_INTERACTIVE_STAGES: MhcStageInfo[] = [
  {
    step: 1,
    titleZh: '抗原來源與初步降解',
    titleEn: 'Antigen Source & Proteolysis',
    mhc1Summary:
      '胞質內蛋白質（如病毒蛋白、異常自體蛋白）經泛素化標記後，由蛋白酶體（Proteasome／免疫蛋白酶體）切割為短胜肽。',
    mhc2Summary:
      '細胞外抗原經內吞作用（Endocytosis）或吞噬作用進入內體／溶小體（Endosome / Phagolysosome），在酸性環境下由組織蛋白酶（Cathepsins）降解。',
    crossPresentationNote:
      '例外路徑（交叉呈現 Cross-presentation）：樹突細胞（特別是 cDC1）可將吞噬的外源抗原轉運至胞質或內體，進一步裝載至 MHC Class I，活化 CD8+ 初始 T 細胞。',
    highlightNodeIds: ['proteasome', 'endosome', 'cross_bridge'],
    authorityRef: 'Abbas 10e Ch. 6; Janeway 10e Ch. 6',
  },
  {
    step: 2,
    titleZh: '轉運入內質網與保護機制',
    titleEn: 'ER Transport & Groove Protection',
    mhc1Summary:
      '胞質胜肽經由內質網膜上的 TAP1/TAP2（Transporter Associated with Antigen Processing）異二聚體以 ATP 依賴方式運入內質網腔。',
    mhc2Summary:
      '內質網新合成的 MHC Class II 與不變鏈（Invariant chain, Ii / CD74）結合，Ii 佔據胜肽結合溝以防止提早結合內源胜肽，並導引至內體隔室。',
    crossPresentationNote:
      '例外補充：除典型外源／內源分工外，自噬作用（Autophagy）亦可將部分胞質蛋白送入溶小體，呈現於 MHC Class II。',
    highlightNodeIds: ['tap', 'er_mhc1', 'er_mhc2_ii'],
    authorityRef: 'Abbas 10e Ch. 6; Janeway 10e Ch. 6',
  },
  {
    step: 3,
    titleZh: '胜肽裝載與交換編輯',
    titleEn: 'Peptide Loading & Editing',
    mhc1Summary:
      '在內質網中，Tapasin 等胜肽裝載複合體（PLC）將 MHC Class I 靠近 TAP，篩選約 8–10 個胺基酸的高親和力胜肽裝載（兩端封閉溝槽）。',
    mhc2Summary:
      '在酸性 MIIC 內體中，Ii 被降解僅留 CLIP 片段佔據溝槽；非典型 MHC 分子 HLA-DM 催化移除 CLIP，並篩選約 13–25 個胺基酸的高親和力外源胜肽（兩端開放溝槽）。',
    crossPresentationNote:
      '臨床關聯：TAP 缺陷會造成第一型裸淋巴球症候群（BLS Type I，MHC I 表現低下）；CIITA 等轉錄調控缺陷則造成 BLS Type II（MHC II 表現低下）。',
    highlightNodeIds: ['er_mhc1', 'miic_hladm'],
    authorityRef: 'Abbas 10e Ch. 6; Janeway 10e Ch. 6',
  },
  {
    step: 4,
    titleZh: '運至細胞膜與 T 細胞辨識',
    titleEn: 'Surface Presentation & T-Cell Recognition',
    mhc1Summary:
      '穩定的胜肽-MHC Class I 經高基氏體運至所有有核細胞表面，由 CD8+ 胞殺性 T 細胞辨識（CD8 結合 MHC I α3 區域）。',
    mhc2Summary:
      '穩定的胜肽-MHC Class II 運至專業抗原呈現細胞（DC、巨噬細胞、B 細胞）表面，由 CD4+ 輔助性 T 細胞辨識（CD4 結合 MHC II β2 區域）。',
    crossPresentationNote:
      '記憶檢核：並非所有病毒抗原都只走「被感染細胞直接呈現」；未直接受感染的樹突細胞仰賴交叉呈現啟動對抗病毒與腫瘤的 CD8+ 反應。',
    highlightNodeIds: ['surface_mhc1', 'surface_mhc2'],
    authorityRef: 'Abbas 10e Ch. 6; Janeway 10e Ch. 6',
  },
];

export const MHC_RECALL_QUIZ: MhcRecallQuestion[] = [
  {
    id: 'mhc_q1',
    pathway: 'MHC_I',
    prompt: '在典型 MHC Class I 呈現路徑中，胞質內經蛋白酶體切割後的胜肽主要透過哪一個轉運蛋白進入內質網（ER）？',
    options: [
      { id: 'A', label: 'A. TAP1 / TAP2 異二聚體' },
      { id: 'B', label: 'B. HLA-DM' },
      { id: 'C', label: 'C. 不變鏈（Invariant chain, Ii / CD74）' },
      { id: 'D', label: 'D. Cathepsin S' },
    ],
    correctOptionId: 'A',
    explanation: 'TAP1/TAP2 位於內質網膜上，利用 ATP 將胞質內由蛋白酶體產生的短胜肽轉運至內質網腔，供 MHC Class I 裝載。',
    authorityRef: 'Abbas 10e Ch. 6',
    localSearchKeywords: ['TAP1', 'TAP2', 'proteasome'],
  },
  {
    id: 'mhc_q2',
    pathway: 'MHC_II',
    prompt: '內質網中新合成的 MHC Class II 為何不會立即結合內質網內的內源性胜肽？',
    options: [
      { id: 'A', label: 'A. MHC Class II 的溝槽由不變鏈（Ii / CD74）所覆蓋保護' },
      { id: 'B', label: 'B. 內質網內完全沒有內源性胜肽存在' },
      { id: 'C', label: 'C. TAP 會主動將胜肽從 MHC Class II 溝槽移除' },
      { id: 'D', label: 'D. β2-microglobulin 會暫時封住 MHC Class II 溝槽' },
    ],
    correctOptionId: 'A',
    explanation: '不變鏈（Ii / CD74）在內質網與新合成的 MHC Class II 結合，一方面阻擋溝槽避免提早結合內源胜肽，另一方面導引其送往內體隔室（MIIC）。',
    authorityRef: 'Abbas 10e Ch. 6; Janeway 10e Ch. 6',
    localSearchKeywords: ['CD74', 'CLIP', 'invariant chain'],
  },
  {
    id: 'mhc_q3',
    pathway: 'MHC_II',
    prompt: '在酸性內體（MIIC）中，負責催化移除 CLIP 並促進高親和力外源胜肽結合至 MHC Class II 的關鍵分子為何？',
    options: [
      { id: 'A', label: 'A. Tapasin' },
      { id: 'B', label: 'B. HLA-DM' },
      { id: 'C', label: 'C. Calnexin' },
      { id: 'D', label: 'D. β2-microglobulin' },
    ],
    correctOptionId: 'B',
    explanation: 'HLA-DM 為非典型 MHC Class II 樣分子，不直接呈現抗原，而是作為胜肽交換催化者（editor），移除 CLIP 並穩定高親和力胜肽結合。',
    authorityRef: 'Abbas 10e Ch. 6',
    localSearchKeywords: ['HLA-DM', 'CLIP'],
  },
  {
    id: 'mhc_q4',
    pathway: 'CROSS',
    prompt: '關於「交叉呈現（Cross-presentation）」，下列敘述何者最正確？',
    options: [
      { id: 'A', label: 'A. 專業抗原呈現細胞（特別是 cDC1）可將外源吞噬的抗原呈現於 MHC Class I，以活化 CD8+ T 細胞' },
      { id: 'B', label: 'B. 所有外源抗原絕不可能進入 MHC Class I 呈現路徑' },
      { id: 'C', label: 'C. 交叉呈現僅發生於紅血球表面' },
      { id: 'D', label: 'D. 交叉呈現是將胞質病毒蛋白交由 B 細胞抗體直接降解' },
    ],
    correctOptionId: 'A',
    explanation: '典型分工雖為「內源→MHC I、外源→MHC II」，但樹突細胞（尤其 cDC1）具交叉呈現能力，能將吞噬的外源病毒或腫瘤抗原裝載至 MHC I 啟動初始 CD8+ T 細胞。',
    authorityRef: 'Janeway 10e Ch. 6',
    localSearchKeywords: ['cross-presentation', '交叉呈現', 'dendritic'],
  },
  {
    id: 'mhc_q5',
    pathway: 'COMPARE',
    prompt: '比較 MHC Class I 與 MHC Class II 的胜肽結合溝（peptide-binding cleft）結構特徵，下列何者正確？',
    options: [
      { id: 'A', label: 'A. MHC I 兩端封閉（通常容納 8–10 aa）；MHC II 兩端開放（可容納約 13–25 aa 以上）' },
      { id: 'B', label: 'B. MHC I 兩端開放（容納 >20 aa）；MHC II 兩端封閉（僅容納 8–9 aa）' },
      { id: 'C', label: 'C. 兩者皆由 α1 與 β1 共同構成，且皆無非多型性次單元' },
      { id: 'D', label: 'D. 兩者均僅表現於專業抗原呈現細胞（DC、巨噬細胞、B 細胞）' },
    ],
    correctOptionId: 'A',
    explanation: 'MHC Class I 溝槽由 α1+α2 構成且兩端封閉，適合 8–10 aa 短胜肽；MHC Class II 溝槽由 α1+β1 構成且兩端開放，胜肽兩端可伸出溝槽外。',
    authorityRef: 'Abbas 10e Ch. 6',
    localSearchKeywords: ['MHC class I', 'MHC class II', 'peptide'],
  },
  {
    id: 'mhc_q6',
    pathway: 'COMPARE',
    prompt: 'T 細胞共受體 CD8 與 CD4 分別結合於 MHC 分子的哪一個非多型性區域？',
    options: [
      { id: 'A', label: 'A. CD8 結合 MHC Class I 的 α3 區域；CD4 結合 MHC Class II 的 β2 區域' },
      { id: 'B', label: 'B. CD8 結合 MHC Class I 的 α1 區域；CD4 結合 MHC Class II 的 α1 區域' },
      { id: 'C', label: 'C. CD8 結合 MHC Class II 的 β2 區域；CD4 結合 MHC Class I 的 α3 區域' },
      { id: 'D', label: 'D. CD8 與 CD4 皆直接結合於抗原胜肽本身' },
    ],
    correctOptionId: 'A',
    explanation: 'CD8 結合於 MHC Class I α3 非多型性區域，CD4 結合於 MHC Class II β2 非多型性區域，藉此確保 MHC 限制性（MHC restriction）並招募 Lck。',
    authorityRef: 'Abbas 10e Ch. 6; Janeway 10e Ch. 6',
    localSearchKeywords: ['CD8', 'CD4', 'alpha3', 'beta2'],
  },
  {
    id: 'mhc_q7',
    pathway: 'MHC_I',
    prompt: '下列哪一種細胞在生理常態下幾乎不表現 MHC Class I？',
    options: [
      { id: 'A', label: 'A. 成熟無核紅血球（Erythrocytes）' },
      { id: 'B', label: 'B. 肝細胞（Hepatocytes）' },
      { id: 'C', label: 'C. 呼吸道上皮細胞' },
      { id: 'D', label: 'D. 樹突細胞（Dendritic cells）' },
    ],
    correctOptionId: 'A',
    explanation: 'MHC Class I 表現於幾乎所有有核細胞表面，成熟紅血球無細胞核故不表現 MHC Class I（這也是瘧原蟲紅血球期較難被 CD8+ T 細胞直接清除的原因之一）。',
    authorityRef: 'Abbas 10e Ch. 6',
    localSearchKeywords: ['MHC class I', 'nucleated'],
  },
  {
    id: 'mhc_q8',
    pathway: 'CROSS',
    prompt: '除了外源吞噬路徑外，部分胞質內的自體或微生物蛋白質也可透過哪一種細胞機制進入溶小體而呈現於 MHC Class II？',
    options: [
      { id: 'A', label: 'A. 自噬作用（Autophagy）' },
      { id: 'B', label: 'B. TAP1/2 逆向幫浦' },
      { id: 'C', label: 'C. 胞吐作用直接釋放至細胞外膜' },
      { id: 'D', label: 'D. β2-microglobulin 轉運' },
    ],
    correctOptionId: 'A',
    explanation: '自噬作用（Autophagy）可將胞質蛋白質包入自噬體並與溶小體融合，使其進入 MHC Class II 裝載隔室，屬於「胞內蛋白走 MHC II」的重要例外路徑。',
    authorityRef: 'Abbas 10e Ch. 6; Janeway 10e Ch. 6',
    localSearchKeywords: ['autophagy', '自噬', 'MHC class II'],
  },
];

export interface LocalMhcPageMatch {
  materialTitle: string;
  pageNum: number;
  matchedKeyword: string;
  excerpt: string;
}

/**
 * Pure local-only matcher: searches already-indexed authorized page texts on the user's device.
 * NEVER fabricates page numbers when no local authorized pages match.
 */
export function findLocalAuthorizedMhcMatches(
  indexedPages: Array<{ materialTitle: string; pageNum: number; text: string }>,
  keywords: string[]
): LocalMhcPageMatch[] {
  const results: LocalMhcPageMatch[] = [];
  const seen = new Set<string>();
  const cleanKeywords = keywords.map((k) => k.trim()).filter((k) => k.length >= 3);

  for (const page of indexedPages) {
    if (!page.text || !Number.isInteger(page.pageNum) || page.pageNum < 1) continue;
    const lower = page.text.toLowerCase();
    for (const kw of cleanKeywords) {
      const idx = lower.indexOf(kw.toLowerCase());
      if (idx >= 0) {
        const key = `${page.materialTitle}::${page.pageNum}`;
        if (seen.has(key)) break;
        seen.add(key);
        const start = Math.max(0, idx - 40);
        const end = Math.min(page.text.length, idx + kw.length + 60);
        results.push({
          materialTitle: page.materialTitle,
          pageNum: page.pageNum,
          matchedKeyword: kw,
          excerpt: page.text.slice(start, end).replace(/\s+/g, ' ').trim(),
        });
        break;
      }
    }
    if (results.length >= 6) break;
  }
  return results;
}
