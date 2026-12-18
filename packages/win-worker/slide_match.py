"""Local frame-to-slide candidates for a permitted local video and a PDF.
No streaming, uploads or automated professor attribution."""
import argparse,csv,subprocess
from pathlib import Path
import numpy as np
import pymupdf

def feature(mat):
    mat=mat.astype('float32')
    mat-=mat.mean()
    return mat.ravel()/max(0.001,float(np.linalg.norm(mat)))

def align(video,pdf,times):
    with pymupdf.open(pdf) as doc:
        refs=[]
        for page in doc:
            r=page.rect
            image=page.get_pixmap(matrix=pymupdf.Matrix(96/r.width,54/r.height),colorspace=pymupdf.csGRAY)
            refs.append(feature(np.frombuffer(image.samples,np.uint8).reshape(image.height,image.width)[:54,:96]))
    if len(refs)<2:raise ValueError('at least two slides needed')
    refs=np.stack(refs)
    matches=[]
    for t in times:
        buf=subprocess.check_output(['ffmpeg','-loglevel','error','-protocol_whitelist','file','-ss',str(t),'-i',str(video.resolve()),'-frames:v','1','-vf','scale=96:54:flags=area','-pix_fmt','gray','-f','rawvideo','-'],timeout=35)
        if len(buf)!=5184:
            matches.append(('',0,0));continue
        scores=refs@feature(np.frombuffer(buf,np.uint8))
        a,b=np.argsort(scores)[-2:]
        gap=float(scores[b]-scores[a])
        matches.append((int(b)+1 if scores[b]>=.72 and gap>=.07 else '',round(float(scores[b]),3),round(gap,3)))
    return matches

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    for arg in ('video','pdf','cues','output'):parser.add_argument(arg,type=Path)
    args=parser.parse_args()
    with args.cues.open(encoding='utf-8-sig',newline='') as file:
        header,*rows=csv.reader(file)
    matches=align(args.video,args.pdf,[float(row[0]) for row in rows])
    with args.output.open('x',encoding='utf-8-sig',newline='') as file:
        writer=csv.writer(file)
        writer.writerow(header+['畫面候選頁','相關係數','與次高分差距'])
        for row,match in zip(rows,matches):writer.writerow(row+list(match))
    print('matched',sum(bool(m[0]) for m in matches),'of',len(matches))
