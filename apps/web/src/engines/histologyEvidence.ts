// Untrusted OCR is a transcription. Question stems can never establish a name.
export function questionCaption(text:unknown){
 if(typeof text!=='string')return false
 const s=text.normalize('NFKC').toLowerCase().replace(/^[\s第#q.\d)題、:：-]+/iu,'').trim()
 return !s||/名稱|何種|何者|為何|为何|何處|叫什么|名称|請問|指出|辨識|\?|^name\b|\b(?:what|which|identify|label the)\b|^(?:cell|tissue|structure|organ)\s*(?:type|name)$/iu.test(s)
}
const uncertainType=/\b(?:neuro[ -]?blasts?|podocytes?|visceral epithelial cells?|mesangial cells?|glomerular endothelial cells?)\b|神經母細胞|神经母细胞|成神經細胞|足細胞|足细胞|腎[小絲]球[繫系]膜細胞|腎小球內皮細胞/iu
export function sensitiveType(text:string){return uncertainType.test(text.normalize('NFKC'))}
export function unsupportedCell(name:string,clue:string){
 if(sensitiveType(name))return true
 if(!/\bcells?\b|\b\w+cytes?\b|\b\w+blasts?\b|細胞|细胞/iu.test(name))return false
 // Nuclear appearance and granules alone are nonspecific. Look for a relationship
 // with surrounding structures, not merely a longer statement of the same clue.
 const generic=/nucle(?:us|i|ar)|cytoplasm|granules?|細胞核|胞質|顆粒/iu
 const spatial=/\b(?:membrane|basal lamina|epitheli\w+|lumen|tubules?|lacunae?|matrix|acini|acinus|ducts?|capillar\w+|vessels?|follicles?|glomerul\w+|axons?|fibres?|fibers?|cartilage|stratum|surrounding tissue|myelin)\b|上皮|腔|基底膜|小管|陷窩|骨板|基質|導管|微血管|濾泡|纖維|軟骨/iu
 return generic.test(clue)&&!spatial.test(clue.replace(/(?:cell|cytoplasmic|nuclear) membrane/gi,''))
}
export function rejectHistology(name:string,clue:string,caption?:unknown){
 if(typeof caption==='string'&&caption.trim()&&questionCaption(caption))return true
 return questionCaption(name)||unsupportedCell(name,clue)
}
export const evidenceHelp='題號與「細胞名稱」只說明題目要求。單靠細胞核、顆粒或被箭頭遮住的位置，無法確認細胞類型。請先比對周圍組織和箭尖，再用原解答或教師標註訂正。'
