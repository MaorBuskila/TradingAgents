"""Small synthetic receipts for the v23.11 offline research reader."""
from datetime import timedelta

import pytest

from scripts import v23_coverage as c


DAY = c.SESSIONS[-1]
END = c.news._time(c.annual.CUTOFF)


def stamp(hours=0):
    return c.news._iso(END - timedelta(hours=hours))


def headline(owner="MSFT", article="Microsoft expands in new geography", url="https://source.test/one",
             source="google_news", publisher="Reuters", hours=1, **extra):
    return owner, dict(source=source, publisher=publisher, family=c.news.family(publisher),
                       title=article, url=url, id=c.news._hash(url)[:20],
                       published_at=stamp(hours), **extra), END


@pytest.mark.parametrize("title,symbol", [
    ("US visa applications rise", "V"), ("Photo of my CAT", "CAT"),
    ("Goldman Sachs raises target on Nvidia stock", "GS"), ("How to grade a NASDAQ:V stock", "V"),
    ("ABC company pays $500 in closing costs", "COST"), ("Should I buy applewood?", "AAPL"),
    ("Chevron CEO to speak at Goldman Sachs conference", "GS"),
])
def test_no_ambiguous_secondary_issuer(title, symbol):
    assert not c.relevant(title, symbol)


def test_secondary_issuer_has_reference_and_dedup_preserves_one_vote():
    extra = headline("AAPL", "Apple and Microsoft join forces", "https://other.test/1",
                     "yahoo", "CNBC")
    other = headline("META", extra[1]["title"], "https://other.test/2", publisher="Bloomberg")
    alias = headline("IBM", "Microsoft launches AI training", "https://www.source.test/one/amp?utm_medium=x",
                     "yahoo", "Trefis")
    out = c.headlines([headline(), extra, other, alias], END, "MSFT")
    assert out["distinct"] == 2 and out["added"] == 1 and out["fresh_families"] == 2
    assert out["supplements"][0]["archive_symbol"] == "AAPL"
    assert out["corroborated"]


def test_original_issuer_and_link_dont_count_twice():
    primary = headline()
    copy = headline("GOOGL", primary[1]["title"], "https://peer.test/a", "yahoo", "Yahoo")
    out = c.headlines([primary, copy], END, "MSFT")
    assert out["added"] == 0 and not out["corroborated"]


def test_publication_filter_applies_to_all_feeds_and_edits():
    after_capture = headline(hours=2)
    rows = [headline(hours=-1), headline(hours=169), headline(modified_at=stamp(-1)),
            (*after_capture[:2], END-timedelta(hours=3)), headline(article="Example earnings")]
    out = c.headlines(rows, END, "MSFT")
    assert out["distinct"] == 0 and out["rejected"] == {"time": 4, "relevance": 1}


def post(name, user, number, label="bullish", hours=1):
    tv = name == "tradingview"
    url = (f"https://www.tradingview.com/chart/MSFT/id{number}" if tv else
           f"https://stocktwits.com/user{user}/message/{number}")
    return dict(source=name, family=name, author_id=str(user), content_id=str(number),
                url=url, title=f"MSFT · {name} · sample", id=f"p{number}",
                stance=label, native_label={"bullish": "Long", "bearish": "Short"}[label],
                _retrieved=stamp(), published_at=stamp(hours))


def valid():
    return [post(name, i, j*100+i) for j, name in enumerate(c.DIRECTIONAL) for i in range(5)]


def test_balance_platforms_only_after_five_per_platform():
    rows = valid()
    rows[-1] = post("tradingview", 4, 104, "bearish")
    rows.append(post("stocktwits", 5, 27))
    result = c.sentiment(rows, END, "MSFT")
    assert result["score"] == 0.8 and result["unique_votes"] == 11
    missing = c.sentiment(rows[:9], END, "MSFT")
    assert missing["score"] is None and missing["additional_authors_needed"]["tradingview"] == 1


def test_author_dedup_and_conflicting_votes():
    rows = valid()
    rows.append(post("stocktwits", 0, 76, "bearish", 0.5))
    check = c.sentiment(rows, END, "MSFT")
    assert check["score"] == 0.8 and check["repeat_votes"] == 1 and check["unique_votes"] == 10
    rows.append(post("stocktwits", 0, 77, "bullish", 0.5))
    check = c.sentiment(rows, END, "MSFT")
    assert check["score"] is None and check["status"] == "conflict"


@pytest.mark.parametrize("patch", [
    {"published_at": stamp(24.01)}, {"published_at": stamp(-1)}, {"modified_at": stamp(-0.5)},
    {"content_id": "0"}, {"stance": None}, {"author_id": "1"},
])
def test_missing_scores_never_become_neutral(patch):
    rows = valid()
    rows[-1].update(patch)
    assert c.sentiment(rows, END, "MSFT")["score"] is None


def test_original_issuer_only_for_native_labels():
    with pytest.raises(ValueError, match="Unbound post"):
        c.sentiment(valid(), END, "IBM")


def test_coverage_tool_keeps_scoped_values_separate():
    report = dict(cik="1", form="10-K", accession="x", report_date="2025-12-31", published_at=stamp(1000))
    field = dict(value=10, accession="x", published_at=stamp(1000), period_end="2025-12-31",
                 sources=[report], section="get_balance_sheet")
    view = c.statement_view({}, {"bank_borrowings": field}, report, "scoped", END)
    assert not view["comparable"] and not view["three_sections"]
    statement = view["tools"]["get_balance_sheet"]
    assert not statement["facts"] and "debt" in statement["missing_core"]
    assert statement["supplemental"]["bank_borrowings"]["value"] == 10
    field["published_at"] = stamp(-2)
    with pytest.raises(ValueError, match="Mixed issuer"):
        c.statement_view({}, {"bank_borrowings": field}, report, "scoped", END)


def test_prevent_annual_backfill_and_wrong_day(monkeypatch, tmp_path):
    fake = dict(annual={"MSFT": {"origin": "successor_blocked", "comparable": False, "tools": {}}},
                sessions={d: dict(cutoff=d+"T21:00:00Z", rows={"MSFT": dict(
                    news={"supplements": []}, previous_news="partial", sentiment={"score": None})})
                          for d in c.SESSIONS})
    monkeypatch.setattr(c.annual, "manifest", lambda _: {})
    monkeypatch.setattr(c, "study", lambda _: fake)
    reader = c.CoverageReader(tmp_path)
    assert reader.tool("get_balance_sheet", "MSFT", c.SESSIONS[0])["origin"] == "out_of_window"
    assert reader.tool("get_income_statement", "MSFT", DAY)["statement"] is None
    assert not reader.tool("get_news", "MSFT", DAY)["trading_approved"]
    with pytest.raises(ValueError):
        reader.get("MSFT", "2026-12-24")
    with pytest.raises(ValueError):
        reader.get("UNKNOWN", DAY)
    with pytest.raises(ValueError):
        reader.tool("get_stock_data", "MSFT", DAY)


def test_manifest_refuses_unreviewed_input(tmp_path):
    (tmp_path / "SHA256SUMS").write_text("unverified")
    with pytest.raises(ValueError):
        c.CoverageReader(tmp_path)


def test_linked_distribution_copies_are_one_story():
    shared = [{"url": "https://news.test/distribution/3?utm_source=first"}]
    first = headline(copies=shared)
    second = headline("AAPL", "An alternative Microsoft story heading", "https://other.test/99",
                      "yahoo", "CNBC", copies=shared)
    result = c.headlines([first, second], END, "MSFT")
    assert result["added"] == 0 and result["distinct"] == 1 and not result["corroborated"]
