import {describe,it,expect} from 'vitest';
import {allowedSub,matchesTopic,validPin,validRegion} from '../engines/ospeScope';
import {parseTopicIndex} from '../engines/topicIndex';
import type {OspeSubQuestion} from '../types/labModels';

describe('per-target OSPE scope',()=>{
  const base:OspeSubQuestion={id:'s',promptZh:'?',explanation:'',verifiedByUser:true,
    topic:'A',locationSpots:[{id:'x',u:.5,v:.4}],acceptedAnswers:['X']};
  it('filters individually on a shared image',()=>{
    const choices=[base,{...base,topic:'B'},{...base,topic:'C'},{...base,topic:undefined}];
    expect(choices.filter(s=>allowedSub(s,['A','B'],false))).toHaveLength(2);
    expect(matchesTopic(['A'],'AB')).toBe(false);
    expect(matchesTopic(['A'],undefined)).toBe(false);
  });
  it('excludes missing, invalid and unverified pins',()=>{
    expect(allowedSub({...base,locationSpots:[]},['A'],false)).toBe(false);
    expect(allowedSub({...base,verifiedByUser:false},['A'],false)).toBe(false);
    expect(validPin({u:NaN,v:0})).toBe(false);
  });
  it('requires a confirmed region for a scoped reverse question without a legacy box',()=>{
    expect(allowedSub(base,['A'],true)).toBe(false);
    expect(validRegion({id:'b',kind:'box',confirmedByUser:false,box:{u:0,v:0,w:1,h:1}})).toBe(false);
    expect(allowedSub({...base,targetBox:{u:0,v:0,w:.2,h:.3}},['A'],true)).toBe(true);
  });
  it('rejects mismatched metadata, unsafe links and masks on pins',()=>{
    const p={sha:'a'.repeat(64),file:'a.webp',unit:'A',source:'s',n:1};
    const c={...p,topic:'A',x:.5,y:.5,zh:'Z',en:'E',masks:[]};
    const d={format:'MedAtlas-TopicIndex-1',pages:[p],cards:[c],portals:[]};
    expect(parseTopicIndex(JSON.stringify(d)).pages.length).toBe(1);
    for(const bad of [{cards:[{...c,topic:'B'}]},{portals:[{label:'x',url:'file:///x'}]},
      {cards:[{...c,masks:[[0,0,1,1]]}]}]) expect(()=>parseTopicIndex(JSON.stringify({...d,...bad}))).toThrow();
  });
});
