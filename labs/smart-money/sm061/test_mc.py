import unittest
import numpy as np
import mc


class MonteCarlo(unittest.TestCase):
    def test_pairing(self):
        path = np.exp(np.sin(np.arange(80) / 3))
        self.assertEqual(mc.run(path, path), dict(lo=0., hi=0., p=1., breach=1.))

    def test_boundary_and_initial_peak(self):
        self.assertEqual(mc.run([100, 70], [1, 1])['breach'], 0.)
        self.assertEqual(mc.run([100, 69], [1, 1])['breach'], 1.)

    def test_growth(self):
        nav = 1.01 ** np.arange(50)
        s = mc.run(nav, np.ones(50))
        self.assertEqual(s['p'], 1 / 5001)
        self.assertEqual(s['breach'], 0.)
        self.assertAlmostEqual(s['lo'], 100*(nav[-1]-1))
        self.assertAlmostEqual(s['hi'], s['lo'])

    def test_direct_paths(self):
        # Compare block summaries to explicit sampled daily NAVs.
        n = 55
        x, y = np.random.default_rng(81).normal(0., .044, (2, n))
        starts = np.random.default_rng(mc.SEED).integers(n, size=(3, mc.REPS)).T
        ix = ((starts[:, :, None] + np.arange(21)) % n).reshape(mc.REPS, -1)[:, :n]
        paths = np.exp(np.pad(x[ix].cumsum(axis=1), ((0, 0), (1, 0))))
        dd = paths / np.maximum.accumulate(paths, axis=1)
        gap = 100 * (paths[:, -1] - np.exp(y[ix].sum(axis=1)))
        obs = (x-y).sum()
        hits = np.count_nonzero((x-y)[ix].sum(axis=1) - obs >= obs - 1e-12)
        levels = [np.exp(np.r_[0., z.cumsum()]) for z in (x, y)]
        s = mc.run(*levels)
        self.assertEqual(s, mc.run(*levels))
        self.assertEqual(s['p'], (hits+1)/5001)
        self.assertEqual(s['breach'], float(np.mean(dd.min(axis=1) < .70)))
        np.testing.assert_allclose([s['lo'], s['hi']], np.quantile(gap, [.025, .975]))

    def test_invalid(self):
        for bad in ([1, 0], [1, np.nan], [1, np.inf], [1], [[1, 2]]):
            with self.assertRaises(ValueError):
                mc.run(bad, [1, 1])
