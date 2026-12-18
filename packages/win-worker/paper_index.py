"""Offline, read-only PDF queue. Match a local copy by name and Drive size.
Accept only explicit Cognero keys. Never derive a key from distractors."""
import argparse, hashlib, json, re
from pathlib import Path

def parse(pages):
    body, _, key = '\n'.join(pages).replace('\xa0',' ').partition('Answer Key')
    answers={}
    for n, label in re.findall(r'(?m)^ *(\d+)\. *([A-E]) *$',key.split('Scramble Map')[0]):
        answers.setdefault(int(n),[]).append(label)
    body=re.sub(r'(?m)^Copyright Macmillan.*(?:\n.*)*?(?=\n(?:Indicate| *\d+\. )|\Z)','',body)
    blocks=re.split(r'(?m)^ *(\d+)\. +',body)
    rows=[]
    for i in range(1,len(blocks),2):
        n=int(blocks[i])
        chunks=re.split(r'(?m)^ *([A-E])\) *',blocks[i+1])
        clean=lambda s:' '.join(s.split())
        stem=clean(chunks[0])
        options=list(map(clean,chunks[2::2]))
        labels=''.join(chunks[1::2])
        issues=[]
        if n!=len(rows)+1: issues.append('sequence')
        if not stem or not 3<=len(labels)<=5 or labels!='ABCDE'[:len(labels)] or not all(options) or len(set(options))!=len(options): issues.append('structure')
        a=answers.get(n,[])
        if len(a)!=1 or a[0] not in labels: issues.append('key')
        if re.search(r'\b(?:figure|diagram|shown|picture|graph|image|below|structure depicted)\b|[?]{2,}',stem,re.I): issues.append('visual')
        rows.append(dict(number=n,stem=stem,options=options,key=a,issues=issues))
    if set(answers)!=set(range(1,len(rows)+1)) or any('sequence' in r['issues'] for r in rows):
        for r in rows:r['issues'].append('incomplete')
    return rows

def index(path,target):
    import pymupdf
    sha=hashlib.sha256(path.read_bytes()).hexdigest()
    cached=target/(sha+'.json')
    if cached.exists():return json.loads(cached.read_text('utf8'))
    pages=[]; images=[]; needs=[]
    with pymupdf.open(path) as doc:
        for n,p in enumerate(doc,1):
            text=p.get_text()
            pages.append(text)
            if len(text.strip())<40:needs.append(n)
            if p.get_image_info():images.append(n)
    rows=parse(pages)
    for r in rows:
        if images:r['issues'].append('image-review')
    data=dict(sha=sha,pages=pages,images=images,ocr=needs,rows=rows)
    temp=cached.with_suffix('.tmp')
    temp.write_text(json.dumps(data,ensure_ascii=False),'utf8')
    temp.replace(cached)
    return data

if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('inventory',type=Path)
    cli.add_argument('source',type=Path)
    cli.add_argument('output',type=Path)
    args=cli.parse_args()
    args.output.mkdir(parents=True,exist_ok=True)
    result=[]; seen=set()
    for fid,name,size,mime in json.loads(args.inventory.read_text('utf8')):
        rec=dict(id=fid,path=name,status='unavailable')
        result.append(rec)
        p=args.source/Path(name).name
        if p.suffix.lower()!='.pdf' or not p.is_file() or p.stat().st_size!=int(size or 0):continue
        try:
            data=index(p,args.output)
            rows=data['rows']
            dup=0
            for r in rows:
                k=re.sub(r'\W','',r['stem'].casefold())
                if k in seen:dup+=1
                seen.add(k)
            rec.update(status='indexed',sha=data['sha'],pages=len(data['pages']),images=data['images'],ocr=data['ocr'],parsed=len(rows),keys=sum(len(r['key'])==1 for r in rows),pending=sum(bool(r['issues']) for r in rows),duplicates=dup)
        except Exception as exc:rec['status']=type(exc).__name__
    (args.output/'report.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),'utf8')
