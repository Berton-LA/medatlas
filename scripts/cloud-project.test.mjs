import test from 'node:test'
import assert from 'node:assert/strict'
import {compose,hunks,eligible,imports} from './cloud-project.mjs'
const a='apps/web/src/engines/a.ts',b='apps/web/src/components/b.tsx'
const files=new Map([[a,'export const size=2\n'],[b,'const count=2\nkeep()\n']])
const edits=[...hunks(a,'@@ -1 +1 @@\n-export const size=1\n+export const size=2\n'),...hunks(b,'@@ -1 +1 @@\n-const count=1\n+const count=2\n')]
test('repairs a linked interface and caller while preserving unrelated lines',()=>{
  const changes=compose(files,edits,[1,0])
  assert.equal(changes.get(a),'export const size=1\n')
  assert.equal(changes.get(b),'const count=1\nkeep()\n')
  assert.equal(files.get(a),'export const size=2\n')
})
test('rejects stale, duplicate and untrusted edits',()=>{
  for(const p of ['scripts/run-release-gate.mjs','apps/web/src/tests/a.ts','apps/web/src/../a.ts','packages/win-worker/tests/test_media.py','.github/workflows/deploy-pages.yml','apps/web/src/db/a.ts'])assert.equal(eligible(p),false)
  assert.equal(hunks(a,'@@ -1 +1 @@\n-fetch(url)\n+foo()\n').length,0)
  for(const ids of [[0,0],[1,3],[],['1']])assert.throws(()=>compose(files,edits,ids))
  assert.throws(()=>compose(new Map([[a,'changed']]),edits,[0]))
})
test('resolves moved modules only if there is one provider',()=>{
  const line="import {size} from '../old/a'"
  assert.equal(imports(b,line,[a.slice(0,-3)])[0].before[0],"import {size} from '../engines/a'")
  assert.equal(imports(b,line,[a.slice(0,-3),'apps/web/src/lib/a']).length,0)
})
test('supports changes in workers, extension and sync core',()=>{
  for(const p of ['packages/win-worker/medatlas_worker/lecture.py','packages/eeclass-extension/course.js','apps/windows-sync/MedAtlas.WindowsSync.Core/Planner.cs'])assert.ok(eligible(p))
})
