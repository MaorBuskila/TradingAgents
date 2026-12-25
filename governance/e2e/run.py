"""Offline suite. Run from the repository root with python -B -m governance.e2e.run."""
import sys
import unittest
from pathlib import Path


def offline(event, args):
    if event in {'socket.connect', 'socket.getaddrinfo', 'socket.sendto', 'subprocess.Popen', 'os.system'}:
        raise RuntimeError('offline test boundary: ' + event)


if __name__ == '__main__':
    sys.addaudithook(offline)
    root = Path(__file__).resolve().parents[2]
    # The original contract tests import their sibling module by short name.
    sys.path.insert(0, str(root / 'governance/contract'))
    suite = unittest.TestSuite()
    for area in ('contract', 'cost', 'e2e'):
        modules = sorted((root / 'governance' / area).glob('test_*.py'))
        if not modules:
            raise SystemExit('missing tests for ' + area)
        for path in modules:
            suite.addTests(unittest.defaultTestLoader.loadTestsFromName(
                'governance.' + area + '.' + path.stem))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    sys.exit(int(not result.wasSuccessful() or bool(result.skipped)))
