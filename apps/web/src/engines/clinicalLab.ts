export const texts:Record<string,[string,string]>={
 '23-5':['骨科 05','肩關節與上臂'],
 '29-11':['復健科 11','上肢肌肉骨骼疾患與運動傷害'],
 '29-8':['復健科 08','周邊神經損傷、神經叢病變與神經肌肉疾病'],
 '13-18':['神經科 18','運動神經元疾病與周邊神經病變'],
 '26-1':['眼科 01','眼球解剖、生理與眼科病史身體檢查'],
 '26-17':['眼科 17','弱視與斜視'],
 '27-9':['耳鼻喉科 09','鼻炎、普通感冒與嗅覺障礙'],
 '27-8':['耳鼻喉科 08','眩暈與顏面神經疾病'],
 '27-13':['耳鼻喉科 13','喉科、聲帶麻痺與吞嚥障礙'],
 '29-9':['復健科 09','吞嚥障礙']
}
export const textbook=(key:string)=>'https://b101108158-max.github.io/step2-review/textbook/#b'+key
export const nerves=[
 ['I','嗅神經','嗅覺','分辨熟悉氣味，回想嗅覺通路。','27-9'],
 ['II','視神經','視覺傳入','比較視力和視野。瞳孔對光反射的傳入端是哪一對？','26-1'],
 ['III','動眼神經','提上眼瞼、瞳孔收縮及多數眼外肌動作','分清楚睜眼與用力閉眼的神經支配。','26-17'],
 ['IV','滑車神經','上斜肌','眼球內收時，上斜肌協助眼球下轉。','26-17'],
 ['V','三叉神經','臉部感覺、咀嚼肌運動','比較 V1、V2、V3 的感覺區，咀嚼肌運動纖維隨 V3。','13-18'],
 ['VI','外展神經','外直肌使眼球外展','從正面辨別左右眼的外展方向。','26-17'],
 ['VII','顏面神經','臉部表情、閉眼、微笑','試著分別指出額肌、眼輪匝肌與嘴角的位置。','27-8'],
 ['VIII','前庭耳蝸神經','聽覺與平衡','比較耳蝸與前庭兩支的功能。','27-8'],
 ['IX','舌咽神經','舌後三分之一味覺、咽部感覺','比較咽反射的主要傳入端 IX 與傳出端 X。','29-9'],
 ['X','迷走神經','發聲、吞嚥與軟顎運動','將聲音沙啞與喉部運動控制連在一起。','27-13'],
 ['XI','副神經','胸鎖乳突肌、斜方肌','右側胸鎖乳突肌收縮時，臉轉向左方。','29-8'],
 ['XII','舌下神經','舌的運動','區分伸舌的運動支配和舌的味覺傳入。','29-9']
]
export const muscles=[
 ['deltoid','三角肌','Deltoid','中束協助肩外展','腋神經','23-5'],
 ['supraspinatus','棘上肌','Supraspinatus','啟動肩外展、穩定肩關節','肩胛上神經','23-5'],
 ['infraspinatus','棘下肌','Infraspinatus','肩外旋、穩定肩關節','肩胛上神經','23-5'],
 ['biceps_brachii','肱二頭肌','Biceps brachii','屈肘與前臂旋後','肌皮神經','29-11'],
 ['triceps_brachii','肱三頭肌','Triceps brachii','伸肘','橈神經','29-11'],
 ['brachialis','肱肌','Brachialis','屈肘','主要為肌皮神經','29-11']
]
export const bones=['clavicle','scapula','humerus','radius','ulna']
export const poses=['中性','閉眼','微笑','抬眉','鼓腮','張口','伸舌']
export function poseFor(i:number){return i===6?1:i===11?6:i===4?5:0}
export type Station={kind:'head'|'arm'; index:number; prompt:string; choices:number[]; pose:number}
export function shuffle<T>(list:T[]){
 const a=[...list]
 for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}
 return a
}
export function stations(){
 const arm:Station[]=shuffle(muscles.map((_,i)=>i)).slice(0,4).map(index=>({
  kind:'arm',index,pose:0,prompt:'旋轉左上肢，辨認珊瑚色標出的肌肉。',
  choices:shuffle([index,...shuffle(muscles.map((_,i)=>i).filter(i=>i!==index)).slice(0,3)])
 }))
 const head:Station[]=[
  {kind:'head',index:6,pose:shuffle([1,2,3,4])[0],prompt:'圖中表情肌主要由哪一對腦神經支配？',choices:shuffle([4,6,2,11])},
  {kind:'head',index:11,pose:6,prompt:'圖中舌頭向前伸出，主要負責舌肌運動的是哪一對？',choices:shuffle([6,8,9,11])},
  {kind:'head',index:4,pose:5,prompt:'從張口姿勢回想，支配咬肌、使下顎上提的是哪一對神經的分支？',choices:shuffle([4,6,10,11])},
  {kind:'head',index:2,pose:0,prompt:'觀察上眼瞼，提上眼瞼肌由哪一對神經支配？',choices:shuffle([2,3,5,6])}
 ]
 return shuffle([...arm,...head])
}
