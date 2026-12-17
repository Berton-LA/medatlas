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
        p=self.inbox/'c'/('a_test'+ext)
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
