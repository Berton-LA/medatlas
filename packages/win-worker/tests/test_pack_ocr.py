import json
import sqlite3
import unittest
from pack_ocr_drafts import digest, attach

class PortableDraftTests(unittest.TestCase):
    def test_source_and_owner(self):
        db=sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        db.execute('CREATE TABLE lessons(id TEXT PRIMARY KEY,draft TEXT)')
        source='Example sentence for testing. '*4
        page=dict(page=1,status='ocr',text=source)
        data=dict(format='medatlas-ocr-v1',title='book',version='abc',pages=[page])
        key=digest(json.dumps([digest('local'),'book · 頁 1 · OCR 待核對 · abc',source.strip()],ensure_ascii=False))
        draft=dict(guide='G',body='B',term='T',recall='R',quote='Example sentence',notes='private')
        db.execute('INSERT INTO lessons VALUES(?,?)',(key,json.dumps(draft)))
        self.assertEqual(attach(data,db,'local'),1)
        self.assertNotIn('notes',page['draft'])
        self.assertEqual(attach(data,db,'other'),0)
        self.assertNotIn('draft',page)
        db.execute('UPDATE lessons SET draft=?',(json.dumps(dict(draft,quote='inconsistent quote')),))
        with self.assertRaises(ValueError):attach(data,db,'local')
