import {expect,it} from 'vitest'
import {chapterText} from '../engines/chapterText'
import type {Passage} from '../engines/privateBook'
it('retains pending pages, omits unsupported quotes and private notes',()=>{
 const refs=[{title:'book',at:'頁 1',version:'abc'}]
 const text=chapterText([{refs,original:'one',note:'secret',lesson:{draft:{guide:'G',body:'content',quote:'unsupported',term:'T',recall:'question'}}},{refs,original:'〔待判讀圖片／OCR〕'}] as unknown as Passage[])
 expect(text).toContain('1 / 2')
 expect(text).toContain('圖片待判讀')
 expect(text).toContain('book · 頁 1')
 expect(text).toContain('question')
 expect(text).not.toMatch(/unsupported|secret/)
})
