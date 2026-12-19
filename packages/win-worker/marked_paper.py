"""Review candidates for PDFs where a keyed edition marks the option in red."""
import re
import unicodedata

def marked_rows(doc):
    text=[]; pages=[]; red=[]
    for n,p in enumerate(doc,1):
        for b in p.get_text('dict',flags=0)['blocks']:
            for line in b.get('lines',[]):
                for span in line['spans']:
                    value=unicodedata.normalize('NFKC',span['text'])
                    text.extend(value)
                    pages.extend([n]*len(value))
                    red.extend([span['color']==0xff0000]*len(value))
                text.append('\n');pages.append(n);red.append(False)
    raw=''.join(text)
    numbers=list(re.finditer(r'(?m)^[ \t]*(\d{1,3})[.、](?!\d)',raw))
    clean=lambda s:' '.join(s.split())
    for i,marker in enumerate(numbers):
        end=numbers[i+1].start() if i+1<len(numbers) else len(raw)
        body=raw[marker.end():end]
        opts=list(re.finditer(r'[(\{]\s*([A-E])\s*\)',body))
        issues=[]
        labels=''.join(o[1] for o in opts)
        if labels not in ('ABC','ABCD','ABCDE'):issues.append('labels')
        if int(marker[1])!=i+1:issues.append('sequence')
        stem=clean(body[:opts[0].start()] if opts else body)
        if not stem or re.search(r'下圖|如圖|附圖|申覆|送分|更正|\?{2,}',stem):issues.append('review')
        values=[]; keys=[]
        for j,o in enumerate(opts):
            stop=opts[j+1].start() if j+1<len(opts) else len(body)
            values.append(clean(body[o.end():stop]))
            start=marker.end()
            if red[start+o.start(1)]:keys.append(o[1])
            elif any(c and not v.isspace() for c,v in zip(red[start+o.end():start+stop],body[o.end():stop])):issues.append('partial')
        if len(keys)!=1:issues.append('key')
        if not all(values) or len(set(values))!=len(values):issues.append('options')
        yield dict(number=int(marker[1]),stem=stem,options=values,marked=keys,issues=issues,
                   page=pages[marker.start()],lastPage=pages[end-1])
