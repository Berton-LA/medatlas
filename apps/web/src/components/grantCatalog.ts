// Publication TOC, page 2. 7.10 uses a dot between minutes and seconds in the PDF.
export const catalogSource="https://assets.contenthub.wolterskluwer.com/api/public/content/b55d18833ec044639bcd5a175fb7e49f?v=c4e42c4c#page=2"
export const regions=['Back','Upper Limb','Thorax','Abdomen','Pelvis and Perineum','Lower Limb','Head and Neck'] as const
export const areas=['背部','上肢','胸部','腹部','骨盆與會陰','下肢','頭頸']
export const chapters = [
["1.1","背部皮膚與淺筋膜","skin fascia","08:18"],
["1.2","背部淺層肌","superficial muscles","09:20"],
["1.3","背部中層與深層肌","deep muscles","09:55"],
["1.4","枕下區","suboccipital","03:44"],
["1.5","椎管、脊髓與脊膜","spinal cord meninges","11:27"],
["2.1","肩區與上臂後側","shoulder posterior arm","12:46"],
["2.2","胸前區及上肢淺筋膜","pectoral fascia","13:03"],
["2.3","女性胸前區與乳房","breast","06:01"],
["2.4","胸前區肌群","pectoralis","08:20"],
["2.5","腋窩","axilla","16:10"],
["2.6","上臂與肘窩","arm cubital fossa","13:35"],
["2.7","前臂屈肌區","forearm flexors","16:19"],
["2.8","手掌","palm","19:23"],
["2.9","前臂伸肌區與手背","extensors dorsum hand","11:20"],
["2.10","上肢關節","joints","18:55"],
["3.1","肋間隙與肋間肌","intercostal","06:38"],
["3.2","前胸壁與胸膜腔","pleura chest wall","11:15"],
["3.3","肺","lungs","11:47"],
["3.4","縱隔","mediastinum","12:32"],
["3.5","心臟外觀","heart external","12:21"],
["3.6","心臟內部構造","heart internal","13:50"],
["3.7","上縱隔","superior mediastinum","07:50"],
["3.8","後縱隔","posterior mediastinum","09:39"],
["4.1","前外側腹壁淺筋膜","abdominal fascia","06:48"],
["4.2","前外側腹壁肌群","abdominal muscles","20:15"],
["4.3","翻開腹壁","abdominal wall reflection","08:42"],
["4.4","腹膜與腹膜腔","peritoneum","13:37"],
["4.5","腹腔幹、胃、脾、肝與膽囊","celiac stomach spleen liver gallbladder","19:48"],
["4.6","上腸繫膜動脈與小腸","SMA small intestine","08:46"],
["4.7","下腸繫膜動脈與大腸","IMA large intestine colon","07:43"],
["4.8","十二指腸、胰臟與肝門靜脈","duodenum pancreas portal vein","08:50"],
["4.9","胃腸道取出","GI tract removal","11:28"],
["4.10","腹後部臟器","posterior viscera","15:14"],
["4.11","後腹壁","posterior wall","09:58"],
["4.12","橫膈","diaphragm","06:47"],
["5.1","肛門三角","anal triangle","07:49"],
["5.2","男性外生殖器與會陰","male external genitalia","07:16"],
["5.3","男性泌尿生殖三角","male urogenital","14:54"],
["5.4","男性骨盆腔","male pelvis","12:15"],
["5.5","男性膀胱、直腸與肛管","male bladder rectum","07:19"],
["5.6","男性內髂動脈與薦神經叢","male internal iliac sacral plexus","11:13"],
["5.7","男性骨盆膈","male pelvic floor","05:53"],
["5.8","女性外生殖器與會陰","female external genitalia","11:16"],
["5.9","女性骨盆腔","female pelvis","16:19"],
["5.10","女性膀胱、直腸與肛管","female bladder rectum","07:31"],
["5.11","女性內髂動脈與薦神經叢","female internal iliac sacral plexus","12:08"],
["5.12","女性骨盆膈","female pelvic floor","05:34"],
["6.1","下肢淺筋膜","fascia","14:13"],
["6.2","大腿前區","anterior thigh","18:56"],
["6.3","大腿內側區","medial thigh","07:10"],
["6.4","臀區","gluteal","10:51"],
["6.5","大腿後區與膕窩","posterior thigh popliteal","09:58"],
["6.6","小腿後區","posterior leg","08:10"],
["6.7","小腿外側區","lateral leg","03:48"],
["6.8","小腿前區與足背","anterior leg dorsum foot","10:20"],
["6.9","足底","sole","14:26"],
["6.10","下肢關節","joints","21:45"],
["7.1","頸部淺層","superficial neck","07:59"],
["7.2","頸前三角","anterior neck","19:53"],
["7.3","甲狀腺與副甲狀腺","thyroid parathyroid","04:27"],
["7.4","頸根部","root neck","12:18"],
["7.5","顏面","face","17:10"],
["7.6","腮腺區","parotid","06:37"],
["7.7","頭皮","scalp","05:07"],
["7.8","顳區與顳下區","temporal infratemporal","18:39"],
["7.9","顱腔內觀","cranial cavity","10:40"],
["7.10","取腦、硬腦膜皺襞與靜脈竇","dura venous sinus","08:55"],
["7.11","腦部大體解剖","brain","09:23"],
["7.12","顱窩","cranial fossae","12:21"],
["7.13","眼眶","orbit","20:10"],
["7.14","頭部關節分離","head disarticulation","07:45"],
["7.15","咽","pharynx","14:07"],
["7.16","鼻與鼻腔","nose nasal","07:42"],
["7.17","顎與翼顎窩","palate pterygopalatine","12:39"],
["7.18","口腔","oral cavity","10:04"],
["7.19","喉","larynx","08:05"],
["7.20","耳","ear","05:29"]
].map(([id,zh,en,time])=>({id,zh,en,time,area:Number(id[0])-1}))
export type Chapter=typeof chapters[number]
export function queryCatalog(q:string,area=-1){
 const tokens=q.trim().toLowerCase().split(/\s+/)
 return chapters.filter(c=>(area<0||area===c.area)&&tokens.every(k=>/^\d+\.\d+$/.test(k)?c.id===k:[c.zh,c.en,areas[c.area],regions[c.area],c.id,c.id.startsWith('4.')&&[5,6,7,8,9].includes(+c.id.slice(2))?'消化道 gastrointestinal':''].join(' ').toLowerCase().includes(k)))
}
export function singleLink(input:string){
 try{
 const u=new URL(input.trim())
 if(u.origin==='https://clinicalcontext.lww.com'&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/en\/grants-dissection-videos\/[a-z\d_-]+(?:\/[a-z\d_-]+)*\/?$/i.test(u.pathname))return u.href.replace(/\/$/,'')
 }catch{ /* invalid */ }
 return ''
}
