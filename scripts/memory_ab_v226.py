"""Opt-in exact-window adapter and paired Maor manager handoffs on frozen prices."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
import json
import math
from pathlib import Path
import random
import re

import exchange_calendars as xc
import pandas as pd

from scripts.maor_memory_v225 import (
    MANAGER, Propagator, Reflector, ReplayRole, StudyBridge, TradingAgentsGraph,
    TradingMemoryLog, agents, context_as_of, digest, entry_digest, outcome, parse_rating,
    publish, read, references, require, research_run,
)
from tradingagents.agents.utils.evidence import price_issue
from tradingagents.dataflows.research_run import NY, iso, today

SYMBOLS = ("AAPL", "MSFT", "NVDA")
WORKERS = ("one", "two")


class MatchedResolver:
    """Invoke the native pending resolver only on a private log, using exact session dates.

    Supply a provider callable with the signature of live_history. The date limit is
    exclusive and the earliest eligible run is the following exchange session.
    """

    _resolve_pending_entries = TradingAgentsGraph._resolve_pending_entries

    def __init__(self, as_of, history, log, reflector):
        cal = xc.get_calendar("XNYS")
        require(iso(as_of) == as_of and as_of <= today() and cal.is_session(as_of),
                "Expected an available XNYS decision session")
        self.as_of, self.history = as_of, history
        self.memory_log, self.reflector = log, reflector
        self.deferred = {}

    def resolve(self, ticker):
        """Skip a failed provider window and leave that private decision pending."""
        require(isinstance(ticker, str) and re.fullmatch(r"[A-Z][A-Z0-9.-]{0,14}", ticker)
                and ticker != "SPY", "Expected one US stock ticker")
        days = [e["date"] for e in self.memory_log.load_entries() if e["ticker"] == ticker]
        require(len(set(days)) == len(days), "Duplicate decision date")
        self._resolve_pending_entries(ticker)

    def _fetch_returns(self, ticker, trade_date, holding_days=5):
        require(type(holding_days) is int and holding_days == 5, "Only a five-session horizon")
        try:
            cal = xc.get_calendar("XNYS")
            require(iso(trade_date) == trade_date and cal.is_session(trade_date),
                    "Invalid origin")
            dates = cal.sessions_in_range(trade_date, self.as_of)[:6]
            require(len(dates) == 6 and dates[-1].date().isoformat() < self.as_of,
                    "Pending fifth close")
            end = (dates[-1] + timedelta(days=1)).date().isoformat()
            series = {}
            for name in (ticker, "SPY"):
                data = self.history(name, start=trade_date, end=end, auto_adjust=True)
                idx = data.index
                require(isinstance(idx, pd.DatetimeIndex), "Expected a market date index")
                if idx.tz is not None:
                    idx = idx.tz_convert(NY).tz_localize(None)
                require(idx.equals(dates), "Missing, duplicate or shifted market date")
                values = data["Close"].tolist()
                require(all(type(v) in (float, int) for v in values), "Invalid quote type")
                series[name] = values
            rows = [dict(day=d.date().isoformat(), **{s: v[i] for s, v in series.items()})
                    for i, d in enumerate(dates)]
            w = outcome(rows, self.as_of, ticker)
        except Exception as exc:
            # No guess, truncation or substitution when a provider cannot supply all dates.
            self.deferred[ticker, trade_date] = type(exc).__name__
            return None, None, None
        self.deferred.pop((ticker, trade_date), None)
        return w["returns"][ticker], w["alpha"], w["sessions"]


def live_history(ticker, **kwargs):
    """Explicit adapter for a caller-enabled live provider. Never used by the A/B driver."""
    import yfinance as yf
    return yf.Ticker(ticker).history(**kwargs)


def validate(data):
    """Ensure fixed, consecutive US dates and compare rebased paths and daily changes."""
    day, names = data["as_of"], data["sources"]
    require(isinstance(names, list) and len(names) == 2 and all(isinstance(x, str) and x.strip() for x in names)
            and len({x.strip().casefold() for x in names}) == 2, "Two sources required")
    panels = []
    for key in ("primary", "secondary"):
        rows = data[key]
        require(isinstance(rows, list) and len(rows) == 31, "Expected 31 sessions")
        dates = [row["day"] for row in rows]
        expected = xc.get_calendar("XNYS").sessions_in_range(dates[0], day)
        require(dates == list(expected.strftime("%Y-%m-%d"))
                and dates[-1] == day and day <= today(), "Expected 31 aligned sessions")
        for row in rows:
            for name in (*SYMBOLS, "SPY"):
                v = row[name]
                require(type(v) in (float, int) and v > 0 and math.isfinite(v), "Bad price")
        panels.append(pd.DataFrame(rows).set_index("day")[[*SYMBOLS, "SPY"]])
    a, b = panels
    rebased = (a / a.iloc[0]) / (b / b.iloc[0]) - 1
    daily = a.pct_change() - b.pct_change()
    require(all(math.isfinite(x) for frame in [rebased, daily.iloc[1:]]
                for x in frame.values.flat), "Invalid comparison")
    gaps = dict(rebased_bp=float(rebased.abs().max().max()*10000),
                daily_bp=float(daily.abs().max().max()*10000))
    require(max(gaps.values()) <= 5, "Price discrepancy")
    return gaps


def frozen_history(data):
    frame = pd.DataFrame(data["primary"]).set_index("day")
    frame.index = pd.to_datetime(frame.index)

    def provider(name, *, start, end, auto_adjust):
        require(auto_adjust is True, "Adjusted data required")
        part = frame.loc[(frame.index >= start) & (frame.index < end), [name]]
        return part.rename(columns={name: "Close"})
    return provider


def facts(data, symbol):
    day = data["as_of"]
    # Keep all manager indicators separate from the prior six closes.
    recent = data["primary"][-21:]
    prices = [r[symbol] for r in recent]
    ret = prices[-1]/prices[0]-1
    spy = recent[-1]["SPY"]/recent[0]["SPY"]-1
    delta = prices[-1]/prices[-6]-1
    change = prices[-1]/max(prices)-1
    return {
        "E1": f"{symbol} adjusted return over 20 sessions through {day} was {ret:+.2%}.",
        "E2": f"SPY returned {spy:+.2%} on that window. Relative gap {(ret-spy)*100:+.2f} pp.",
        "E3": f"{symbol} last five sessions {delta:+.2%}, current vs 21-close high {change:+.2%}.",
    }


def briefing(data, symbol, past):
    state = Propagator().create_initial_state(symbol, data["as_of"])
    summary = " ".join(f"[{ref}] {text}" for ref, text in facts(data, symbol).items())
    state.update(past_context=past, investment_plan=(
        "Fictional five-session portfolio exercise using frozen adjusted closes only. "
        "Assess a small existing position. No fundamentals or news supplied. " + summary),
        trader_investment_plan="Consider a small relative tilt vs SPY or leave unchanged [E2].")
    state["risk_debate_state"]["history"] = (
        "Scripted risk perspectives for this exercise. A momentum view gives greater weight "
        "to relative performance [E2]. A cautious view questions persistence over one month "
        "[E1]. A neutral view also checks the last five sessions [E3].")
    return state


class WireReplay(ReplayRole):
    """The reflector sends tuples. Compare their exact JSON wire representation."""

    def exchange(self, prompt, tools=(), schema=None):
        if self.role == "reflection":
            prompt = json.loads(json.dumps(prompt))
        return super().exchange(prompt, tools, schema)


class Recorder:
    """A queue per handoff. Replay accepts only the exact saved role, date and messages."""

    def __init__(self, folder, saved):
        self.folder, self.saved = folder, saved
        self.rows = []

    def call(self, worker, symbol, role, run, invoke):
        relative = Path(worker, symbol, role)
        if self.saved is None:
            bridge = StudyBridge(self.folder / relative)
            model = bridge.for_role(role)
            result = invoke(model)
            base = self.folder
        else:
            base = self.saved
        path, = (base / relative).glob("*/*/*.request.json")
        req = read(path)
        reply = read(path.with_name(path.name.replace(".request.", ".reply.")))
        require(req["role"] == role and req["symbol"] == symbol and req["day"] == run.day
                and all(reply[k] == req[k] for k in ("run", "id", "role"))
                and req["run"] == path.parents[1].name and path.parent.name == role
                and path.name == req["id"]+".request.json", "Wrong handoff")
        if self.saved is not None:
            model = WireReplay(role, [(req, reply["response"])])
            result = invoke(model)
            require(model.count == 1, "Unexpected replay count")
            measurement = {}
        else:
            measurement, = bridge.measurements
        text = json.dumps(dict(messages=req["messages"], schema=req["schema"]),
                          ensure_ascii=False, separators=(",", ":"))
        self.rows.append(dict(worker=worker, symbol=symbol, name=role, request=req["id"],
                              input_chars=len(text), output_chars=len(json.dumps(
                                  reply["response"], ensure_ascii=False, separators=(",", ":"))),
                              input_sha256=digest(text.encode()), **measurement))
        return result, req


def remember(folder, data, symbol, recorder):
    rows, target = data["primary"][:6], data["as_of"]
    w = outcome(rows, target, symbol)
    config = {"memory_log_path": str(folder / (symbol + ".md"))}
    log = TradingMemoryLog(config)
    seed = (f"**Rating**: Overweight\nSimulated prior hypothesis only [E1]. "
            f"{symbol} will outperform SPY between this close and the fifth following close.")
    log.store_decision(symbol, w["start"], seed)
    with research_run(w["end"], {}) as run:
        run.symbol = symbol

        def resolve(model):
            graph = MatchedResolver(target, frozen_history(data), log, Reflector(model))
            graph.resolve(symbol)
            require(not graph.deferred, "Unresolved history")
        recorder.call("lessons", symbol, "reflection", run, resolve)
    log = TradingMemoryLog(config)
    entry, = log.load_entries()
    require(entry["decision"] == seed and entry["ticker"] == symbol
            and entry["date"] == w["start"] and entry["raw"] == f"{w['returns'][symbol]:+.1%}"
            and entry["alpha"] == f"{w['alpha']:+.1%}", "Unexpected persisted record")
    receipt = dict(benchmark="SPY", basis="adjusted_close", simulated=True,
                   entry_sha256=entry_digest(entry), end=w["end"],
                   available_at=w["end"]+"T23:59:59Z")
    index = {(symbol, w["start"]): receipt}
    require(not context_as_of(log, index, symbol, target), "Simulated memory escaped")
    text = context_as_of(log, index, symbol, target, allow_simulated=True, n_cross=0)
    require(text and "[prior-E1]" in text and not references(text), "Invalid scoped recall")
    return ("Hypothetical training case only. Current claims need current evidence.\n" + text,
            dict(receipt=receipt, outcome=w))


def manager(data, symbol, past, worker, recorder):
    day = data["as_of"]
    with research_run(day, {"output_language": "English"}) as run:
        run.symbol = symbol
        run.evidence = {k: dict(status="ok", summary=v) for k, v in facts(data, symbol).items()}
        check = dict(symbol=symbol, day=day, verified=True, sources=data["sources"])
        require(price_issue(check, symbol, day) is None, "Unverified price inputs")
        state = briefing(data, symbol, past)

        def decide(model):
            return agents.create_portfolio_manager(model)(state)["final_trade_decision"]
        text, req = recorder.call(worker, symbol, MANAGER, run, decide)
        record, = run.audit
        require(record["role"] == "Portfolio Manager", "Unexpected audit")
        rating = parse_rating(text) if not record["reasons"] else "Wait"
        question = req["messages"][0]["content"]
        if past:
            extra = "- Lessons from prior decisions and outcomes:\n" + past + "\n"
            require(question.count(extra) == 1, "Missing historical lesson")
            question = question.replace(extra, "")
        return dict(rating=rating, audit=record, worker=worker,
                    base_prompt_sha256=digest(question.encode()))


def experiment(data, folder, *, saved=None, seed=2263):
    gaps = validate(data)
    if saved is not None:
        require(data == read(saved / "inputs.json"), "Replayed evidence differs")
    folder.mkdir(mode=0o700, parents=True, exist_ok=False)
    publish(folder / "inputs.json", data)
    recorder = Recorder(folder, saved)
    # Independently route each pair to different workers. Never show the other response.
    allocation = [0, 1, seed % 2]
    random.Random(seed).shuffle(allocation)
    workers = dict(zip(SYMBOLS, allocation))
    with ThreadPoolExecutor(max_workers=3) as pool:
        def control(s):
            return manager(data, s, "", WORKERS[workers[s]], recorder)
        controls = dict(zip(SYMBOLS, pool.map(control, SYMBOLS)))
        lessons = dict(zip(SYMBOLS, pool.map(
            lambda s: remember(folder, data, s, recorder), SYMBOLS)))

        def treatment(s):
            return manager(data, s, lessons[s][0], WORKERS[1-workers[s]], recorder)
        treatments = dict(zip(SYMBOLS, pool.map(treatment, SYMBOLS)))
    pairs = {}
    for s in SYMBOLS:
        a, b = controls[s], treatments[s]
        require(a["base_prompt_sha256"] == b["base_prompt_sha256"], "Unpaired prompts")
        pairs[s] = dict(control=a, memory=b, changed=a["rating"] != b["rating"],
                        **lessons[s][1])
    report = dict(day=data["as_of"], seed=seed, replay=saved is not None, price_gaps=gaps,
                  scope="Simulated prior decisions, scripted upstream debate, native final roles",
                  pairs=pairs, measurements=sorted(recorder.rows, key=lambda x: x["request"]))
    if saved is not None:
        prior = read(saved / "report.json")
        require(prior["seed"] == seed and prior["pairs"] == pairs, "Replayed pair differs")
        require(len(prior["measurements"]) == len(report["measurements"]) == 9,
                "Missing handoff")
        for old, new in zip(prior["measurements"], report["measurements"]):
            require(all(old[k] == v for k, v in new.items()), "Replayed handoff differs")
        for symbol in SYMBOLS:
            require((saved / (symbol+".md")).read_bytes() == (folder / (symbol+".md")).read_bytes(),
                    "Replayed memory differs")
    publish(folder / "report.json", report)
    return report


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("inputs", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("--replay", type=Path, help="Original private queue tree")
    args = p.parse_args()
    result = experiment(read(args.inputs), args.output, saved=args.replay)
    for ticker, both in result["pairs"].items():
        print(ticker, both["control"]["rating"], both["memory"]["rating"])
    return 2 if any(both[a]["rating"] == "Wait" for both in result["pairs"].values()
                    for a in ("control", "memory")) else 0


if __name__ == "__main__":
    raise SystemExit(main())
