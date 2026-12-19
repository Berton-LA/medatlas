"""Copy quoted lesson drafts for one local account into a portable OCR edition."""
import argparse
import hashlib
import json
import sqlite3
from pathlib import Path

def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()

def attach(data,db,account):
    if data['format']!='medatlas-ocr-v1' or not account:
        raise ValueError('OCR version or account')
    count=0
    for i,row in enumerate(data['pages'],1):
        if i!=row['page']:
            raise ValueError('page order')
        row.pop('draft',None)
        row.pop('digest',None)
        source=row['text'].strip()
        if row['status'] not in ('text','ocr') or not 80<=len(source)<=2200:
            continue
        at='頁 '+str(i)+(' · OCR 待核對' if row['status']=='ocr' else '')
        ref=data['title'][:90]+' · '+at+' · '+data['version'][:20]
        key=digest(json.dumps([digest(account),ref,source],ensure_ascii=False))
        match=db.execute('SELECT draft FROM lessons WHERE id=?',(key,)).fetchone()
        if not match:
            continue
        draft=json.loads(match[0])
        quote=draft['quote']
        if len(quote.strip())<12 or ' '.join(quote.split()) not in ' '.join(source.split()):
            raise ValueError('source quote at page '+str(i))
        row.update(digest=digest(source),draft={k:draft[k] for k in ('guide','body','term','recall','quote')})
        count+=1
    return count

if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('index',type=Path)
    cli.add_argument('database',type=Path)
    cli.add_argument('output',type=Path)
    cli.add_argument('--account',required=True)
    args=cli.parse_args()
    data=json.loads(args.index.read_text('utf8'))
    with sqlite3.connect(args.database.resolve().as_uri()+'?mode=ro',uri=True) as db:
        count=attach(data,db,args.account)
    with args.output.open('x',encoding='utf8') as out:
        json.dump(data,out,ensure_ascii=False)
    print(count,'drafts /',len(data['pages']),'pages')
