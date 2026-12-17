// Rebuild from a clean source allowlist. Never package tracked legacy bin/, obj/ or user data.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtempSync,copyFileSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import JSZip from 'jszip'
import {gzipSync} from 'node:zlib'
// Avoid repeated 14 MB transfers on static hosts that serve Wasm uncompressed.
const runtime=readdirSync('dist/assets').find(f=>/^ort-wasm-simd-threaded-[\w-]+\.wasm$/.test(f))
if(!runtime)throw Error('Missing packaged inference engine')
const wasm=readFileSync(join('dist/assets',runtime))
if(!readFileSync('src/engines/runtimeAsset.ts','utf8').includes(createHash('sha256').update(wasm).digest('hex')))
 throw Error('Update pinned runtime hash after checking the new ONNX release')
writeFileSync(join('dist/assets',runtime+'.gz.bin'),gzipSync(wasm,{level:9}))
// Self-host the offline LSTM runtime and compact English/Traditional Chinese weights.
const offline='dist/vision156'
mkdirSync(offline,{recursive:true})
for(const lang of ['eng','chi_tra']){
 const file=lang+'.traineddata.gz'
 copyFileSync('node_modules/@tesseract.js-data/'+lang+'/4.0.0_best_int/'+file,offline+'/'+file)
}
for(const file of ['tesseract.js/dist/worker.min.js','tesseract.js-core/tesseract-core-lstm.wasm.js','sql.js/dist/sql-wasm.wasm']){
 copyFileSync('node_modules/'+file,offline+'/'+file.split('/').at(-1))
}
for(const lib of ['sql.js','tesseract.js-core','tesseract.js'])copyFileSync('node_modules/'+lib+(lib==='tesseract.js'?'/LICENSE.md':'/LICENSE'),offline+'/'+lib+'.txt')
writeFileSync(offline+'/NOTICE.txt','Tesseract LSTM traineddata (eng and chi_tra, unmodified best_int) https://github.com/tesseract-ocr/tessdata_fast Apache-2.0 see tesseract.js-core.txt. SQL.js MIT see sql.js.txt.')
// Deterministic source packages. Never traverse an installed worker or learner directory.
for(const [key,dir,entries] of [
  ['eeClass','eeclass-extension','manifest.json background.js content.js popup.html popup.js capture.js course.js media.js record.html record.js README.md'],
  ['Media','win-worker','medatlas_worker/__init__.py medatlas_worker/lecture.py medatlas_worker/media_server.py media-requirements.txt MEDIA.md Start-MedAtlas-Media.cmd start_media.py']
]){
 const archive=new JSZip()
 for(const entry of entries.split(' ')){
  const raw=readFileSync(resolve('../../packages',dir,entry),'utf8').replace(/\r\n/g,'\n')
  archive.file(entry,entry.endsWith('.cmd')?raw.replace(/\n/g,'\r\n'):raw,{date:new Date('2025-01-01T00:00:00Z'),createFolders:false})
 }
 const buf=await archive.generateAsync({type:'nodebuffer',compression:'DEFLATE'})
 const pkg='MedAtlas-'+key+'-15.zip'
 const sha=createHash('sha256').update(buf).digest('hex')
 mkdirSync('dist',{recursive:true})
 writeFileSync('dist/'+pkg,buf)
 writeFileSync('dist/'+pkg+'.sha256',sha+'  '+pkg+'\n')
 console.log(pkg,buf.length,sha)
}
if(process.env.MEDATLAS_WINDOWS_BUILD!=='1' && !(process.env.GITHUB_ACTIONS==='true' && process.env.GITHUB_REPOSITORY?.toLowerCase()==='berton-la/medatlas')) process.exit(0)
const root=mkdtempSync(join(tmpdir(),'medatlas-build-'))
const name='MedAtlas.WindowsSync.'
for(const project of ['Core','Tests','App']){
  const dir=name+project
  mkdirSync(join(root,dir))
  const src=resolve('../windows-sync',dir)
  for(const file of readdirSync(src).filter(n=>/^[\w.]+\.(cs|csproj)$/.test(n)))
    copyFileSync(join(src,file),join(root,dir,file))
}
function run(...args){ execFileSync('dotnet',args,{cwd:root,stdio:'inherit'}) }
run('test',name+'Tests','-c','Release')
run('publish',name+'App','-r','win-x64','-c','Release','-o','out',
    '--self-contained','true','-p:IncludeNativeLibrariesForSelfExtract=true',
    '-p:EnableCompressionInSingleFile=true','-p:DebugType=None')
const zip=new JSZip()
const exe=readFileSync(join(root,'out','MedAtlasWindowsSync.exe'))
if(exe.length<10000000 || exe.subarray(0,2).toString()!=='MZ')throw Error('missing executable')
zip.file('MedAtlasWindowsSync.exe',exe)
zip.file('README.txt',readFileSync('../windows-sync/INSTALL.md'))
const bytes=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:6}})
const file='MedAtlas-Windows-12.5.4.zip'
mkdirSync('dist',{recursive:true})
writeFileSync('dist/'+file,bytes)
const hash=createHash('sha256').update(bytes).digest('hex')
writeFileSync('dist/'+file+'.sha256',hash+'  '+file+'\n')
console.log('Windows x64',bytes.length,hash)
