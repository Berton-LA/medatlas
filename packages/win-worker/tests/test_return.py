import unittest
from unittest.mock import patch
from short_lesson import submitted_recall

class QuizReturn(unittest.TestCase):
    def test_scoped_answers(self):
        scene=dict(type='quiz',id='quiz',content=dict(questions=[dict(id='q',question='Recall')]))
        sessions=[dict(kind='quizAttempt',stageId='local',id='attempt'),dict(kind='quizAttempt',stageId='other',id='unused')]
        def record(phase,scene_id,value):
            return dict(sceneId=scene_id,payload=dict(payloadVersion=1,phase=phase,answers={'q':value}))
        records=[record('submitted','quiz','done'),record('draft','quiz','draft'),record('reviewed','another','wrong')]
        with patch('short_lesson.call',side_effect=[{'learnerKey':'local'},sessions,records]) as api:
            self.assertEqual(submitted_recall('local',[scene]),['Recall ｜ done'])
            self.assertIn('/attempt/',api.call_args.args[1])

