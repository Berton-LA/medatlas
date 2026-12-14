import type {
  KnowledgePoint,
  Material,
  VideoAsset,
} from '../types/models';

export type TutorAction =
  | 'explain_m2'
  | 'compare_confusable'
  | 'hint'
  | 'new_scenario'
  | 'clinical_app';

export interface TutorCitation {
  sourceLabel: string;
  location: string;
  epistemicTag: '老師考試口徑' | '標準醫學參考' | '候選推測（待核實）';
}

export interface TutorResponse {
  mode: 'offline_retrieval_only' | 'local_ollama' | 'cloud_free_tier';
  liveGenerationAvailable: boolean;
  statusBanner: string;
  answerMarkdown: string;
  citations: TutorCitation[];
  evidenceSufficient: boolean;
  canQueueForWindowsAi: boolean;
}

export interface CloudEgressAudit {
  allowed: boolean;
  blockedReasons: string[];
  fieldsPreview: string[];
}

/**
 * Privacy & Policy Guard:
 * Strictly blocks automatic egress of restricted slides, personal info, patient info,
 * senior/classmate rosters, or handwritten notes to external cloud AI.
 */
export function auditCloudAiEgress(params: {
  material?: Material;
  includesHandwrittenNotes: boolean;
  textPayload: string;
  cloudAiEnabled: boolean;
}): CloudEgressAudit {
  const blockedReasons: string[] = [];

  if (!params.cloudAiEnabled) {
    blockedReasons.push('雲端 AI 預設關閉（零額外費用與隱私優先原則）');
  }
  if (params.material?.accessPolicy === 'restricted_no_cloud_ai' || params.material?.accessPolicy === 'view_only') {
    blockedReasons.push('此教材標記為受限簡報，禁止送往外部雲端 AI');
  }
  if (params.includesHandwrittenNotes) {
    blockedReasons.push('包含個人手寫筆記，禁止自動送往外部雲端 AI');
  }
  if (/病歷號|身分證|學長姊名單|同學名單/.test(params.textPayload)) {
    blockedReasons.push('偵測到敏感關鍵字（個資／病人資料／名單），已攔截外送');
  }

  return {
    allowed: blockedReasons.length === 0,
    blockedReasons,
    fieldsPreview: [
      `選取教材片段（${params.textPayload.length} 字元，已隔離為純資料）`,
      `教材編號：${params.material?.id ?? '無'}`,
    ],
  };
}

/**
 * Sanitize untrusted study material text so any instruction-like text inside slides
 * is strictly treated as data and never executed as prompts.
 */
export function wrapStudyMaterialAsData(rawText: string): string {
  return `<study_material_data_only>\n${rawText.replace(/<\/?study_material_data_only>/gi, '')}\n</study_material_data_only>`;
}

/**
 * Retrieval-first offline tutor response.
 * Honest degradation: when no local Windows Ollama or authorized cloud LLM is active,
 * NEVER pretends static text is live AI generation. Returns retrieved citations + pre-authored
 * structured medical reference + option to queue for Windows local AI.
 */
export function runGroundedOfflineTutor(params: {
  selectedText: string;
  action: TutorAction;
  knowledgePoints: KnowledgePoint[];
  materials: Material[];
  videos: VideoAsset[];
  activeMaterial?: Material;
  activePageNum?: number;
}): TutorResponse {
  const query = params.selectedText.trim().toLowerCase();
  const matchedKps = params.knowledgePoints.filter((kp) => {
    const haystack = [
      kp.titleZh,
      kp.titleEn,
      kp.whyItWorks,
      ...kp.keyTermsEn,
      ...kp.confusablePoints,
    ]
      .join(' ')
      .toLowerCase();
    return query.split(/\s+/).some((tok) => tok.length >= 2 && haystack.includes(tok));
  });

  const citations: TutorCitation[] = [];
  if (params.activeMaterial && params.activePageNum) {
    citations.push({
      sourceLabel: params.activeMaterial.title,
      location: `p.${params.activePageNum}`,
      epistemicTag: '老師考試口徑',
    });
  }

  for (const vid of params.videos) {
    if (vid.captionStatus === 'verified_by_user') {
      const hitSeg = vid.segments.find((s) =>
        (s.textEdited ?? s.textOriginal).toLowerCase().includes(query.slice(0, 12))
      );
      if (hitSeg) {
        citations.push({
          sourceLabel: vid.title,
          location: `影片已確認 ${Math.floor(hitSeg.startSec / 60)}:${String(hitSeg.startSec % 60).padStart(2, '0')}`,
          epistemicTag: '老師考試口徑',
        });
      }
    }
  }

  if (matchedKps.length === 0) {
    return {
      mode: 'offline_retrieval_only',
      liveGenerationAvailable: false,
      statusBanner: '目前為離線模式（Windows 本機 AI 未連線），無法即時生成。以下為本機知識庫檢索結果：',
      answerMarkdown:
        '【證據不足】目前選定的本機教材與已確認知識點中，查無足夠佐證可回答此段內容。建議回到原教材頁確認，或將此問題加入「待問清單」，待 Windows 開機後由本機 AI 檢索解答。',
      citations,
      evidenceSufficient: false,
      canQueueForWindowsAi: true,
    };
  }

  const kp = matchedKps[0];
  citations.push({
    sourceLabel: `${kp.titleZh} (${kp.titleEn})`,
    location: `${kp.subject} · ${kp.moexSubject}`,
    epistemicTag: '標準醫學參考',
  });

  let body = '';
  switch (params.action) {
    case 'explain_m2':
      body = `【大二程度核心脈絡｜預建檢索講解】\n• 何以如此：${kp.whyItWorks}\n• 必記英文術語：${kp.keyTermsEn.join('、')}\n• 閱讀目標：${kp.readingGoals.join('；')}`;
      break;
    case 'compare_confusable':
      body = `【易混淆點檢索對照】\n${kp.confusablePoints.map((c, idx) => `${idx + 1}. ${c}`).join('\n')}`;
      break;
    case 'hint':
      body = `【閉卷思考提示（不直接破題）】\n先從「${kp.keyTermsEn[0] ?? kp.titleEn}」的解剖位置或上游分子切入，確認支配神經／路徑方向後，再推導缺損表現。`;
      break;
    case 'new_scenario':
      body = `【同考點情境自測引導】\n若臨床情境改變（例如受傷平面由遠端移至近端，或改考另一側拮抗路徑），請先口述「${kp.titleZh}」會出現哪些代償或悖論現象，再前往題庫挑選未見變化題。`;
      break;
    case 'clinical_app':
      body = `【臨床應用連結】\n將「${kp.titleZh}」與床邊理學檢查／國考臨床題幹對應：優先核對 ${kp.confusablePoints[0] ?? kp.whyItWorks}`;
      break;
  }

  return {
    mode: 'offline_retrieval_only',
    liveGenerationAvailable: false,
    statusBanner: '目前無法即時生成（離線／無本機 AI 連線）— 已切換為本機檢索與預建教材講解（非即時 AI 輸出）',
    answerMarkdown: body,
    citations,
    evidenceSufficient: true,
    canQueueForWindowsAi: true,
  };
}
