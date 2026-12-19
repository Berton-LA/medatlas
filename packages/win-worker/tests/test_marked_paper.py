import unittest
from marked_paper import marked_rows

class Page:
    def __init__(self, *lines):
        self.lines=lines
    def get_text(self,*args,**kwargs):
        return {'blocks':[{'lines':[{'spans':[{'text':text,'color':color} for text,color in line]} for line in self.lines]}]}

class MarkedPaper(unittest.TestCase):
    def test_source_numbers_page_break_and_red_space(self):
        red=0xff0000
        paper=[Page([('1. stem (A) one',0),(' ',red),('{B) two',red)]),
               Page([('(C) three',0)],[('2. stem (A) one (B) two (C) three',0)])]
        first,second=list(marked_rows(paper))
        self.assertEqual(first['marked'],['B'])
        self.assertEqual(first['issues'],[])
        self.assertEqual(first['lastPage'],2)
        self.assertIn('key',second['issues'])

    def test_conflicting_keys_and_gaps(self):
        row=next(marked_rows([Page([('3. stem ',0),('(A) a (B) b',0xff0000),('(C) c',0)])]))
        self.assertIn('sequence',row['issues'])
        self.assertIn('key',row['issues'])
