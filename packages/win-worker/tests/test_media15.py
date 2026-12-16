from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
import json
import secrets
import time
from fastapi.testclient import TestClient
from medatlas_worker.media_server import SITE, Library, create
from medatlas_worker.lecture import Issue, safe, cues, vtt, estimate, chapters

SRT='1\n01:20:03,250 --> 01:20:05,125\nexample text\n'

class Media(TestCase):
    def test_pptx_order_offline(self):
        from medatlas_worker.lecture import presentation_text
        import zipfile
        path=self.root/'one.pptx'
        def sample(target):
            with zipfile.ZipFile(path,'w') as f:
                f.writestr('ppt/presentation.xml',
                    '<ppt><sldIdLst xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sldId r:id="b"/><sldId r:id="a"/></sldIdLst></ppt>')
                f.writestr('ppt/_rels/presentation.xml.rels',
                    f'<r><n Id="b" Type="p/slide" Target="{target}"/><n Id="a" Type="p/slide" Target="slides/slide1.xml"/></r>')
                for i in (1,2):
                    f.writestr(f'ppt/slides/slide{i}.xml',f'<s><t>slide {i}</t></s>')
        sample('/ppt/slides/slide2.xml')
        self.assertEqual(presentation_text(path),['slide 2','slide 1'])
        sample('https://example.invalid/slide2.xml')
        with self.assertRaises(Issue):
            presentation_text(path)

    def setUp(self):
        temp=TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name)/'input'
        self.root.mkdir()
        self.out=self.root.parent/'processed'
        (self.root/'one.srt').write_text(SRT)
        self.lib=Library(self.root,self.out)
        self.key=next(iter(self.lib.files))
        self.lib.run(self.key)
        self.rev=self.lib.jobs[self.key]['revision']
        self.folder=self.out/self.rev
        self.code=secrets.token_hex(8)
        self.client=TestClient(create(self.lib,self.code),base_url='http://127.0.0.1:8765',headers={'origin':SITE})
        self.addCleanup(self.client.close)

    def login(self):
        token=self.client.post('/pair',content=self.code).json()['token']
        return {'authorization':'Bearer '+token,'X-Revision':self.rev}

    def test_denials(self):
        c=self.client
        self.assertEqual(c.get('/jobs').status_code,401)
        self.assertEqual(c.post('/pair',content='bad').status_code,403)
        a=self.login()
        self.assertEqual(c.get('/jobs',headers={**a,'origin':SITE+'.example'}).status_code,403)
        self.assertEqual(c.get('/jobs',headers={**a,'host':'localhost:8765'}).status_code,403)
        self.assertEqual(c.get('/jobs?query=x',headers=a).status_code,403)
        self.assertEqual(c.get('/video/unknown',headers=a).status_code,404)
        self.assertEqual(c.get('/video/'+self.key,headers={**a,'X-Revision':'bad'}).status_code,409)
        self.assertEqual(c.get('/jobs',headers={**a,'authorization':'Bearer expired'}).status_code,401)
        with patch('medatlas_worker.media_server.time.monotonic',return_value=time.monotonic()+12000):
            self.assertEqual(c.get('/jobs',headers=a).status_code,401)
        with self.assertRaises(ValueError):
            create(self.lib,self.code,'https://example.invalid')

    def test_rescan_does_not_expose_partial_catalog(self):
        import threading
        auth=self.login()
        started=threading.Event()
        done=[]
        def load():
            started.set()
            done.append(self.client.get('/index/'+self.key,headers=auth))
        with self.lib.lock:
            old=self.lib.files
            self.lib.files={}
            thread=threading.Thread(target=load)
            thread.start()
            started.wait(1)
            try:
                thread.join(.25)
            finally:
                self.lib.files=old
        thread.join(4)
        self.assertEqual(done[0].status_code,200)
        self.assertEqual(done[0].json().get('revision'),self.rev)
        self.assertEqual(self.client.get('/api/health',headers=auth).json().get('helper'),'15.7')

    def test_ranges(self):
        (self.folder/'play.mp4').write_bytes(bytes(range(90)))
        url='/video/'+self.key
        a=self.login()
        c=self.client
        r=c.options(url,headers={'access-control-request-method':'GET','access-control-request-headers':'authorization,range,x-revision'})
        self.assertEqual(r.headers['access-control-allow-origin'],SITE)
        for h,i,j in [('bytes=0-9',0,9),('bytes=-5',85,89),('bytes=31-',31,89),('bytes=80-190',80,89)]:
            r=c.get(url,headers={**a,'range':h})
            self.assertEqual(r.status_code,206)
            self.assertEqual(r.content,bytes(range(i,j+1)))
            self.assertEqual(r.headers['content-type'],'video/mp4')
            self.assertEqual(r.headers['accept-ranges'],'bytes')
            self.assertEqual(r.headers['content-range'],f'bytes {i}-{j}/90')
            self.assertEqual(int(r.headers['content-length']),j-i+1)
            self.assertIn('no-store',r.headers['cache-control'])
        for h in ('bytes=90-','bytes=4-2','bytes=1-2,4-6','bytes=-0','bad'):
            r=c.get(url,headers={**a,'range':h})
            self.assertEqual(r.status_code,416)
            self.assertEqual(r.headers['content-range'],'bytes */90')

    def test_sidecars(self):
        self.assertEqual(cues(vtt(cues(SRT)))[0]['startSec'],4803.25)
        self.assertEqual(json.loads((self.folder/'index.json').read_text(encoding='utf8'))['durationSec'],4805.125)
        self.assertEqual(estimate([{'textOriginal':'alpha beta','startSec':0}],['alpha gamma','alpha beta'])[0]['page'],2)
        with self.assertRaises(Issue):
            safe(self.root,self.folder/'index.json')
        with self.assertRaises(Issue):
            Library(self.root,self.root/'nested')
        with self.assertRaises(Issue):
            cues('00:00:61,000 --> 00:01:10,000\nx')
        ch=self.root/'one.chapters.json'
        ch.write_text('[{"startSec":10,"page":2}]')
        with self.assertRaises(Issue):
            chapters(ch,8,2)
        with self.assertRaises(Issue):
            chapters(ch,12,1)

    def test_restart_dedupe_and_failure(self):
        (self.root/'two.srt').write_text(SRT)
        (self.root/'login.mp4').write_bytes(b'<html>login</html>')
        (self.root/'broken.ecm').write_bytes(b'invalid')
        self.lib.update(self.key,status='running')
        lib=Library(self.root,self.out)
        self.assertEqual(len(lib.files),3)
        self.assertEqual(lib.jobs[self.key]['status'],'queued')
        for action,state in [('pause','paused'),('cancel','cancelled'),('resume','queued')]:
            self.assertTrue(lib.act(self.key,action))
            self.assertEqual(lib.jobs[self.key]['status'],state)
        for k in lib.files:
            lib.run(k)
        self.assertEqual(sum(x['status']=='failed' for x in lib.jobs.values()),2)
        self.assertEqual(lib.jobs[self.key]['status'],'ready')
        self.assertTrue(any('EverCam' in x['error'] for x in lib.jobs.values()))
        (self.root/'two.srt').unlink()
        (self.root/'one.srt').write_text(SRT.replace('example','version'))
        changed=Library(self.root,self.out)
        self.assertTrue(changed.jobs[self.key]['changed'])
        self.assertNotEqual(self.rev,changed.jobs[self.key]['revision'])
        self.assertIn('example',(self.folder/'original.vtt').read_text())
