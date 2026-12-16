import type { LabCourseId, LabSlideSpecimen } from '../types/labModels'

// Register new spotter courses here. No answer keys or specimen metadata in prompts.
export const ospeCourses: Record<LabCourseId, { guide: string; task: string; arrows: boolean }> = {
  histology: { arrows: true, task: '器官背景、構造與可見形態', guide: 'Histology study. Check organ context and local morphology. Abstain if magnification is insufficient.' },
  pathology: { arrows: true, task: '可見變化與鑑別', guide: 'Pathology. Describe observable changes separately from inference. Never diagnose from a focal finding.' },
  gross_anatomy: { arrows: true, task: '標本視角、側別與鄰近構造', guide: 'Gross anatomy. Check view, laterality, neighbours and tip. Do not infer orientation or side if unknown.' },
  neuro_anatomy: { arrows: true, task: '切面、方向、層級與構造', guide: 'Neuroanatomy. Check plane, direction, level and landmark. Separate identification from function and lesion inference.' },
  immuno_micro: { arrows: false, task: '顯微圖、圖例與結果', guide: 'Microbiology and immunology. Distinguish micrograph, labelled diagram and result panel. Abstain if required legend or context is missing.' },
  physiology: { arrows: false, task: '曲線、區間、座標軸與單位', guide: 'Physiology. Identify qualitative curve features, intervals, axes and units. No numeric readings or estimates. Abstain if the required scale or legend is missing.' },
}
export const supportsOspe = (id: LabCourseId) => Object.hasOwn(ospeCourses,id)
export const practiceImage = (s: LabSlideSpecimen) => supportsOspe(s.courseId) &&
  !!s.imageBlob?.size && !['frequency_table','answer_sheet'].includes(s.imageAssetRole || '')
