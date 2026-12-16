"""Paired, local, read-only media origin. Run with python -m medatlas_worker.media_server."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import threading
import time

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.middleware.cors import CORSMiddleware

from .lecture import (SCHEMA, MEDIA, TEXT, ECM, safe, digest, Issue, checked_text,
                      cues, vtt, probe, convert, transcribe, chapters, slides, scenes, estimate, presentation_text)

SITE='https://berton-la.github.io'
LOCAL='http://127.0.0.1:5204'


def byte_range(header, size):
    if header is None:
        return 0,size-1
    m=re.fullmatch(r'bytes=(\d{0,18})-(\d{0,18})',header)
    if not m or not any(m.groups()):
        raise ValueError
    a,b=m.groups()
    if a:
        start,end=int(a),min(size-1,int(b)) if b else size-1
    else:
        start,end=max(0,size-int(b)),size-1
    if start<0 or start>end or start>=size:
        raise ValueError
    return start,end


def atom(p, data):
    tmp=p.with_suffix('.new')
    tmp.write_text(json.dumps(data,ensure_ascii=False),encoding='utf8')
    os.replace(tmp,p)


class Stopped(Exception):
    pass


class Library:
    def __init__(self, root, work, model=None, visual=False, gpu=False):
        self.root,self.work=Path(root).resolve(),Path(work).resolve()
        if not self.root.is_dir() or self.work.is_relative_to(self.root) or self.root.is_relative_to(self.work):
            raise Issue('授權來源與私人工作目錄請分開')
        self.work.mkdir(exist_ok=True,parents=True)
        self.model,self.visual,self.gpu=model,visual,gpu
        self.model_id=digest(model/'model.bin') if model and (model/'model.bin').is_file() else ''
        self.jobs={}
        self.files={}
        self.lock=threading.RLock()
        self.busy=False
        self.clocks={}
        self.registry=self.work/'queue.json'
        if self.registry.is_file():
            self.jobs=json.loads(self.registry.read_text(encoding='utf8'))
        self.scan()

    def scan(self):
        with self.lock:
            seen=set()
            candidates=[p for p in self.root.rglob('*') if p.suffix.lower() in MEDIA|TEXT|{'.ecm','.json','.pdf','.pptx'} and p.is_file()]
            for path in sorted(candidates):
                try:
                    p=safe(self.root,path)
                    if any(x.is_symlink() or getattr(x,'is_junction',lambda:False)() for x in p.parents if x!=self.root and x.is_relative_to(self.root)):
                        continue
                    ext=p.suffix.lower()
                    if ext=='.json' and not p.stem.endswith('.chapters'):
                        continue
                    stem=p.stem.removesuffix('.chapters')
                    side=[p.with_name(stem+s) for s in ['.vtt','.srt','.chapters.json','.pdf','.pptx','.notes.txt','.clock.json']]
                    if ext in TEXT|{'.json','.pdf','.pptx'} and any(p.with_name(stem+s).exists() for s in MEDIA):
                        continue
                    if ext in TEXT|{'.json','.pdf','.pptx'} and next((x for x in side if x.is_file()),None)!=p:
                        continue
                    side=[safe(self.root,x) for x in side if x.is_file() and x!=p]
                    media=digest(p)
                    if media in seen:
                        continue
                    seen.add(media)
                    rel=str(p.relative_to(self.root)).casefold()
                    key=hashlib.sha256(rel.encode()).hexdigest()
                    key=next((k for k,r in self.jobs.items() if r['hash']==media),key)
                    idx=hashlib.sha256((SCHEMA+media+''.join(map(digest,side))+str(self.visual)+(self.model_id if not any(x.suffix in TEXT for x in [p]+side) else '')).encode()).hexdigest()
                    self.files[key]=(p,side)
                    old=self.jobs.get(key,{})
                    title=re.sub(r'[^ \w一-鿿.()-]','',stem)[:120] or '本機講次'
                    if old.get('revision')!=idx:
                        self.jobs[key]=dict(id=key,title=title,hash=media,revision=idx,status='queued',progress=0,
                                           changed=bool(old),error='')
                    elif old['status']=='running' or old['status']=='ready' and not (self.work/idx/'index.json').is_file():
                        old['status']='queued'
                except (Issue,OSError):
                    continue
            atom(self.registry,self.jobs)

    def update(self,k,**delta):
        with self.lock:
            self.jobs[k].update(delta)
            atom(self.registry,self.jobs)

    def act(self,k,action):
        with self.lock:
            if k not in self.files or action not in ['pause','resume','retry','cancel']:
                return False
            row=self.jobs[k]
            if row['status']=='ready' and action!='retry':
                return False
            self.update(k,status={'pause':'paused','cancel':'cancelled'}.get(action,'queued'),error='')
            return True

    def run(self,k):
        row=self.jobs[k]
        revision=row['revision']
        def tick(pct):
            with self.lock:
                if self.jobs[k]['status']!='running' or self.jobs[k]['revision']!=revision:
                    raise Stopped()
                if row['progress']!=pct:
                    self.update(k,progress=pct)
        self.clocks[k]=time.monotonic()
        self.update(k,status='running',progress=1,error='')
        try:
            p,side=self.files[k]
            paths={('.clock' if x.name.endswith('.clock.json') else x.suffix.lower()):safe(self.root,x) for x in [p]+side}
            recording='.clock' in paths or p.name.startswith('MedAtlas-recording-')
            folder=self.work/revision
            folder.mkdir(exist_ok=True)
            if folder.is_symlink() or folder.resolve().parent!=self.work:
                raise Issue('工作範圍失效')
            if p.suffix.lower()=='.ecm':
                # Only accept independently playable, ordinary media containers.
                try:
                    probe(p)
                except Exception:
                    raise Issue(ECM) from None
            if digest(p)!=row['hash']:
                raise Issue('來源已變更，請重新掃描')
            video=p.suffix.lower() in MEDIA|{'.ecm'}
            out=folder/'play.mp4'
            duration=0
            streams={}
            if video:
                duration,streams=probe(p)
                if not out.exists():
                    convert(p,out,streams,duration,tick)
                elif abs(probe(safe(folder,out))[0]-duration)>.6:
                    raise Issue('播放版本長度不符')
            tick(39)
            caption=paths.get('.vtt') or paths.get('.srt')
            rows=cues(checked_text(caption)) if caption else []
            if rows:
                if duration and max(s['endSec'] for s in rows)>duration+.05:
                    raise Issue('字幕超過片長')
                duration=duration or max(s['endSec'] for s in rows)
            kind='pdf' if '.pdf' in paths else 'pptx' if '.pptx' in paths else ''
            pages,words=slides(paths.get('.pdf'))
            if kind=='pptx':
                words=presentation_text(paths['.pptx'])
            size=len(words)
            if '.txt' in paths:
                glossary=[checked_text(paths['.txt'],100000)]
            else:
                glossary=[]
            chapter=paths.get('.json')
            marks=chapters(chapter,duration or 86400,size) if chapter else []
            if self.visual and 'video' in streams:
                images=scenes(out,duration,pages,tick)
                if not marks:
                    marks=images
                else:
                    for m in marks:
                        best=next((r for r in images if abs(r['startSec']-m['startSec'])<=2 and r.get('page')),None)
                        if best and not m.get('page'):
                            m.update(page=best['page'],basis=best['basis'])
            source='manual_vtt_srt'
            if not caption and 'audio' in streams and self.model:
                source='local_whisper_authorized'
                rows=transcribe(out,duration,self.model,folder,words+glossary,tick,'cuda' if self.gpu else 'cpu')
            if words and not any(m.get('page') for m in marks):
                proposed=estimate(rows,words)
                if proposed:
                    marks=sorted([m for m in marks if m['basis']=='專案時間碼']+proposed,key=lambda m:m['startSec'])
            if '.pdf' in paths and '.pptx' in paths:
                for m in marks:
                    if m.get('page'):
                        m['basis']+=' · 同名簡報並存，PDF 頁待核'
            tick(98)
            if rows and not (folder/'original.vtt').exists():
                with (folder/'original.vtt').open('x',encoding='utf8') as f:
                    f.write(vtt(rows))
            if p.suffix.lower() in {'.pdf','.pptx'} and not rows and not marks:
                raise Issue('已識別簡報，請補同名影片或字幕')
            atom(folder/'index.json',dict(durationSec=duration,chapters=marks,segments=rows,source=source,
                 playable=video,clock='recording' if recording else 'video',frames=bool(self.visual and 'video' in streams),pageKind=kind,pages=size))
            tick(99)
            self.update(k,status='ready',progress=100,error='尚未取得逐字稿，請補字幕或啟用離線模型' if video and not rows else '')
        except Stopped:
            pass
        except Exception as e:
            self.update(k,status='failed',error=str(e) if isinstance(e,Issue) else '格式或本機依賴無法處理，請檢查檔案及版本')

    def loop(self):
        while True:
            with self.lock:
                key=next((k for k in self.files if self.jobs[k]['status']=='queued'),None)
                if key:
                    self.busy=True
            if key:
                try:
                    self.run(key)
                finally:
                    self.busy=False
            else:
                time.sleep(.4)


def create(lib, code, site=SITE):
    if site not in (SITE,LOCAL):
        raise ValueError
    app=FastAPI(openapi_url=None,docs_url=None,redoc_url=None)
    app.add_middleware(CORSMiddleware,allow_origins=[site],allow_methods=['GET','POST'],
                       allow_headers=['Authorization','Content-Type','Range','X-Revision'],
                       expose_headers=['Content-Range','Accept-Ranges','Content-Length'])
    attempts=[]
    token=None
    expiry=0
    def error(status):
        return JSONResponse({'error':'unavailable'},status_code=status)
    @app.middleware('http')
    async def restrict(req:Request,call):
        if (req.headers.get('origin')!=site or req.headers.get('host')!='127.0.0.1:8765'
            or req.url.query or len(req.headers.getlist('origin'))!=1):
            return error(403)
        if req.method!='OPTIONS' and req.url.path not in ['/pair','/api/health']:
            bearer=req.headers.get('authorization','')
            if not token or expiry<=time.monotonic() or not secrets.compare_digest(bearer.encode(),b'Bearer '+token.encode()):
                result=error(401)
                result.headers['Access-Control-Allow-Origin']=site
                return result
        res=await call(req)
        res.headers['Cache-Control']='private, no-store'
        return res
    @app.get('/api/health')
    def health(req:Request):
        return dict(worker_bind='127.0.0.1',helper='15.7',ready=True,version=SCHEMA,paired=bool(token and expiry>time.monotonic() and
          secrets.compare_digest(req.headers.get('authorization','').encode(),b'Bearer '+token.encode())))
    @app.post('/pair')
    async def pair(req:Request):
        nonlocal expiry,token
        if not re.fullmatch('[0-9]{1,3}',req.headers.get('content-length','')) or not 1<=int(req.headers['content-length'])<=128:
            return error(400)
        now=time.monotonic()
        attempts[:]=[t for t in attempts if now-t<60]
        if len(attempts)>=5:
            return error(429)
        attempts.append(now)
        if not secrets.compare_digest(await req.body(),code.encode()):
            return error(403)
        token=secrets.token_urlsafe(32)
        expiry=now+3*3600
        return {'token':token}
    @app.get('/jobs')
    def jobs():
        out=[]
        with lib.lock:
            for k in lib.files:
                row=lib.jobs[k].copy()
                p=row['progress']
                if row['status']=='running' and p>5:
                    row['eta']=int((time.monotonic()-lib.clocks[k])*(100-p)/p)
                out.append(row)
        return out
    @app.post('/scan')
    def scan():
        with lib.lock:
            if lib.busy:
                return error(409)
            lib.files={}
            lib.scan()
        return {'ok':True}
    @app.post('/jobs/{key}/{action}')
    def control(key:str,action:str):
        return {'ok':True} if lib.act(key,action) else error(409)
    @app.get('/index/{key}')
    def index(key:str):
        # /scan replaces the entire map under this same lock. Do not
        # expose the empty intermediate state as a permanent missing lecture.
        with lib.lock:
            if key not in lib.files:
                return error(404)
            if lib.jobs[key]['status']!='ready':
                return error(409)
            rev=lib.jobs[key]['revision']
            path=lib.work/rev/'index.json'
            if not path.is_file():
                return error(409)
            return dict(json.loads(safe(lib.work,path).read_text(encoding='utf8')),revision=rev)
    @app.get('/video/{key}')
    def stream(key:str,req:Request):
        with lib.lock:
            if key not in lib.files or lib.jobs[key]['status']!='ready':
                return error(404)
            rev=lib.jobs[key]['revision']
        if req.headers.getlist('x-revision')!=[rev]:
            return error(409)
        p=lib.work/rev/'play.mp4'
        if not p.exists() or p.is_symlink() or p.resolve().parent.parent!=lib.work:
            return error(404)
        size=safe(lib.work,p).stat().st_size
        h=req.headers.get('range')
        headers={'Accept-Ranges':'bytes'}
        try:
            if len(req.headers.getlist('range'))>1:
                raise ValueError
            a,b=byte_range(h,size)
        except ValueError:
            return JSONResponse({},status_code=416,headers={**headers,'Content-Range':f'bytes */{size}'})
        if h:
            headers['Content-Range']=f'bytes {a}-{b}/{size}'
        headers['Content-Length']=str(b-a+1)
        def send():
            with p.open('rb') as f:
                f.seek(a)
                remaining=b-a+1
                while remaining:
                    chunk=f.read(min(65536,remaining))
                    if not chunk:
                        break
                    remaining-=len(chunk)
                    yield chunk
        return StreamingResponse(send(),status_code=206 if h else 200,media_type='video/mp4',headers=headers)
    return app


if __name__=='__main__':
    import uvicorn
    parser=argparse.ArgumentParser()
    parser.add_argument('root',type=Path)
    parser.add_argument('--work',type=Path,required=True)
    parser.add_argument('--model',type=Path)
    parser.add_argument('--frames',action='store_true')
    parser.add_argument('--cuda',action='store_true')
    args=parser.parse_args()
    pin=secrets.token_hex(8)
    lib=Library(args.root,args.work,args.model,args.frames,args.cuda)
    print('MedAtlas 15.7  |  Pairing code:',pin,' | Keep this window open.',flush=True)
    threading.Thread(target=lib.loop,daemon=True).start()
    uvicorn.run(create(lib,pin),host='127.0.0.1',port=8765,access_log=False,log_level='warning')
