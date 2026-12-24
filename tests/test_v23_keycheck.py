"""Local terminal and network are simulated. All test credentials are fictitious."""
from datetime import datetime, timezone
import json
import os
from unittest.mock import Mock
import warnings

import pytest

from scripts import v23_keycheck as check

DAY = "2026-12-23"
ARGS = ["--verify", "--day", DAY]
CANARY = "dummy-credential-not-for-output"


@pytest.fixture(autouse=True)
def private_process(monkeypatch):
    for names in check.KEYS.values():
        for name in names:
            monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(check, "_now", lambda: datetime(2026, 12, 24, 15, tzinfo=timezone.utc))
    monkeypatch.setattr(check, "fetch_day", Mock(side_effect=AssertionError("no network")))
    monkeypatch.setattr(check.getpass, "getpass", Mock(return_value=CANARY))
    monkeypatch.setattr(check, "_interactive", lambda: True)


def read(capsys):
    output = capsys.readouterr()
    assert CANARY not in output.out + output.err
    assert "private-price" not in output.out + output.err
    return json.loads(output.out)


def response(source, symbols, day, now):
    assert symbols == ["NVDA"] and day == DAY
    assert all(os.environ[key] == CANARY for key in check.KEYS[source])
    return {"status": "ok", "requests": 1, "provider": source, "day": day,
            "bars": [{"symbol": "NVDA", "date": day, "source": source, "basis": "raw",
                      "currency": "USD", "session": "regular", "close": "private-price"}]}


def test_offline_checks_no_prompt_no_network(capsys, monkeypatch):
    assert check.main([]) == 2
    result = read(capsys)
    assert result["mode"] == "offline" and result["live_slots"] == 0
    assert result["providers"]["massive"]["missing"] == ["MASSIVE_API_KEY"]
    monkeypatch.setenv("MASSIVE_API_KEY", CANARY)
    assert check.main(["--provider", "massive"]) == 0
    provider = read(capsys)["providers"]["massive"]
    assert provider["status"] == "configured" and provider["requests"] == 0
    check.getpass.getpass.assert_not_called()
    check.fetch_day.assert_not_called()


def test_one_off_prompt_restores_environment_and_hides_data(capsys, monkeypatch):
    monkeypatch.setenv("APCA_API_KEY_ID", "old")
    check.fetch_day.side_effect = response
    assert check.main(["--prompt", *ARGS]) == 0
    result = read(capsys)
    assert all(r["status"] == "verified" for r in result["providers"].values())
    assert result["trading_approved"] is False and result["live_slots"] == 0
    assert check.fetch_day.call_count == 2
    assert check.getpass.getpass.call_count == 3
    assert os.getenv("APCA_API_KEY_ID") == "old"
    assert not os.getenv("APCA_API_SECRET_KEY") and not os.getenv("MASSIVE_API_KEY")


def test_one_provider_from_existing_environment(capsys, monkeypatch):
    monkeypatch.setenv("MASSIVE_API_KEY", CANARY)
    check.fetch_day.side_effect = response
    assert check.main(["--provider", "massive", *ARGS]) == 0
    assert list(read(capsys)["providers"]) == ["massive"]
    check.getpass.getpass.assert_not_called()
    check.fetch_day.assert_called_once()


def test_no_terminal_no_prompt_or_network(capsys, monkeypatch):
    monkeypatch.setattr(check, "_interactive", lambda: False)
    assert check.main(["--prompt", *ARGS]) == 2
    assert read(capsys)["providers"]["alpaca"]["reason"] == "hidden_input_unavailable_or_cancelled"
    check.getpass.getpass.assert_not_called()
    check.fetch_day.assert_not_called()


def test_echo_fallback_is_never_allowed(capsys):
    def fallback(*args):
        warnings.warn(CANARY, check.getpass.GetPassWarning)
        pytest.fail("getpass fallback was not interrupted")
    check.getpass.getpass.side_effect = fallback
    assert check.main(["--prompt", *ARGS]) == 2
    read(capsys)
    check.fetch_day.assert_not_called()


@pytest.mark.parametrize("day", ["2026-12-24", "2026-12-26", "2026-11-26", "2025-07-02", "x"])
def test_day_preflight_before_credentials(day):
    with pytest.raises(SystemExit):
        check.main(["--verify", "--prompt", "--day", day])
    check.fetch_day.assert_not_called()
    check.getpass.getpass.assert_not_called()


@pytest.mark.parametrize("args", [["--prompt"], ["--verify"], ["--day", DAY],
                                    ["--provider", CANARY], ["--key", CANARY]])
def test_argument_validation_redacts_unknown_values(args, capsys):
    with pytest.raises(SystemExit):
        check.main(args)
    assert CANARY not in capsys.readouterr().err
    check.fetch_day.assert_not_called()


@pytest.mark.parametrize("bad", [ConnectionError(CANARY), KeyboardInterrupt()])
def test_private_failure_restores_environment(capsys, bad):
    check.fetch_day.side_effect = bad
    assert check.main(["--prompt", *ARGS]) == 2
    assert read(capsys)["providers"]["alpaca"]["reason"] == "verification_incomplete"
    assert not os.getenv("APCA_API_SECRET_KEY") and not os.getenv("APCA_API_KEY_ID")


def test_unexpected_response_and_unknown_text_stay_private(capsys):
    def changed(*args):
        reply = response(*args)
        reply.update(reason=CANARY)
        reply["bars"][0]["symbol"] = "WRONG"
        return reply
    check.fetch_day.side_effect = changed
    assert check.main(["--prompt", "--provider", "alpaca", *ARGS]) == 2
    assert read(capsys)["providers"]["alpaca"]["reason"] == "unverified"
