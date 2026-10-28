"""التحديث التلقائي لبرنامج لابتوب حارث: fast-forward من main بس، وما يكتب فوق تعديل محلي."""
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'bot' / 'laptop' / 'factory'))
import factory_agent as fa  # noqa: E402


def git(cwd, *a):
    return subprocess.run(['git', '-C', str(cwd), '-c', 'user.email=t@t', '-c', 'user.name=t', *a],
                          capture_output=True, text=True, check=True)


@unittest.skipUnless(shutil.which('git'), 'git غير موجود')
class AutoUpdate(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        t = Path(self.tmp.name)
        self.origin, self.dev, self.laptop = t / 'origin.git', t / 'dev', t / 'laptop'
        subprocess.run(['git', 'init', '-q', '--bare', '-b', 'main', str(self.origin)], check=True)
        subprocess.run(['git', 'clone', '-q', str(self.origin), str(self.dev)], check=True)
        git(self.dev, 'checkout', '-q', '-b', 'main')
        f = self.dev / 'bot' / 'laptop' / 'factory'
        f.mkdir(parents=True)
        (f / 'x.py').write_text('v = 1\n')
        git(self.dev, 'add', '-A'); git(self.dev, 'commit', '-qm', 'one'); git(self.dev, 'push', '-q', 'origin', 'main')
        subprocess.run(['git', 'clone', '-q', '-b', 'main', str(self.origin), str(self.laptop)], check=True)

    def tearDown(self):
        self.tmp.cleanup()

    def push(self, rel, text):
        p = self.dev / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text)
        git(self.dev, 'add', '-A'); git(self.dev, 'commit', '-qm', 'next'); git(self.dev, 'push', '-q', 'origin', 'main')

    def test_new_factory_code_is_pulled_and_asks_for_restart(self):
        self.push('bot/laptop/factory/x.py', 'v = 2\n')
        self.assertTrue(fa.auto_update(self.laptop))
        self.assertEqual((self.laptop / 'bot/laptop/factory/x.py').read_text(), 'v = 2\n')
        self.assertFalse(fa.auto_update(self.laptop), 'nothing new: no restart')

    def test_other_changes_are_pulled_without_restart(self):
        self.push('docs/a.md', 'x')
        self.assertFalse(fa.auto_update(self.laptop))
        self.assertTrue((self.laptop / 'docs/a.md').exists())

    def test_local_edits_are_never_overwritten(self):
        (self.laptop / 'bot/laptop/factory/x.py').write_text('v = "mine"\n')
        self.push('bot/laptop/factory/x.py', 'v = 3\n')
        self.assertFalse(fa.auto_update(self.laptop))
        self.assertEqual((self.laptop / 'bot/laptop/factory/x.py').read_text(), 'v = "mine"\n')

    def test_only_main_and_only_a_git_checkout(self):
        git(self.laptop, 'checkout', '-q', '-b', 'trial')
        self.push('bot/laptop/factory/x.py', 'v = 4\n')
        self.assertFalse(fa.auto_update(self.laptop))
        self.assertFalse(fa.auto_update(Path(self.tmp.name) / 'nowhere'))


if __name__ == '__main__':
    unittest.main()
