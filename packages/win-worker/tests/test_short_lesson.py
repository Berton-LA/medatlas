import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import short_lesson as lesson

class LessonTests(unittest.TestCase):
    def test_reject_unfounded(self):
        for quote in ('not in source material',None,'short'):
            item=dict(quote=quote,body='example',guide='guide',recall='recall',term='term')
            with patch.object(lesson,'call',return_value={'message':{'content':json.dumps(item)}}):
                self.assertRaises(ValueError,lesson.write_lesson,'A sample paragraph about RNA.')
    def test_reject_cover(self):
        self.assertRaises(ValueError,lesson.lesson,Path('.'),dict(type='LESSON_WRITE',source='RNA Processing',account='a',ref='p1'))
    def test_cache_and_edited_quiz(self):
        with tempfile.TemporaryDirectory() as tmp:
            doc={'stage':{'id':'stage-demo'},'scenes':[]}
            draft=dict(guide='example',body='sample',recall='what?',term='RNA',quote='example source')
            def mock_call(port,path,body=None,method=None):
                self.assertEqual(port,3218)
                if method=='PUT':doc.update(body)
                return doc
            msg=dict(account='a',source='example source '*10,ref='p1',type='LESSON_OPEN')
            with patch.object(lesson,'write_lesson',return_value=draft) as generate,patch.object(lesson,'call',side_effect=mock_call):
                self.assertEqual(lesson.lesson(Path(tmp),msg)[0]['questions'],['what?'])
                doc['scenes'][2]['content']['questions'][0]['question']='updated?'
                msg['type']='LESSON_READ'
                self.assertEqual(lesson.lesson(Path(tmp),msg)[0]['questions'],['updated?'])
                generate.assert_called_once()
