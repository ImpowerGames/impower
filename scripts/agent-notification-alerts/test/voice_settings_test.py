import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
from voice_settings import read_voice, save_voice, voice_label

class VoiceSelectionTests(unittest.TestCase):
    def test_selection_persists_and_invalid_values_do_not_replace_it(self):
        with tempfile.TemporaryDirectory() as directory:
            self.assertEqual(read_voice(directory, 'bm_lewis'), 'bm_lewis')
            save_voice(directory, 'am_michael', ['bm_lewis', 'am_michael'])
            self.assertEqual(read_voice(directory, 'bm_lewis'), 'am_michael')
            with self.assertRaises(ValueError):
                save_voice(directory, 'missing', ['bm_lewis', 'am_michael'])
            self.assertEqual(read_voice(directory, 'bm_lewis'), 'am_michael')
            self.assertEqual(voice_label('bm_lewis'), 'Lewis — British Male')
            self.assertEqual(list(Path(directory).glob('*.tmp')), [])

    def test_corrupt_settings_fall_back(self):
        with tempfile.TemporaryDirectory() as directory:
            for value in ['broken', 'null', '[]', '{"voice": 42}']:
                (Path(directory) / 'voice.json').write_text(value)
                self.assertEqual(read_voice(directory, 'bm_lewis'), 'bm_lewis')

if __name__ == '__main__':
    unittest.main()
