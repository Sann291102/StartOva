"""Writes the structure parity fixture (Task 3D, 2026-12-22).

The API's TypeScript structure engine (services/api/src/workstation/
structure-engine.ts) is a line-for-line port of the detectors in
app/watch/indicators.py. Both test suites read the fixture this module writes:

  * tests/test_structure_parity.py checks that these Python detectors still
    produce the stored answers;
  * services/api/src/workstation/structure-parity.spec.ts checks that the
    TypeScript engine produces the same answers.

So a change to either side fails CI until the other side matches (owner
decision 6: no engine merge before parity). The candles are synthetic,
deterministic and labelled TEST DATA; they are not market prices.

Regenerate from services/sentinel-py:  python -m tests.structure_parity_fixture
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.market.feed import Candle
from app.watch.indicators import (
    LevelKind,
    atr,
    find_fair_value_gaps,
    find_levels,
    find_sweeps,
    find_swing_pivots,
    find_zones,
    vwap_series,
)

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "structure_parity.json"
IST = timezone(timedelta(hours=5, minutes=30))
BARS_PER_SESSION = 75  # 09:15 to 15:30 IST in 5-minute bars


class Lcg:
    """A tiny deterministic generator, so the series never depends on a library's RNG."""

    def __init__(self, seed: int) -> None:
        self.state = seed

    def next(self) -> float:
        self.state = (1103515245 * self.state + 12345) % 2**31
        return self.state / 2**31


def make_candles(seed: int, sessions: int = 2) -> list[Candle]:
    rng = Lcg(seed)
    out: list[Candle] = []
    price = 1000.0
    burst = 0
    direction = 1
    day = datetime(2026, 12, 14, 9, 15, tzinfo=IST)
    for s in range(sessions):
        start = day + timedelta(days=s)
        for b in range(BARS_PER_SESSION):
            if burst == 0 and rng.next() < 0.08:
                burst = 3 + int(rng.next() * 2)
                direction = 1 if rng.next() < 0.5 else -1
            if burst > 0:
                body = direction * (6 + rng.next() * 6)
                burst -= 1
            else:
                body = (rng.next() - 0.5) * 3
            open_ = price
            close = round(open_ + body, 2)
            high = round(max(open_, close) + rng.next() * 2.5, 2)
            low = round(min(open_, close) - rng.next() * 2.5, 2)
            volume = float(1000 + int(rng.next() * 9000))
            out.append(
                Candle(timestamp=start + timedelta(minutes=5 * b), open=open_, high=high, low=low, close=close, volume=volume)
            )
            price = close
    return out


def candles_from(rows: list[dict]) -> list[Candle]:
    return [
        Candle(
            timestamp=datetime.fromtimestamp(r["t"] / 1000, tz=timezone.utc),
            open=r["o"],
            high=r["h"],
            low=r["l"],
            close=r["c"],
            volume=r["v"],
        )
        for r in rows
    ]


def expected(candles: list[Candle]) -> dict:
    a = atr(candles)
    highs, lows = find_swing_pivots(candles)
    levels = find_levels(candles, a)
    sweeps = find_sweeps(candles, a)
    gaps = find_fair_value_gaps(candles, True) + find_fair_value_gaps(candles, False)
    zones = find_zones(candles, a)
    vwap = vwap_series(candles)
    return {
        "atr": a,
        "pivots": {"highs": highs, "lows": lows},
        "levels": sorted(
            ({"price": lv.price, "support": lv.kind is LevelKind.SUPPORT, "lastIndex": lv.last_index} for lv in levels),
            key=lambda x: (x["support"], x["price"]),
        ),
        "sweeps": [{"index": s.index, "bullish": s.bullish, "pool": s.pool.price} for s in sweeps],
        "gaps": sorted(
            ({"index": g.index, "top": g.top, "bottom": g.bottom, "bullish": g.bullish} for g in gaps),
            key=lambda x: (x["index"], x["bullish"]),
        ),
        "zones": [
            {
                "kind": z.kind.value,
                "top": z.top,
                "bottom": z.bottom,
                "baseIndex": z.base_index,
                "departureEnd": z.departure_end_index,
                "departureAtr": z.departure_atr,
                "touches": z.touches,
            }
            for z in zones
        ],
        "sessionVwap": vwap[-1] if vwap else None,
    }


def rich_enough(e: dict) -> bool:
    """The fixture must exercise every detector, or a pass proves nothing."""
    return (
        e["atr"] is not None
        and len(e["levels"]) >= 2
        and len(e["sweeps"]) >= 1
        and any(g["bullish"] for g in e["gaps"])
        and any(not g["bullish"] for g in e["gaps"])
        and any(z["kind"] == "demand" for z in e["zones"])
        and any(z["kind"] == "supply" for z in e["zones"])
    )


def build() -> dict:
    for seed in range(1, 500):
        candles = make_candles(seed)
        e = expected(candles)
        if rich_enough(e):
            return {
                "label": "TEST DATA: synthetic 5-minute candles for the structure parity test. Not market prices.",
                "seed": seed,
                "rules": "structure-v1",
                "candles": [
                    {"t": int(c.timestamp.timestamp() * 1000), "o": c.open, "h": c.high, "l": c.low, "c": c.close, "v": c.volume}
                    for c in candles
                ],
                "expected": e,
            }
    raise SystemExit("no seed under 500 exercised every detector")


if __name__ == "__main__":
    data = build()
    FIXTURE.parent.mkdir(parents=True, exist_ok=True)
    FIXTURE.write_text(json.dumps(data, indent=1) + "\n", encoding="utf-8")
    e = data["expected"]
    print(
        f"seed {data['seed']}: {len(data['candles'])} candles, {len(e['levels'])} levels, {len(e['sweeps'])} sweeps, "
        f"{len(e['gaps'])} gaps, {len(e['zones'])} zones"
    )
