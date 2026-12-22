"""Structure parity, Python side (Task 3D, 2026-12-22).

The fixture's expected answers were produced by these detectors; the API's
TypeScript port reads the same file in structure-parity.spec.ts. If this test
fails, a Python detector changed: change the TypeScript engine to match (or
bump STRUCTURE_RULES_VERSION) and regenerate the fixture with
`python -m tests.structure_parity_fixture`.
"""

import json
import math

from tests.structure_parity_fixture import FIXTURE, candles_from, expected


def _close(a, b):
    if isinstance(a, float) or isinstance(b, float):
        return a is not None and b is not None and math.isclose(a, b, rel_tol=0, abs_tol=1e-9)
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(_close(a[k], b[k]) for k in a)
    if isinstance(a, list):
        return len(a) == len(b) and all(_close(x, y) for x, y in zip(a, b))
    return a == b


def test_fixture_is_labelled_test_data():
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    assert data["label"].startswith("TEST DATA")
    assert data["rules"] == "structure-v1"


def test_python_detectors_still_give_the_stored_answers():
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    got = expected(candles_from(data["candles"]))
    for key, want in data["expected"].items():
        assert _close(got[key], want), f"{key} changed: {got[key]!r} != {want!r}"
