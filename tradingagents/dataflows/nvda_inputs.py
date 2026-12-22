"""Read-only NVDA verification inputs. Keep all providers and caches run-local."""
from datetime import date, datetime, timedelta
import json
import math
from pathlib import Path
import re
from urllib.parse import urlsplit

import pandas as pd

from .price_quality import LAYOUTS, price_csv, reconcile, validate_bar
from .research_run import NY

TAGS = {
    "revenue": "Revenues", "eps": "EarningsPerShareDiluted",
    "grossProfit": "GrossProfit", "operatingIncome": "OperatingIncomeLoss",
    "netIncome": "NetIncomeLoss", "cash": "CashAndCashEquivalentsAtCarryingValue",
    "dilutedShares": "WeightedAverageNumberOfDilutedSharesOutstanding",
    "operatingCashFlow": "NetCashProvidedByUsedInOperatingActivities",
    "capex": "PaymentsToAcquirePropertyPlantAndEquipment",
    "sbc": "ShareBasedCompensation",
}
GROUPS = {
    "get_balance_sheet": ["debt", "cash"],
    "get_cashflow": ["operatingCashFlow", "capex", "fcf"],
    "get_income_statement": ["eps", "revenue", "grossProfit", "operatingIncome", "netIncome"],
    "get_fundamentals": [*TAGS, "debt", "fcf"],
}


def timestamp(value):
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        raise ValueError("Missing time zone")
    return dt


def _fact(key, field, q, cutoff):
    sources = field["sources"]
    unit = {"eps": "USD/shares", "dilutedShares": "shares"}.get(key, "USD")
    for src in sources:
        url = urlsplit(src["url"])
        if (url.scheme != "https" or url.hostname not in ("www.sec.gov", "sec.gov")
                or not url.path.startswith("/Archives/edgar/data/1045810/" + src["accession"].replace("-", "") + "/")
                or src["cik"] != 1045810 or src["form"] != "10-Q"
                or src["scope"] != "consolidated" or src["tag"] != TAGS[key]
                or src["unit"] != unit or src["fy"] != q["fy"]
                or type(src["value"]) not in (int, float) or not math.isfinite(src["value"])
                or date.fromisoformat(src["publishedAt"]) > cutoff.astimezone(NY).date()
                or timestamp(src["acceptedAt"]) > cutoff or timestamp(src["observedAt"]) > cutoff
                or timestamp(src["firstSeenAt"]) > cutoff):
            return
    first = sources[0]
    if (first["end"] != q["periodEnd"] or first["accession"] != q["accession"]
            or first["fp"] != q["fp"] or date.fromisoformat(first["end"]) > date.fromisoformat(first["publishedAt"])):
        return
    if field["status"] == "verified" and field["method"] == "direct" and len(sources) == 1:
        if first["start"] != (None if key == "cash" else q["periodStart"]):
            return
        value = first["value"]
    elif (key in ("operatingCashFlow", "sbc", "capex") and len(sources) == 2
          and field["status"] == "calculated" and field["method"] == "difference"):
        prior = sources[1]
        if (not first["start"] or first["start"] != prior["start"]
                or first["accession"] == prior["accession"]
                or not date.fromisoformat(prior["start"]) < date.fromisoformat(prior["end"])
                or date.fromisoformat(prior["end"]) + timedelta(days=1) != date.fromisoformat(q["periodStart"])
                or {"Q2": "Q1", "Q3": "Q2"}.get(first["fp"]) != prior["fp"]):
            return
        value = first["value"] - prior["value"]
    else:
        return
    if value == field["value"]:
        return dict(value=value, unit=unit, method=field["method"], sources=sources)


def filing_facts(quarter, cutoff):
    facts = {}
    for key, field in quarter.get("fields", {}).items():
        if key not in TAGS:
            continue
        try:
            fact = _fact(key, field, quarter, cutoff)
        except (KeyError, TypeError, ValueError, IndexError, AttributeError, OverflowError):
            continue
        if fact:
            facts[key] = fact
    if "operatingCashFlow" in facts and "capex" in facts and facts["capex"]["value"] >= 0:
        facts["fcf"] = dict(value=facts["operatingCashFlow"]["value"] - facts["capex"]["value"],
                            unit="USD", method="operatingCashFlow - capex",
                            sources=facts["operatingCashFlow"]["sources"] + facts["capex"]["sources"])
    return facts


def headlines(items, day):
    # A date in a search result URL is weaker evidence than a publication timestamp.
    out = {}
    for text in items:
        match = re.fullmatch(r"(.+?) \((https://[^\s]+)\)", text)
        if match:
            title, url = match.groups()
            path = urlsplit(url).path
            if day in path or day.replace("-", "/") in path:
                out[url] = dict(title=title, url=url, dateBasis="URL only; time unverified")
    return list(out.values())


class NvdaInputs:
    def __init__(self, data, history, day, folder):
        self.day = day
        packet = data["packet"]
        self.cutoff = timestamp(packet["asOf"])
        ny = self.cutoff.astimezone(NY)
        if (packet["symbol"] != "NVDA" or packet["expected"] != day
                or ny.date().isoformat() != day or ny.hour < 16 or ny > datetime.now(NY)):
            raise ValueError("Wrong symbol, session or pre-close packet")
        self.folder = Path(folder).resolve()
        pages = data["pages"]
        if not isinstance(pages, dict) or set(pages) - set(LAYOUTS):
            raise ValueError("Expected named price sources")
        if not data["sessions"] or data["sessions"][-1] != day:
            raise ValueError("Missing final session")
        bars = list(history)
        self.checks = {}
        for session in data["sessions"]:
            check = reconcile("NVDA", session, pages)
            if not check["selected"]:
                raise ValueError(f"No valid bar for {session}")
            self.checks[session] = check
            bars.append(check["quotes"][check["selected"]])
        for bar in bars:
            validate_bar(bar)
        self.frame = pd.DataFrame(bars).rename(columns=str.title)
        dates = self.frame.Date
        if not dates.is_monotonic_increasing or not dates.is_unique or dates.iloc[-1] != day:
            raise ValueError("Unordered, duplicate, missing cutoff or future bars")
        self.check = self.checks[day]
        # Earlier appended rows also feed the optimizer. Never clear a run
        # with an unresolved input just because the final session agrees.
        unresolved = [d for d, c in self.checks.items() if c["verified"] is not True]
        if unresolved:
            verdict = False if any(self.checks[d]["verified"] is False for d in unresolved) else None
            self.check = dict(self.check, verified=verdict, unresolved=unresolved)
        self.quarter = packet.get("quarter") or {}
        self.facts = filing_facts(self.quarter, self.cutoff)
        self.press = []
        for item in packet.get("evidence", []):
            if not isinstance(item, dict) or not str(item.get("id", "")).startswith("press-"):
                continue
            try:
                published = timestamp(item["publishedAt"])
                if (published <= self.cutoff and timestamp(item["observedAt"]) <= self.cutoff
                        and urlsplit(item["url"]).scheme == "https"):
                    self.press.append((published.astimezone(NY).date().isoformat(), item))
            except (ValueError, KeyError, TypeError, AttributeError):
                continue
        self.company, self.macro = [headlines(items, day) for items in data["news"]]
        self.folder.mkdir(parents=True, exist_ok=True)
        dt = pd.Timestamp.today()
        for years in (5, 15):
            name = f'NVDA-YFin-data-{dt-pd.DateOffset(years=years):%Y-%m-%d}-{dt:%Y-%m-%d}.csv'
            self.frame.to_csv(self.folder / name, mode="x", index=False)
        self.trace = dict(asOf=packet["asOf"], sessions=self.checks, priceCheck=self.check,
                          rows=len(bars), collector=data.get("collection", {}),
                          facts=sorted(self.facts), period=self.quarter.get("period"),
                          currentHeadlines=[len(self.company), len(self.macro)])
        (self.folder / "sources.json").write_text(json.dumps(self.trace, indent=2))

    def tool(self, method, *args):
        if method == "get_global_news":
            day, lookback, limit = args
            if day == self.day and self.macro and lookback > 0 and limit > 0:
                return "Closing headlines only " + json.dumps(self.macro[:limit])
            return "Unavailable: no dated macro coverage"
        if not args or args[0] != "NVDA":
            return "Unavailable: NVDA only"
        if method == "get_stock_data":
            return price_csv(self.frame, args[1], args[2], self.checks.get(args[2]))
        if method == "get_indicators":
            from .y_finance import get_stock_stats_indicators_window
            return get_stock_stats_indicators_window(*args)
        if method == "get_news":
            start, end = args[1:]
            articles = [v for d, v in self.press if start <= d <= end]
            if start <= self.day <= end:
                articles.extend(self.company)
            unique = {item["url"]: item for item in articles}
            if unique:
                return "Headlines only; no social posts. " + json.dumps(list(unique.values()))
            return "No news available"
        if method in GROUPS:
            if len(args) > 2 and args[1] != "quarterly":
                return "Unavailable: quarterly only"
            keys = GROUPS[method]
            visible = {k: self.facts[k] for k in keys if k in self.facts}
            if visible:
                return json.dumps(dict(period=self.quarter["period"], end=self.quarter["periodEnd"],
                                       facts=visible, missing=[k for k in keys if k not in visible]))
        return "Unavailable: no verified inputs"
