"""Offline media processing. No URL resolver, downloader or project execution."""
from pathlib import Path
import hashlib
import json
import math
import os
import re
import subprocess
import tempfile

MEDIA = {'.mp4', '.m4v', '.webm', '.wav', '.mp3', '.m4a'}
TEXT = {'.vtt', '.srt'}
SCHEMA = 'lecture-15.1'
ECM = '無法驗證 ECM 版本。請在 EverCam 正式匯出 MP4 與簡報 PDF。'


class Issue(Exception):
    pass


def safe(root, path):
    p = Path(path)
    if p.is_symlink() or (hasattr(p, 'is_junction') and p.is_junction()):
        raise Issue('不接受捷徑或連結')
    p = p.resolve()
    if not p.is_relative_to(root.resolve()) or not p.is_file():
        raise Issue('檔案不在授權範圍')
    return p


def digest(p):
    with p.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def checked_text(p, limit=8_000_000):
    if p.stat().st_size > limit:
        raise Issue('文字檔超過大小限制')
    s = p.read_text(encoding='utf-8-sig')
    if re.search(r'(?i)<(?:html|!doctype|script|form)\b|data:\w+/|https?://|[a-z]:[\\/]|\bBearer\s', s):
        raise Issue('含登入頁、網址或憑證，請先移除')
    return s


def cues(raw):
    rows = []
    for block in re.split(r'\n[ \t]*\n', raw.replace('\r', '').strip()):
        if '-->' not in block:
            continue
        line, _, text = block[block.rfind('\n', 0, block.index('-->'))+1:].partition('\n')
        parts = re.fullmatch(r'((?:\d+:)?\d\d:\d\d[.,]\d{3})\s+-->\s+((?:\d+:)?\d\d:\d\d[.,]\d{3})(?:\s+.*)?', line.strip())
        if not parts:
            raise Issue('字幕時間格式無效')
        times = []
        for ts in parts.groups():
            h, m, s = (['0'] + ts.replace(',', '.').split(':'))[-3:]
            if int(m) > 59 or float(s) >= 60:
                raise Issue('字幕時間越界')
            times.append(int(h)*3600+int(m)*60+float(s))
        text = re.sub('<[^>]*>', '', text).strip()
        if times[1] <= times[0] or not text or len(text) > 4000:
            raise Issue('字幕內容或範圍有誤')
        rows.append(dict(startSec=times[0], endSec=times[1], textOriginal=text))
    if not rows:
        raise Issue('沒有可用的時間碼')
    return sorted(rows, key=lambda v: v['startSec'])


def stamp(t):
    n = round(t*1000)
    return f'{n//3600000:02}:{n//60000%60:02}:{n//1000%60:02}.{n%1000:03}'


def vtt(rows):
    return 'WEBVTT\n\n'+''.join(f"{stamp(r['startSec'])} --> {stamp(r['endSec'])}\n{r['textOriginal']}\n\n" for r in rows)


def tool(args, timeout=180):
    try:
        return subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True, check=True,
                              timeout=timeout, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0)).stdout
    except (FileNotFoundError, subprocess.SubprocessError):
        raise Issue('請檢查 FFmpeg、格式及檔案完整性') from None


def probe(p):
    with p.open('rb') as f:
        head = f.read(64)
    if not (head[4:8] == b'ftyp' or head.startswith((b'RIFF', b'ID3', b'\x1aE\xdf\xa3')) or
            len(head) > 2 and head[0] == 255 and head[1] & 224 == 224):
        raise Issue('拒絕非媒體、登入頁或損壞檔')
    info = json.loads(tool(['ffprobe', '-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist',
                            'mov,matroska,webm,wav,mp3', '-show_streams', '-show_format', '-of', 'json', str(p)]))
    streams = {s['codec_type']:s for s in info['streams'] if not s.get('disposition', {}).get('attached_pic')}
    d = float(info['format'].get('duration', 0))
    if not 0 < d <= 86400 or not {'audio','video'}.intersection(streams):
        raise Issue('無法取得有效片長，請先重新匯出')
    return d, streams


def convert(p, out, streams, duration, tick):
    video, audio = streams.get('video'), streams.get('audio')
    args = ['ffmpeg','-nostdin','-v','error','-xerror','-y','-protocol_whitelist','file',
            '-i',str(p),'-map_metadata','-1','-map_chapters','-1','-sn','-dn']
    if video:
        args += ['-map','0:V:0']
        if video['codec_name']=='h264' and video.get('pix_fmt')=='yuv420p':
            args += ['-c:v','copy']
        else:
            args += ['-c:v','libx264','-threads','3','-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-pix_fmt','yuv420p','-preset','veryfast']
    if audio:
        args += ['-map','0:a:0','-c:a','copy' if audio['codec_name']=='aac' else 'aac']
    tmp = out.with_suffix('.partial.mp4')
    args += ['-movflags','+faststart','-progress','pipe:1',str(tmp)]
    with subprocess.Popen(args,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,stdin=subprocess.DEVNULL,
                          creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0)) as proc:
        try:
            for line in proc.stdout:
                if line.startswith(b'out_time_us=') and line[12:].strip().isdigit():
                    tick(5+int(33*min(1,int(line[12:])/1e6/duration)))
            if proc.wait():
                raise Issue('無法轉檔，請重新匯出')
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
            proc.stdout.close()
    after, tracks = probe(tmp)
    if abs(after-duration) > .6 or not {'video','audio'}.intersection(tracks):
        raise Issue('轉檔後時長異常')
    if video and audio:
        def offset(s):
            return float(s['audio'].get('start_time',0))-float(s['video'].get('start_time',0))
        if abs(offset(tracks)-offset(streams)) > .15:
            raise Issue('音畫起點差異過大')
    os.replace(tmp,out)


def presentation_text(path):
    """Read the ordered text layer only. Do not fetch links or render objects."""
    import zipfile
    from xml.etree import ElementTree as et
    with zipfile.ZipFile(path) as archive:
        entries=archive.infolist()
        if len(entries)>5000 or sum(x.file_size for x in entries)>160*1024**2:
            raise Issue('簡報內容過大')
        def xml(name):
            if archive.getinfo(name).file_size>8_000_000:
                raise Issue('簡報 XML 超過限制')
            raw=archive.read(name)
            if b'<!DOCTYPE' in raw.upper() or b'\x00' in raw:
                raise Issue('簡報格式不支援')
            return et.fromstring(raw)
        doc=xml('ppt/presentation.xml')
        rels=xml('ppt/_rels/presentation.xml.rels')
        links={e.get('Id'):e.get('Target','').removeprefix('/ppt/') for e in rels
               if e.get('TargetMode')!='External' and e.get('Type','').endswith('/slide')}
        nodes=doc.findall('.//{*}sldIdLst/{*}sldId')
        if not 1<=len(nodes)<=600:
            raise Issue('投影片數須為 1 至 600 張')
        words=[]
        for s in nodes:
            key=s.get('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id')
            target=links.get(key,'')
            if not re.fullmatch(r'slides/slide[0-9]+\.xml',target):
                raise Issue('無法確認原始投影片順序')
            slide=xml('ppt/'+target)
            words.append(' '.join(el.text or '' for el in slide.iterfind('.//{*}t'))[:5000])
        return words



def slides(pdf):
    if not pdf:
        return [],[]
    import pypdfium2 as pf
    import numpy as np
    with pf.PdfDocument(pdf) as doc:
        if len(doc)>600:
            raise Issue('請將簡報分成小於 600 頁的檔案')
        pages,words=[],[]
        for page in doc:
            tx=page.get_textpage()
            try:
                words.append(tx.get_text_bounded()[:5000])
            finally:
                tx.close()
            image=page.render(scale=180/max(page.get_size())).to_pil().convert('L').resize((128,96))
            pages.append(np.array(image,dtype=np.float32))
            page.close()
        return pages,words


def chapters(meta, duration, size):
    rows=json.loads(checked_text(meta))
    if isinstance(rows,dict):
        rows=rows.get('chapters',rows.get('slides'))
    if not isinstance(rows,list) or len(rows)>2000:
        raise Issue('章節 JSON 格式錯誤')
    out=[]
    for r in rows:
        start=float(r.get('startSec',r.get('time',-1)))
        page=r.get('page')
        if not 0<=start<duration or (page is not None and (type(page)!=int or not 1<=page<=(size or 10000))):
            raise Issue('章節時間或頁碼越界')
        out.append(dict(startSec=start,page=page,title=str(r.get('title','章節'))[:100],basis='專案時間碼'))
    return sorted(out,key=lambda x:x['startSec'])


def scenes(path,duration,pages,tick):
    import cv2
    import numpy as np
    cap=cv2.VideoCapture(str(path))
    out=[]
    prev=None
    try:
        for t in range(0,math.ceil(duration),max(2,math.ceil(duration/1200))):
            tick(40+int(12*t/duration))
            cap.set(cv2.CAP_PROP_POS_MSEC,t*1000)
            ok,img=cap.read()
            if not ok:
                continue
            grey=cv2.resize(cv2.cvtColor(img,cv2.COLOR_BGR2GRAY),(128,96)).astype(np.float32)
            if prev is not None and np.abs(grey-prev).mean()<9:
                continue
            prev=grey
            row=dict(startSec=t,title='畫面切換候選',basis='場景變化 · 待核')
            scores=sorted((float(np.abs(grey-p).mean()),i) for i,p in enumerate(pages))
            if scores and scores[0][0]<23 and (len(scores)==1 or scores[1][0]-scores[0][0]>4):
                i=scores[0][1]
                row.update(page=i+1,basis='畫面比對 · 待核')
                # Require an actual area of change, not a one-pixel resampling edge.
                delta=(np.abs(grey-pages[i])>75).astype(np.uint8)
                delta=cv2.morphologyEx(delta,cv2.MORPH_OPEN,np.ones((3,3),np.uint8))
                ys,xs=np.where(delta)
                if len(xs)>45:
                    row['title']=f'圖表／手寫差異候選 x{round(xs.mean()/1.28)}% y{round(ys.mean()/.96)}%'
            out.append(row)
    finally:
        cap.release()
    return out


def keywords(t):
    return set(re.findall(r'[A-Za-z][A-Za-z0-9-]{2,}|(?=([\u4e00-\u9fff]{2}))',t))-{''} | set(re.findall(r'[a-z][a-z0-9-]{2,}',t.lower()))


def estimate(rows,words):
    pages=[keywords(w) for w in words]
    out=[]
    for r in rows:
        q=keywords(r['textOriginal'])
        best=sorted([(len(q&p),i) for i,p in enumerate(pages)],reverse=True)
        if best and best[0][0]>=2 and (len(best)==1 or best[0][0]>best[1][0]):
            i=best[0][1]+1
            if not out or out[-1]['page']!=i:
                out.append(dict(startSec=r['startSec'],page=i,title='字幕與簡報文字交集',basis='文字推估 · 低信心待核'))
    return out


def transcribe(path,duration,model,folder,words,tick,device='cpu'):
    if not model or not (model/'model.bin').is_file():
        raise Issue('待離線 Whisper 模型或授權字幕')
    from faster_whisper import WhisperModel
    from opencc import OpenCC
    cc=OpenCC('s2tw')
    def load(which):
        return WhisperModel(str(model),device=which,compute_type='int8' if which=='cpu' else 'float16',
                            cpu_threads=4,local_files_only=True)
    try:
        net=load(device)
    except (RuntimeError,ValueError):
        net=load('cpu')
    terms=list(dict.fromkeys(re.findall(r'\b[A-Za-z][A-Za-z0-9-]{2,25}\b',' '.join(words))))[:60]
    rows=[]
    for i,sec in enumerate(range(0,math.ceil(duration),300)):
        tick(54+int(43*sec/duration))
        part=folder/f'part-{i}.json'
        if not part.exists():
            start=max(0,sec-2)
            with tempfile.TemporaryDirectory(dir=folder) as temp:
                wav=Path(temp)/'chunk.wav'
                tool(['ffmpeg','-v','error','-nostdin','-ss',str(start),'-i',str(path),'-t','304','-vn','-ar','16000','-ac','1',str(wav)])
                import wave
                import numpy as np
                with wave.open(str(wav),'rb') as pcm:
                    samples=np.frombuffer(pcm.readframes(pcm.getnframes()),dtype='<i2').astype(np.float32)/32768
                kwargs=dict(beam_size=3,language='zh',vad_filter=True,condition_on_previous_text=False,
                            hotwords=' '.join(terms),hallucination_silence_threshold=2,word_timestamps=True)
                try:
                    segments=list(net.transcribe(samples,**kwargs)[0])
                except RuntimeError:
                    if device=='cpu':
                        raise
                    net=load('cpu')
                    segments=list(net.transcribe(samples,**kwargs)[0])
            local=[]
            for s in segments:
                raw=s.text.strip()
                if not raw or s.no_speech_prob>.65 or s.compression_ratio>2.4 or re.search(r'(.{2,12})\1{3,}',raw):
                    continue
                if start+s.start>=sec+300 or start+s.end<=sec:
                    continue
                a,b=round(start+s.start,3),min(duration,round(start+s.end,3))
                if b<=a:
                    continue
                local.append(dict(startSec=a,endSec=b,textOriginal=raw,textEdited=cc.convert(raw)))
            tmp=part.with_suffix('.tmp')
            tmp.write_text(json.dumps(local),encoding='utf8')
            os.replace(tmp,part)
        for r in json.loads(part.read_text(encoding='utf8')):
            if rows and r['startSec']<rows[-1]['endSec']+1 and (r['textOriginal']==rows[-1]['textOriginal'] or
                    r['endSec']<=rows[-1]['endSec']):
                continue
            rows.append(r)
    if not rows:
        raise Issue('未偵測到可用語音，請核對音軌')
    return rows
