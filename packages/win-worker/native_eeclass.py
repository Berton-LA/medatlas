"""Chrome native messaging, private course index and source-backed chapter queue."""
import hashlib, json, os, re, shutil, sqlite3, struct, subprocess, sys, tempfile
from pathlib import Path
from datetime import datetime, timezone
from zipfile import ZipFile
from xml.etree import ElementTree

import speech_queue
from medatlas_worker.media_transcript import parse_vtt_or_srt
from medatlas_worker.eeclass_models import ConnectorListResult, SourceMaterialDescriptor
from medatlas_worker.eeclass_sync_service import EeClassSyncService

VERSION = '35.5.0'
def now():
    return datetime.now(timezone.utc).isoformat()

def emphasis(text,previous="",following=""):
    if re.search(r'(?:不|不用|不要|不必|不會|沒有|不是|不一定|未必|不需要)[，,。 ]*$',previous) or re.match(r'^(?:其實|但是|但)?(?:不會考|不考|不用背|不必背|不是重點)',following):
        return '上下文有否定，須核對'
    if re.search(r'不會考|不考|不用背|不必背|不需背|不重要|不一定|未必|不會出|不會再考|不需要|不是重點|並非重點|不列入|不出題|不用記|沒有要考',text):
        return '否定或保留，須核對'
    for label,pattern in [('曾考','以前考|曾考|考過'),('可能出題','會考|必考'),('易混淆','搞混|混淆'),('重要','重要|重點'),('國考','國考'),('圖片','看這張圖|判讀'),('臨床','臨床')]:
        if re.search(pattern,text):
            return label

def parse(path):
    ext=path.suffix.lower()
    with path.open('rb') as f:
        head=f.read(2048).lstrip().lower()
    if not head or re.search(br'<(!doctype|html|body|form|input|script)|^(error|access denied|forbidden|unauthorized|not found|\{"error")',head):
        raise ValueError('invalid file')
    if ext=='.pdf' and head.startswith(b'%pdf-'):
        import pymupdf
        with pymupdf.open(path) as doc:
            if not doc.is_pdf or not doc.page_count or doc.needs_pass or doc.is_repaired:raise ValueError('bad pdf')
            return [{'page':i,'text':p.get_text().strip(),'images':len(p.get_images())} for i,p in enumerate(doc,1)]
    if ext in ('.docx','.pptx') and head.startswith(b'pk'):
        with ZipFile(path) as z:
            if sum(f.file_size for f in z.infolist())>400_000_000 or z.testzip():
                raise ValueError('archive')
            files=['word/document.xml'] if ext=='.docx' else sorted((n for n in z.namelist() if re.fullmatch(r'ppt/slides/slide\d+\.xml',n)),key=lambda n:int(re.search(r'\d+',n)[0]))
            if not files: raise ValueError('empty')
            return [{('page' if ext=='.pptx' else 'document'):i,'text':' '.join(t.text or '' for t in ElementTree.fromstring(z.read(n)).iter() if t.tag.endswith('}t'))} for i,n in enumerate(files,1)]
    if ext in ('.vtt','.srt','.txt','.md'):
        if path.stat().st_size>16_000_000: raise ValueError('large text')
        text=path.read_text(encoding='utf-8-sig')
        if not text.strip() or '\0' in text or re.search(r'<(?:html|form|input|script)|^\s*(?:登入|請先登入|拒絕存取|404|403)',text,re.I):
            raise ValueError('invalid text')
        if ext in ('.txt','.md'):return [{'line':1,'text':text}]
        chunks=parse_vtt_or_srt(text)
        if not chunks: raise ValueError('no cues')
        return [{'cue':i+1,'seconds':c.start_sec,'end':c.end_sec,'text':c.text,'candidate':emphasis(c.text,chunks[i-1].text if i else '',chunks[i+1].text if i+1<len(chunks) else ''),'context':[x.text for x in chunks[max(0,i-1):i+2]],'verified':False} for i,c in enumerate(chunks)]
    if ext in ('.jpg','.jpeg','.png'):
        from PIL import Image
        with Image.open(path) as image:
            if image.format!=('PNG' if ext=='.png' else 'JPEG'):raise ValueError('image')
            image.verify()
        return [{'images':1,'text':''}]
    if ext in ('.mp4','.m4v','.m4a','.webm','.wav','.mp3'):
        if not (head[4:8]==b'ftyp' or head.startswith((b'\x1aE\xdf\xa3'.lower(),b'riff',b'id3',b'\xff'))):raise ValueError('media')
        raw=subprocess.check_output(['ffprobe','-v','error','-protocol_whitelist','file','-show_entries','format=duration,format_name:stream=codec_type','-of','json',str(path)],timeout=35,stderr=subprocess.DEVNULL)
        info=json.loads(raw)
        duration=float(info['format']['duration'])
        if not 0<duration<86400 or not any(s['codec_type'] in ('audio','video') for s in info['streams']): raise ValueError('media')
        return [{'duration':duration,'text':'','hasAudio':any(s['codec_type']=='audio' for s in info['streams'])}]
    raise ValueError('unsupported')

class NativeConnector:
    name='ChromeNative'
    def __init__(self,desc,path):self.desc,self.path=desc,path
    def list_materials(self,*args):return ConnectorListResult(True,self.name,[self.desc])
    def fetch_material_bytes(self,desc):return self.path.read_bytes(),None

def ingest(msg,root,inbox):
    course=msg['courseId']
    item=msg['item']
    key=item['itemId']
    page=item['safePageUrl']
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,96}',course) or not re.fullmatch(r'[A-Za-z0-9_-]{1,128}',key):raise ValueError('identity')
    if not re.fullmatch(r'https://eclass\.ndmutsgh\.edu\.tw/(media/doc|course/material)/\d+',page):raise ValueError('page')
    root.mkdir(parents=True,exist_ok=True)
    db=sqlite3.connect(root/'native.sqlite',timeout=20)
    try:
        db.execute('create table if not exists versions(course,source,version integer,sha,meta,chapter,created,primary key(course,source,version))')
        db.execute('begin immediate')
        old=db.execute('select version,sha,chapter from versions where course=? and source=? order by version desc limit 1',(course,key)).fetchone()
        view=item.get('viewOnly') is True
        sha=None
        path=None
        if not view:
            path=Path(item['filename']).resolve(strict=True)
            if path.parent!=inbox.resolve()/course or not path.name.startswith(key+'_') or not path.is_file() or ':' in path.name:raise ValueError('scope')
            size=path.stat().st_size
            if size!=item['size'] or not 0<size<4_000_000_000:raise ValueError('size')
            with path.open('rb') as f:sha=hashlib.file_digest(f,'sha256').hexdigest()
        if old and old[1]==sha and (view or (root/sha).is_file()):
            return {'itemId':key,'status':'view_only' if view else 'ready','version':old[0],'change':'unchanged','hash':sha,'saved':True}
        version=old[0]+1 if old else 1
        meta={k:str(item.get(k) or '')[:180] for k in ('title','teacher','date','fileName','updated','safePageUrl','semester','duration')}
        meta['courseName']=str(msg['courseName'])[:150]
        rows=[]
        if path:
            if shutil.disk_usage(root).free < size*2+500_000_000:raise OSError('disk')
            with tempfile.TemporaryDirectory(dir=root) as tmp:
                copy=Path(tmp)/('material'+path.suffix.lower())
                shutil.copyfile(path,copy)
                with copy.open('rb') as f:
                    if hashlib.file_digest(f,'sha256').hexdigest()!=sha:raise ValueError('changed')
                rows=parse(copy)
                meta['format']=copy.suffix[1:]
                if copy.suffix in ('.pdf','.pptx') and size<150_000_000:
                    service=EeClassSyncService(root/'course.sqlite',root/'course')
                    try:
                        service.register_course(course,meta['courseName'],'ChromeNative')
                        desc=SourceMaterialDescriptor(course,meta['courseName'],key,meta['title'],copy.suffix[1:],meta['teacher'],page,meta['updated'])
                        result=service.sync_course(course,meta['courseName'],NativeConnector(desc,copy),False)
                        if result.status!='success' or result.failed_items:raise ValueError('catalog')
                    finally:service.close()
                os.replace(copy,root/sha)
        chapter={'course':course,'source':key,'version':version,'sha':sha,'method':'extract','verified':False,'parts':rows}
        db.execute('insert into versions values (?,?,?,?,?,?,?)',(course,key,version,sha,json.dumps(meta,ensure_ascii=False),json.dumps(chapter,ensure_ascii=False),now()))
        queued=speech_queue.enqueue(db,db.execute('select last_insert_rowid()').fetchone()[0],rows)
        db.commit()
        if queued:
            try:speech_queue.launch(root)
            except OSError:pass
        return {'itemId':key,'saved':True,'status':'view_only' if view else 'ready','hash':sha,'version':version,'change':'updated' if old else 'new','parts':len(rows),'hasText':any(r['text'].strip() for r in rows)}
    finally:db.close()

def library(root,courses,entry):
    if not courses or not (root/'native.sqlite').exists():return []
    db=sqlite3.connect(root/'native.sqlite')
    try:
        if entry:
            offset=None
            if isinstance(entry,dict):
                offset=entry.get('offset')
                entry=entry.get('id')
                if type(offset)!=int or offset<0:raise ValueError('offset')
            if type(entry)!=int: raise ValueError('entry')
            row=db.execute('select course,chapter from versions where rowid=?',(entry,)).fetchone()
            if not row or row[0] not in courses:raise ValueError('untracked')
            parts=json.loads(row[1])['parts']
            if offset is not None:
                size=0
                chunk=[]
                for part in parts[offset:]:
                    size+=len(json.dumps(part))+2
                    if size>780000:
                        if not chunk:raise ValueError('large part')
                        break
                    chunk.append(part)
                return chunk
            if len(json.dumps(parts))>850000: raise ValueError('too large')
            return parts
        results=[]
        jobs=dict(db.execute('SELECT entry,state FROM speech')) if db.execute("SELECT 1 FROM sqlite_master WHERE name='speech'").fetchone() else {}
        for rid,course,key,version,meta,created,sha,total in db.execute("select rowid,course,source,version,meta,created,sha,json_array_length(chapter,'$.parts') from versions v where version=(select max(version) from versions where course=v.course and source=v.source) order by rowid desc"):
            if course not in courses:continue
            data=json.loads(meta)
            results.append(dict(entry=rid,total=total,captionStatus=jobs.get(rid,data.get('captionStatus')),lastAIAt=data.get('lastAIAt'),course=course,key=key,version=version,title=data['title'],courseName=data['courseName'],page=data['safePageUrl'],created=created,sha=sha))
        if len(json.dumps(results))>850000:raise ValueError('too large')
        return results
    finally:db.close()

def dispatch(msg,root,inbox):
    if msg.get('type') in ('LESSON_OPEN','LESSON_WRITE','LESSON_READ'):
        from short_lesson import lesson
        return {'ok':True,'version':VERSION,'result':lesson(root,msg)}
    if msg.get('type')=='LOCAL_SHELF':return {'ok':True,'version':VERSION,'result':library(root,msg['courses'],msg.get('entry'))}
    if msg.get('type')=='HEALTH':
        if (root/'native.sqlite').exists():
            db=sqlite3.connect(root/'native.sqlite')
            try:
                if db.execute("SELECT 1 FROM sqlite_master WHERE name='speech'").fetchone() and db.execute("SELECT 1 FROM speech WHERE state IN ('queued','pause')").fetchone():
                    speech_queue.launch(root)
            finally:db.close()
        return {'ok':True,'version':VERSION,'speech':bool(os.environ.get('MEDATLAS_WHISPER_MODEL'))}
    if msg.get('type')!='EECLASS_IMPORT':raise ValueError('type')
    return {'ok':True,'version':VERSION,'result':ingest(msg,root,inbox)}

def main():
    try:
        n=struct.unpack('<I',sys.stdin.buffer.read(4))[0]
        if n>512000:raise ValueError('length')
        msg=json.loads(sys.stdin.buffer.read(n))
        result=dispatch(msg,Path(os.environ['LOCALAPPDATA'])/'MedAtlasEEClass',Path.home()/'Downloads'/'MedAtlas_Inbox')
    except Exception as exc:
        result={'ok':False,'error':type(exc).__name__}
    data=json.dumps(result).encode()
    sys.stdout.buffer.write(struct.pack('<I',len(data))+data)
    sys.stdout.buffer.flush()
if __name__=='__main__':main()
