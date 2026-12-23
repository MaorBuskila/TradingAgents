import unittest
from datetime import datetime, timedelta
from scripts.check_nvda_session import NY, check, dates, START, SNAPSHOT


class TestSessions(unittest.TestCase):
    def setUp(self):
        self.target = "2026-12-28"
        self.now = datetime(2026, 12, 28, 21, 30, tzinfo=NY)
        self.history = [dict(date=d) for d in dates(START, SNAPSHOT)]
        self.data = dict(packet=dict(symbol="NVDA", expected=self.target,
                                     asOf="2026-12-29T02:28:30Z"),
                         collection=dict(finishedAt="2026-12-29T02:29:00Z"),
                         sessions=["2026-12-" + d for d in ("21", "22", "23", "24", "28")])

    def run_check(self):
        return check(self.data, self.history, self.target, self.now)

    def test_calendar(self):
        self.assertEqual(self.run_check()["total_rows"], 375)
        self.assertEqual(dates("2026-12-24", "2026-12-28"), ["2026-12-24", "2026-12-28"])
        with self.assertRaises(ValueError):
            dates(START, "2027-01-04")

    def test_omitted_inside_snapshot(self):
        self.history.pop(150)
        self.assertRaises(ValueError, self.run_check)

    def test_live_hole(self):
        self.data["sessions"].pop(1)
        self.assertRaises(ValueError, self.run_check)

    def test_injected_holiday(self):
        self.data["sessions"].insert(-1, "2026-12-25")
        self.assertRaises(ValueError, self.run_check)

    def test_wrong_close(self):
        self.data["packet"]["expected"] = "2026-12-24"
        self.assertRaises(ValueError, self.run_check)

    def test_old_packet(self):
        self.now += timedelta(minutes=35)
        self.assertRaises(ValueError, self.run_check)

    def test_future_clock(self):
        self.now -= timedelta(minutes=5)
        self.assertRaises(ValueError, self.run_check)

    def test_intraday(self):
        self.now = self.now.replace(hour=15)
        self.data["packet"]["asOf"] = self.data["collection"]["finishedAt"] = self.now.isoformat()
        self.assertRaises(ValueError, self.run_check)


if __name__ == "__main__":
    unittest.main()
