"""Offline OCR for an authorized PDF. Requires PyMuPDF and rapidocr_onnxruntime."""
import argparse, hashlib, json, os
from pathlib import Path

def index(source, target):
    import pymupdf
    import numpy as np
    from rapidocr_onnxruntime import RapidOCR
    with source.open('rb') as stream:
        version=hashlib.file_digest(stream,'sha256').hexdigest()
    target.mkdir(exist_ok=True,parents=True)
    cache=target/(version+'-rapid-v1')
    cache.mkdir(exist_ok=True)
    engine=None
    rows=[]
    with pymupdf.open(source) as doc:
        for n,page in enumerate(doc,1):
            checkpoint=cache/f'{n}.json'
            if checkpoint.exists():
                rows.append(json.loads(checkpoint.read_text('utf8')))
                continue
            text=page.get_text().strip()
            status='text'
            if len(text)<40:
                if engine is None:
                    engine=RapidOCR(intra_op_num_threads=2,inter_op_num_threads=1)
                scale=1400/max(page.rect.width,page.rect.height)
                pix=page.get_pixmap(matrix=pymupdf.Matrix(scale,scale),alpha=False)
                image=np.frombuffer(pix.samples,dtype=np.uint8).reshape(pix.height,pix.width,3)
                result,_=engine(np.ascontiguousarray(image[:,:,::-1]),use_cls=False)
                words=[str(t[1]) for t in result or [] if float(t[2])>=.65]
                extracted=' '.join(words)
                status='ocr' if len(extracted)>=40 else 'review'
                text=extracted or text
            row=dict(page=n,text=text,status=status)
            rows.append(row)
            temp=checkpoint.with_suffix('.tmp')
            temp.write_text(json.dumps(row,ensure_ascii=False),'utf8')
            os.replace(temp,checkpoint)
            print(n,status,len(text),flush=True)
    name=target/(source.stem+'-'+version[:10]+'.maocr')
    temp=name.with_suffix('.tmp')
    temp.write_text(json.dumps(dict(format='medatlas-ocr-v1',title=source.name,version=version,pages=rows),ensure_ascii=False),'utf8')
    os.replace(temp,name)
    return name

if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('source',type=Path)
    cli.add_argument('target',type=Path)
    args=cli.parse_args()
    print(index(args.source,args.target))
