import {expect,it} from 'vitest'
import {failureAction} from '../engines/backgroundPrep'
it('遇到逾時或第三次連續失敗即中止',()=>{
 expect(failureAction('逾時','qwen3-vl:4b',1)).toBe('stop')
 expect(failureAction('壞圖','qwen3-vl:2b',3)).toBe('stop')
 expect(failureAction('壞圖','qwen3-vl:2b',1)).toBe('continue')
})
it('記憶體不足不得循環重試或靜默更換模型',()=>{
 expect(failureAction('可用記憶體不足','qwen3-vl:4b',1)).toBe('offer2b')
 expect(failureAction('out of memory','qwen3-vl:2b',1)).toBe('stop')
})
