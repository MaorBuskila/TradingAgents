"""Synthetic records exercise only the offline consistency checker."""
import json
from pathlib import Path
import tempfile
import unittest

from scripts.audit_nvda import ROLES, audit, reconcile


class AuditTests(unittest.TestCase):
    def put(self, name, obj):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(obj))

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        day, ts = "2026-12-22", "2026-12-22T22:00:00+00:00"
        rows = {"ChartExchange": [f"{day}|11|12|9|10|0%|1000"],
                "Stock Analysis": ["Dec 22, 2026|11|12|9|10|10|0%|1000"]}
        check = reconcile("NVDA", day, rows)
        src = dict(asOf=ts, sessions={day: check}, priceCheck=check)
        self.live = dict(sessions=[day], pages=rows, packet=dict(symbol="NVDA", expected=day, asOf=ts))
        text = "**Rating**: Hold"
        self.state = dict(company_of_interest="NVDA", trade_date=day, final_trade_decision=text,
                          risk_debate_state=dict(judge_decision=text))
        records = []
        for role in ROLES:
            item = dict(id=role, role=role, run="test")
            out = dict(rating="Hold", executive_summary="[E1]") if role == "portfolio_manager" else "[E1]"
            base = "queue/test/" + role + "/" + role
            self.put(base + ".request.json", dict(item, symbol="NVDA", day=day, messages=["[E1]"]))
            self.put(base + ".reply.json", dict(item, response=out))
            records.append(dict(role=role, visible=["E1"], cited=["E1"], usable=["E1"],
                                unsupported=[], reasons=[]))
        evidence = {k: dict(tool="get_stock_data", status=s, cutoff=day, result="fixture")
                    for k, s in (("E1", "ok"), ("E2", "blocked"))}
        self.log = dict(id="test", state=self.state, input_summary=src, price_check=check,
                        role_audit=records, optimizer={}, wait_reasons=[], started_at=ts, completed_at=ts,
                        cutoff=day, decision="Hold", ticker="NVDA", replay=False, evidence=evidence)
        self.v = dict(run="test", sources=src, roles=sorted(ROLES), exchanges=12, audit=records, optimizer={},
                      reasons=[], started=ts, completed=ts, decision="Hold", logs_match=True,
                      evidence={k: [e["tool"], e["status"]] for k, e in evidence.items()})

    def check(self):
        self.put("live.json", self.live)
        self.put("sources.json", self.v["sources"])
        self.put("verified.json", self.v)
        self.put("NVDA/log/run_test.json", self.log)
        self.put("NVDA/log/full_states_log_test.json", self.state)
        return audit(self.root)

    def test_pass_with_optional_gap(self):
        report = self.check()
        self.assertTrue(report["passed"])
        self.assertEqual(report["gaps"], ["E2"])

    def test_wait_is_not_a_pass(self):
        self.v["decision"] = self.log["decision"] = "Wait"
        self.state["final_trade_decision"] = self.state["risk_debate_state"]["judge_decision"] = "Rating: Wait"
        self.assertEqual(self.check()["status"], "WITHHELD")

    def test_reject_altered_price(self):
        self.live["pages"]["ChartExchange"][0] = "2026-12-22|11|12|8|10|0%|1000"
        with self.assertRaisesRegex(ValueError, "price"):
            self.check()

    def test_reject_substituted_reply(self):
        self.put("queue/test/bear/bear.reply.json", dict(id="bear", role="bull", run="test", response="[E1]"))
        with self.assertRaisesRegex(ValueError, "identity"):
            self.check()

    def test_reject_invalid_citation(self):
        self.put("queue/test/bear/bear.reply.json", dict(id="bear", role="bear", run="test", response="[E3]"))
        with self.assertRaisesRegex(ValueError, "citation"):
            self.check()

    def test_reject_changed_pm_rating(self):
        out = dict(rating="Sell", executive_summary="[E1]")
        self.put("queue/test/portfolio_manager/portfolio_manager.reply.json",
                 dict(id="portfolio_manager", role="portfolio_manager", run="test", response=out))
        with self.assertRaisesRegex(ValueError, "rating"):
            self.check()


if __name__ == "__main__":
    unittest.main()
