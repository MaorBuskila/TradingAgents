import json
from datetime import datetime, timedelta, timezone
from .research_run import NY, current_run
from .alpha_vantage_common import _make_api_request, format_datetime_for_api

def get_news(ticker, start_date, end_date) -> dict[str, str] | str:
    """Returns live and historical market news & sentiment data from premier news outlets worldwide.

    Covers stocks, cryptocurrencies, forex, and topics like fiscal policy, mergers & acquisitions, IPOs.

    Args:
        ticker: Stock symbol for news articles.
        start_date: Start date for news search.
        end_date: End date for news search.

    Returns:
        Dictionary containing news sentiment data or JSON string.
    """

    params = {
        "tickers": ticker,
        "time_from": format_datetime_for_api(start_date),
        "time_to": format_datetime_for_api(end_date),
    }

    return _dated_feed(params, start_date, end_date)

def get_global_news(curr_date, look_back_days: int = 7, limit: int = 50) -> dict[str, str] | str:
    """Returns global market news & sentiment data without ticker-specific filtering.

    Covers broad market topics like financial markets, economy, and more.

    Args:
        curr_date: Current date in yyyy-mm-dd format.
        look_back_days: Number of days to look back (default 7).
        limit: Maximum number of articles (default 50).

    Returns:
        Dictionary containing global news sentiment data or JSON string.
    """

    # Calculate start date
    curr_dt = datetime.strptime(curr_date, "%Y-%m-%d")
    start_dt = curr_dt - timedelta(days=look_back_days)
    start_date = start_dt.strftime("%Y-%m-%d")

    params = {
        "topics": "financial_markets,economy_macro,economy_monetary",
        "time_from": format_datetime_for_api(start_date),
        "time_to": format_datetime_for_api(curr_date),
        "limit": str(limit),
    }

    return _dated_feed(params, start_date, curr_date)


def get_insider_transactions(symbol: str) -> dict[str, str] | str:
    """Returns latest and historical insider transactions by key stakeholders.

    Covers transactions by founders, executives, board members, etc.

    Args:
        symbol: Ticker symbol. Example: "IBM".

    Returns:
        Dictionary containing insider transaction data or JSON string.
    """

    params = {
        "symbol": symbol,
    }

    return _make_api_request("INSIDER_TRANSACTIONS", params)
def _dated_feed(params, start, end):
    raw = _make_api_request("NEWS_SENTIMENT", params)
    if current_run.get() is None:
        return raw
    try:
        data = json.loads(raw) if isinstance(raw, str) else raw
        feed = data["feed"]
    except (ValueError, KeyError, TypeError):
        return "Unavailable: cannot verify news dates"
    if not isinstance(feed, list):
        return "Unavailable: invalid feed"
    dated = []
    for article in feed:
        try:
            stamp = datetime.strptime(article["time_published"], "%Y%m%dT%H%M%S")
        except (ValueError, KeyError, TypeError):
            continue
        day = stamp.replace(tzinfo=timezone.utc).astimezone(NY).date().isoformat()
        if start <= day <= end:
            dated.append(article)
    if not dated:
        return "Unavailable: no dated news in range"
    return json.dumps({"items": str(len(dated)), "feed": dated})
