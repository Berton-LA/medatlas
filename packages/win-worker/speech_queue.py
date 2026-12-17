"""Single local consumer. Reads only verified media in the private native vault."""
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
from medatlas_worker.media_transcript import transcribe_authorized_local_media

def enqueue(db, rid, rows):
    if not rows or not rows[0].get('hasAudio'):
        return False
    db.execute('CREATE TABLE IF NOT EXISTS speech(entry INTEGER PRIMARY KEY, state TEXT NOT NULL)')
    db.execute("INSERT OR IGNORE INTO speech VALUES (?, 'queued')", (rid,))
    return True

def launch(root):
    if not os.environ.get('MEDATLAS_WHISPER_MODEL'):
        return
    subprocess.Popen([sys.executable, '-B', str(Path(__file__).resolve()), str(root)],
        stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0)|getattr(subprocess,'BELOW_NORMAL_PRIORITY_CLASS',0))

def official(db, course, page):
    return any(json.loads(meta).get('safePageUrl')==page for meta, in db.execute(
        "SELECT meta FROM versions WHERE course=? AND json_extract(meta,'$.format') IN ('srt','vtt')",(course,)))

def process(root, db, rid, transcribe=transcribe_authorized_local_media):
    from native_eeclass import emphasis, now
    course,sha,meta,chapter=db.execute('SELECT course,sha,meta,chapter FROM versions WHERE rowid=?',(rid,)).fetchone()
    data=json.loads(meta)
    book=json.loads(chapter)
    if not sha or not re.fullmatch('[a-f0-9]{64}',sha) or not book['parts'][0].get('hasAudio'):
        raise ValueError('scope')
    path=root/sha
    if path.resolve().parent!=root.resolve():raise ValueError('scope')
    if official(db,course,data['safePageUrl']):return 'official'
    with path.open('rb') as f:
        if hashlib.file_digest(f,'sha256').hexdigest()!=sha:raise ValueError('changed')
    def control():
        if (root/('cancel-'+str(rid))).exists():return 'cancel'
        if (root/'pause-speech').exists():return 'pause'
    result=transcribe(path, True, checkpoint=root/(sha+'.segments.json'), control=control)
    if control():return control()
    if not result['ok']:return result['caption_status']
    if official(db,course,data['safePageUrl']):return 'official'
    segments=result['segments']
    book['parts']=[dict(cue=i+1,seconds=s['start_sec'],end=s['end_sec'],text=s['text'],
        candidate=emphasis(s['text'],segments[i-1]['text'] if i else '',segments[i+1]['text'] if i+1<len(segments) else ''),verified=False,method='local_whisper') for i,s in enumerate(segments)]
    book['method']='local_whisper'
    data['captionStatus']='draft'
    data['lastAIAt']=now()
    db.execute('UPDATE versions SET chapter=?,meta=? WHERE rowid=?',(json.dumps(book),json.dumps(data),rid))
    return 'draft'

def drain(root):
    # Separate SQLite lock, released by Windows even if a process is interrupted.
    lock=sqlite3.connect(root/'speech-lock.sqlite',timeout=0)
    try:
        try:lock.execute('BEGIN IMMEDIATE')
        except sqlite3.OperationalError:return
        db=sqlite3.connect(root/'native.sqlite',timeout=15)
        try:
            while not (root/'pause-speech').exists():
                row=db.execute("SELECT entry FROM speech WHERE state IN ('queued','pause') ORDER BY entry LIMIT 1").fetchone()
                if not row:return
                try:
                    status=process(root,db,row[0])
                except Exception:
                    db.rollback()
                    status='failed'
                db.execute("UPDATE speech SET state=? WHERE entry=? AND state!='cancel'",(status,row[0]))
                db.commit()
                if status=='pause':return
        finally:db.close()
    finally:lock.close()

if __name__=='__main__':
    drain(Path(sys.argv[1]))
