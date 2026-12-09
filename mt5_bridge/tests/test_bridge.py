"""Synthetic MT5 contract/cache regressions; never read local credentials or history."""
import importlib.util
import json
import os
import sys
import types
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

BRIDGE = Path(__file__).resolve().parents[1] / "main.py"
ALIASES = ("1m", "5m", "15m", "30m", "1h", "4h", "1D", "1W")
LEGACY = ("M1", "M5", "M15", "M30", "H1", "H4", "D1", "W1")
AUTH = {"Authorization": "Bearer synthetic-test-token"}


class BridgeTests(unittest.TestCase):
    def setUp(self):
        self.mt5 = types.ModuleType("MetaTrader5")
        for index, tf in enumerate(LEGACY):
            setattr(self.mt5, "TIMEFRAME_" + tf, index + 1)
        self.info = types.SimpleNamespace(name="XAUUSD", visible=True, digits=2)
        self.wall = 1_800_000_000.0
        self.clock = 100.0
        self.price = types.SimpleNamespace(bid=2000.12, ask=2000.37, time_msc=int((self.wall - 2) * 1000))
        self.mt5.terminal_info = MagicMock(return_value=types.SimpleNamespace(connected=True))
        self.mt5.initialize = MagicMock(return_value=True)
        self.mt5.symbol_info = MagicMock(side_effect=lambda name: self.info if name == self.info.name else None)
        self.mt5.symbols_get = MagicMock(return_value=[self.info])
        self.mt5.symbol_select = MagicMock(return_value=True)
        self.mt5.symbol_info_tick = MagicMock(return_value=self.price)
        self.mt5.copy_rates_from_pos = MagicMock(side_effect=self.rates)
        self.mt5.account_info = MagicMock(return_value=types.SimpleNamespace(server="synthetic-broker"))
        self.mt5.last_error = MagicMock(return_value=(-1, "synthetic missing data"))
        self.mt5.shutdown = MagicMock()
        spec = importlib.util.spec_from_file_location("bridge_under_test", BRIDGE)
        self.module = importlib.util.module_from_spec(spec)
        # Do not read .env or .server_offset, even on a configured operator machine.
        with patch.dict(sys.modules, {"MetaTrader5": self.mt5}), patch.dict(os.environ, {
            "BRIDGE_TOKEN": "synthetic-test-token", "MT5_SYMBOL": "XAUUSD",
            "BROKER_UTC_OFFSET_HOURS": "0",
        }), patch.object(Path, "is_file", return_value=False):
            spec.loader.exec_module(self.module)
        self.module.time = types.SimpleNamespace(monotonic=lambda: self.clock, time=lambda: self.wall)
        self.client = TestClient(self.module.app)

    def rates(self, symbol, timeframe, start, count):
        return [{"time": 1_700_000_000 + n * 60, "open": 2000.0, "high": 2001.0,
                 "low": 1999.0, "close": 2000.5} for n in range(count)]

    def get(self, path):
        return self.client.get(path, headers=AUTH)

    def advance(self, seconds):
        self.clock += seconds
        self.wall += seconds

    def test_health_quote_age_and_legacy_route_share_cache(self):
        health = self.client.get("/health").json()
        self.assertTrue(health["mt5Connected"])
        self.assertEqual((health["symbol"], health["bid"], health["ask"], health["spread"]),
                         ("XAUUSD", 2000.12, 2000.37, 0.25))
        self.assertEqual(health["lastTickAgeMs"], 2000)
        self.advance(0.05)
        legacy = self.client.get("/api/health").json()
        self.assertEqual(legacy["lastTickAgeMs"], 2050)
        self.assertNotEqual(legacy["serverTimestamp"], health["serverTimestamp"])
        self.assertTrue(legacy["ok"])
        self.mt5.symbol_info_tick.assert_called_once()
        self.assertNotIn("broker", health)

    def test_exact_symbol_then_suffix_detection_and_market_watch(self):
        for name in ("XAUUSD", "XAUUSDm", "XAUUSD.a"):
            with self.subTest(name=name):
                self.info = types.SimpleNamespace(name=name, visible=False, digits=2)
                self.mt5.symbols_get.return_value = [self.info]
                self.module._quote_cache = None
                self.module._detected_symbol = None
                self.assertEqual(self.client.get("/health").json()["symbol"], name)
                self.mt5.symbol_select.assert_called_with(name, True)
                self.mt5.symbol_info_tick.assert_called_with(name)
                self.assertEqual(self.get("/candles?tf=1m&count=2").json()["symbol"], name)

    def test_exact_preference_and_explicit_symbol(self):
        suffix = types.SimpleNamespace(name="XAUUSDm", visible=True, digits=2)
        self.mt5.symbols_get.return_value = [suffix, self.info]
        self.assertEqual(self.client.get("/health").json()["symbol"], "XAUUSD")
        self.module._quote_cache = None
        self.module._detected_symbol = None
        self.module.SYMBOL = "GOLD"
        self.info = types.SimpleNamespace(name="GOLD", visible=True, digits=3)
        self.assertEqual(self.client.get("/health").json()["symbol"], "GOLD")

    def test_all_eight_timeframes_and_aliases_share_candle_windows(self):
        for name, canonical in zip(ALIASES, LEGACY):
            for route in ("candles", "api/candles"):
                for tf in (name, canonical):
                    response = self.get(f"/{route}?tf={tf}&count=3")
                    self.assertEqual(response.status_code, 200, response.text)
                    body = response.json()
                    self.assertEqual(body["tf"], tf)
                    self.assertEqual(len(body["candles"]), 3)
                    times = [bar["time"] for bar in body["candles"]]
                    self.assertEqual(times, sorted(times))
            for route in ("tick", "api/tick"):
                for tf in (name, canonical):
                    self.assertEqual(self.get(f"/{route}?tf={tf}").status_code, 200)
        self.assertEqual(self.mt5.copy_rates_from_pos.call_count, 8)
        self.assertEqual({call.args[1] for call in self.mt5.copy_rates_from_pos.call_args_list}, set(range(1, 9)))
        self.mt5.symbol_info_tick.assert_called_once()

    def test_auth_and_validation_for_both_routes(self):
        for route in ("tick", "api/tick", "candles", "api/candles"):
            self.assertEqual(self.client.get(f"/{route}?tf=1m").status_code, 401)
            self.assertEqual(self.client.get(f"/{route}?tf=1m", headers={"Authorization": "Bearer wrong"}).status_code, 401)
            self.assertEqual(self.get(f"/{route}?tf=2m").status_code, 422)
        for count in (0, -1, 5001):
            self.assertEqual(self.get(f"/candles?tf=1m&count={count}").status_code, 422)
        self.mt5.symbol_info_tick.assert_not_called()

    def test_100ms_polling_refreshes_quotes_without_reloading_history(self):
        for _ in range(10):
            self.assertEqual(self.get("/tick?tf=1m").status_code, 200)
            self.assertEqual(self.get("/candles?tf=1m&count=2").status_code, 200)
            self.advance(0.1)
        self.assertEqual(self.mt5.symbol_info_tick.call_count, 10)
        self.mt5.copy_rates_from_pos.assert_called_once()
        self.advance(0.01)
        self.get("/candles?tf=1m&count=2")
        self.assertEqual(self.mt5.copy_rates_from_pos.call_count, 2)

    def test_count_variations_are_bounded_and_return_tail(self):
        full = self.get("/candles?tf=1m&count=10").json()["candles"]
        tail = self.get("/candles?tf=M1&count=3").json()["candles"]
        self.assertEqual(tail, full[-3:])
        self.mt5.copy_rates_from_pos.assert_called_once()
        self.get("/candles?tf=1m&count=20")
        self.assertEqual(self.mt5.copy_rates_from_pos.call_count, 2)
        self.advance(1.1)
        self.get("/candles?tf=1m&count=1")
        self.assertEqual(self.mt5.copy_rates_from_pos.call_args.args[-1], 20)
        self.assertEqual(len(self.module._candle_cache), 1)

    def test_short_history_does_not_refetch_on_each_poll(self):
        self.mt5.copy_rates_from_pos.side_effect = lambda *args: self.rates(*args)[:2]
        for _ in range(10):
            self.assertEqual(len(self.get("/candles?tf=1m&count=500").json()["candles"]), 2)
        self.mt5.copy_rates_from_pos.assert_called_once()

    def test_concurrent_misses_fetch_once(self):
        with ThreadPoolExecutor(max_workers=16) as pool:
            results = list(pool.map(lambda _: self.module.candles(tf="1m", count=50), range(64)))
        self.assertTrue(all(len(result["candles"]) == 50 for result in results))
        self.mt5.symbol_info_tick.assert_called_once()
        self.mt5.copy_rates_from_pos.assert_called_once()

    def test_disconnected_health_and_retry_backoff_then_recovery(self):
        self.mt5.terminal_info.return_value = None
        self.mt5.initialize.return_value = False
        for _ in range(10):
            response = self.client.get("/health")
            self.assertEqual(response.status_code, 200)
            body = response.json()
            self.assertFalse(body["mt5Connected"])
            self.assertIsNone(body["bid"])
            self.assertIsNone(body["lastTickAgeMs"])
            self.assertEqual(self.get("/tick").status_code, 503)
        self.mt5.initialize.assert_called_once()
        self.mt5.initialize.assert_called_with(timeout=2000)
        self.mt5.terminal_info.return_value = types.SimpleNamespace(connected=True)
        self.advance(1.01)
        self.assertTrue(self.client.get("/health").json()["mt5Connected"])
        self.assertEqual(self.get("/tick").status_code, 200)

    def test_broker_disconnection_invalidates_cached_bars(self):
        self.get("/candles?tf=1m&count=2")
        self.mt5.terminal_info.return_value = types.SimpleNamespace(connected=False)
        self.advance(0.11)
        self.assertFalse(self.client.get("/health").json()["mt5Connected"])
        self.assertEqual(self.get("/candles?tf=1m&count=2").status_code, 503)
        self.assertEqual(self.module._candle_cache, {})

    def test_missing_symbol_bad_quote_and_ipc_exception_are_clean(self):
        for issue in ("symbol", "quote", "ipc"):
            with self.subTest(issue=issue):
                self.module._quote_cache = None
                self.mt5.symbol_info.side_effect = lambda name: self.info if name == self.info.name else None
                self.mt5.symbols_get.return_value = [self.info]
                self.mt5.symbol_info_tick.side_effect = None
                self.mt5.symbol_info_tick.return_value = self.price
                if issue == "symbol":
                    self.mt5.symbol_info.side_effect = lambda name: None
                    self.mt5.symbols_get.return_value = []
                elif issue == "quote":
                    self.mt5.symbol_info_tick.return_value = types.SimpleNamespace(bid=2, ask=1)
                else:
                    self.mt5.symbol_info_tick.side_effect = RuntimeError("synthetic IPC failure")
                self.assertEqual(self.client.get("/health").status_code, 200)
                self.assertIn(self.get("/tick").status_code, (404, 503))

    def test_unknown_offset_is_explicit_without_guessing_tick_age(self):
        self.module._server_offset = None
        self.module._offset_override = None
        body = self.client.get("/health").json()
        self.assertTrue(body["mt5Connected"])
        self.assertIsNone(body["lastTickAgeMs"])
        response = self.get("/candles?tf=1h&count=2")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"]["code"], "OFFSET_UNKNOWN")
        self.assertIsNone(self.get("/tick").json()["time"])
        self.mt5.copy_rates_from_pos.assert_not_called()

    def test_candle_error_is_cached_and_recovers(self):
        self.mt5.copy_rates_from_pos.side_effect = None
        self.mt5.copy_rates_from_pos.return_value = None
        for tf in ("1m", "M1", "1m"):
            response = self.get(f"/candles?tf={tf}&count=2")
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.json()["detail"]["code"], "NO_DATA")
        self.mt5.copy_rates_from_pos.assert_called_once()
        self.mt5.copy_rates_from_pos.side_effect = self.rates
        self.advance(1.01)
        self.assertEqual(self.get("/candles?tf=1m&count=2").status_code, 200)

    def test_history_ipc_error_and_nonfinite_quote_return_clean_errors(self):
        self.mt5.copy_rates_from_pos.side_effect = RuntimeError("synthetic IPC error")
        for _ in range(3):
            self.assertEqual(self.get("/candles?tf=1m&count=2").status_code, 503)
        self.mt5.copy_rates_from_pos.assert_called_once()
        self.advance(0.11)
        self.mt5.symbol_info_tick.return_value = types.SimpleNamespace(bid=float("nan"), ask=2000, time_msc=0)
        self.assertIsNone(self.client.get("/health").json()["bid"])
        self.assertEqual(self.get("/tick").status_code, 503)

    def test_history_and_status_remain_available_without_a_quote(self):
        self.mt5.symbol_info_tick.return_value = None
        body = self.client.get("/health").json()
        self.assertTrue(body["mt5Connected"])
        self.assertIsNone(body["bid"])
        self.assertEqual(self.get("/tick").status_code, 503)
        self.assertEqual(self.get("/candles?tf=1D&count=2").status_code, 200)
        self.assertTrue(self.get("/api/status").json()["connected"])

    def test_offset_change_invalidates_bar_times(self):
        before = self.get("/candles?tf=1m&count=2").json()["candles"]
        self.module._server_offset = 3600
        self.advance(0.11)
        after = self.get("/candles?tf=1m&count=2").json()["candles"]
        self.assertEqual(before[0]["time"] - after[0]["time"], 3600)
        self.assertEqual(self.mt5.copy_rates_from_pos.call_count, 2)

    def test_lifespan_shuts_down_terminal(self):
        with self.client:
            self.assertEqual(self.client.get("/health").status_code, 200)
        self.mt5.shutdown.assert_called_once()

    # --- /api/stream: the price-action monitor's feed (tick + the last two bars of each timeframe) ---

    @staticmethod
    def events(messages):
        out = []
        for m in messages:
            head, data = m.strip().split(chr(10), 1)
            out.append((head[len("event: "):], json.loads(data[len("data: "):])))
        return out

    def test_stream_sends_tick_and_all_eight_timeframes_then_only_changes(self):
        state = {}
        first = self.events(self.module.stream_cycle(state))
        self.assertEqual([e for e, _ in first].count("tick"), 1)
        self.assertEqual(sorted(d["tf"] for e, d in first if e == "bars"), sorted(LEGACY))
        self.assertEqual(first[0][1]["bid"], 2000.12)
        self.assertEqual(len([b for e, d in first if e == "bars" for b in d["candles"]]), 16)  # 2 bars x 8
        self.advance(0.2)
        self.assertEqual(self.module.stream_cycle(state), [], "nothing changed: nothing sent")
        self.price.bid, self.price.ask = 2000.2, 2000.45
        self.price.time_msc += 100
        self.advance(0.2)
        again = self.events(self.module.stream_cycle(state))
        self.assertEqual([e for e, _ in again], ["tick"])
        self.assertEqual(again[0][1]["ask"], 2000.45)

    def test_stream_resends_only_the_timeframe_whose_bar_changed(self):
        state = {}
        self.module.stream_cycle(state)
        original = self.rates
        self.mt5.copy_rates_from_pos.side_effect = lambda sym, tf, start, count: [
            {**r, "close": 2003.0} if tf == self.module.TIMEFRAMES["M5"] else r for r in original(sym, tf, start, count)
        ]
        self.advance(0.2)
        changed = self.events(self.module.stream_cycle(state))
        self.assertEqual([(e, d["tf"]) for e, d in changed if e == "bars"], [("bars", "M5")])
        self.assertEqual(changed[-1][1]["candles"][-1]["close"], 2003.0)

    def test_stream_heartbeat_repeats_an_unchanged_tick(self):
        state = {}
        self.module.stream_cycle(state)
        self.advance(1.2)
        beat = self.events(self.module.stream_cycle(state))
        self.assertEqual([e for e, _ in beat], ["tick"])

    def test_stream_reports_an_outage_once_and_resends_everything_after_recovery(self):
        state = {}
        self.module.stream_cycle(state)
        self.mt5.terminal_info.return_value = types.SimpleNamespace(connected=False)
        self.advance(0.2)
        down = self.events(self.module.stream_cycle(state))
        self.assertEqual([e for e, _ in down], ["down"])
        self.assertEqual(down[0][1]["code"], "TERMINAL_DISCONNECTED")
        self.advance(0.2)
        self.assertEqual(self.module.stream_cycle(state), [], "the same outage is not repeated every 100 ms")
        self.advance(5.5)
        self.assertEqual([e for e, _ in self.events(self.module.stream_cycle(state))], ["down"], "but is repeated every 5 s")
        self.mt5.terminal_info.return_value = types.SimpleNamespace(connected=True)
        self.advance(2.0)
        back = self.events(self.module.stream_cycle(state))
        self.assertEqual(sorted(d["tf"] for e, d in back if e == "bars"), sorted(LEGACY))

    def test_stream_endpoint_needs_the_token_and_the_generator_paces_itself(self):
        self.assertEqual(self.client.get("/api/stream").status_code, 401)
        self.assertEqual(self.client.get("/stream", headers={"Authorization": "Bearer nope"}).status_code, 401)
        naps = []
        messages = list(self.module.stream_events(max_cycles=3, sleep=naps.append))
        self.assertTrue(messages and all(m.startswith("event: ") for m in messages))
        self.assertEqual(len(naps), 3)
        self.assertTrue(all(0 <= n <= 0.1 for n in naps))

    def test_stream_never_exposes_trading(self):
        source = BRIDGE.read_text(encoding="utf-8")
        for word in ("order" + "_send", "order" + "_check", "trade" + "_request"):
            self.assertNotIn(word, source)


if __name__ == "__main__":
    unittest.main()
