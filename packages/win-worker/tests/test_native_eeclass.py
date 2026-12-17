import sqlite3, tempfile, unittest
from pathlib import Path
import native_eeclass as host

class NativeTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.inbox=self.root/'inbox'
        (self.inbox/'c').mkdir(parents=True)
        self.item=dict(safePageUrl='https://eclass.ndmutsgh.edu.tw/media/doc/1',itemId='a',title='Test')
        self.msg=dict(courseId='c',courseName='test',type='EECLASS_IMPORT',item=self.item)
    def put(self,data,ext='.txt'):
        p=self.inbox/'c'/(self.item['itemId']+'_test'+ext)
        p.write_bytes(data)
        self.item.update(filename=str(p),size=p.stat().st_size)
        return host.dispatch(self.msg,self.root,self.inbox)['result']
    def test_replay(self):
        self.assertEqual(self.put(b'one')['change'],'new')
        self.assertEqual(self.put(b'one')['change'],'unchanged')
        self.assertEqual(self.put(b'two')['version'],2)
        self.assertEqual(host.library(self.root,['c'],1)[0]['text'],'one')
        self.assertEqual(len(host.library(self.root,['c'],None)),1)
        self.assertRaises(ValueError,host.library,self.root,['other'],1)
    def test_reject(self):
        for data,ext in [(b'<html>login</html>','.pdf'),(b'%PDF-broken','.pdf'),(b'Error','.txt'),(b'xyz','.crdownload'),(b'','.txt')]:
            with self.assertRaises(Exception):self.put(data,ext)
        self.assertEqual(host.library(self.root,['c'],None),[])
    def test_scope(self):
        self.item.update(filename=__file__,size=Path(__file__).stat().st_size)
        self.assertRaises(ValueError,host.dispatch,self.msg,self.root,self.inbox)
        self.item.update(viewOnly=True)
        self.assertEqual(host.dispatch(self.msg,self.root,self.inbox)['result']['status'],'view_only')
    def test_negation(self):
        self.assertIn('否定',host.emphasis('這很重要但不會考'))
        self.assertIn('否定',host.emphasis('不一定會考'))
        self.assertEqual(host.emphasis('去年考過'),'曾考')

    def test_paginated_cues(self):
        self.put(b'1\n00:00:01,125 --> 00:00:02,250\nLecture\n','.srt')
        self.assertEqual(host.library(self.root,['c'],None)[0]['total'],1)
        row=host.library(self.root,['c'],{'id':1,'offset':0})[0]
        self.assertEqual((row['seconds'],row['end']),(1.125,2.25))
        self.assertRaises(ValueError,host.library,self.root,['other'],{'id':1,'offset':0})
        self.assertRaises(ValueError,host.library,self.root,['c'],{'id':1,'offset':-1})

    def test_queue_excludes_view_only(self):
        self.item.update(viewOnly=True)
        host.dispatch(self.msg,self.root,self.inbox)
        import sqlite3
        db=sqlite3.connect(self.root/'native.sqlite')
        self.addCleanup(db.close)
        self.assertFalse(host.speech_queue.enqueue(db,1,[]))
        self.assertFalse(host.speech_queue.enqueue(db,1,[{'text':'a'}]))
        self.assertRaises(ValueError,host.speech_queue.process,self.root,db,1)

    def test_official_priority_and_recovery(self):
        import sqlite3
        from unittest.mock import patch
        with patch.object(host,'parse',return_value=[{'hasAudio':True,'text':''}]),patch.object(host.speech_queue,'launch'):
            self.put(b'audio-fixture','.wav')
        db=sqlite3.connect(self.root/'native.sqlite')
        self.addCleanup(db.close)
        (self.root/'pause-speech').touch()
        host.speech_queue.drain(self.root)
        self.assertEqual(db.execute('select state from speech').fetchone()[0],'queued')
        (self.root/'pause-speech').unlink()
        self.item.update(itemId='a2')
        self.put(b'1\n00:00:01,125 --> 00:00:02,250\nOfficial\n','.srt')
        host.speech_queue.drain(self.root)
        self.assertEqual(db.execute('select state from speech').fetchone()[0],'official')

    def test_split_negation(self):
        self.assertIn('否定',host.emphasis('會考','這個不'))
        self.assertIn('否定',host.emphasis('很重要','','但不會考'))
