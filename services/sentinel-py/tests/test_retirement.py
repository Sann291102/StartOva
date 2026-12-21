"""PR D: the customer Sentinel workspace is retired, so its watches are no
longer evaluated and their rows stay as they are. SENTINEL_CUSTOMER_SURFACE=on
is the rollback."""

import pytest
from fastapi.testclient import TestClient

from app.core.auth import require_service_token
from app.main import app
from app.strategy import store as strategy_store
from app.watch import poller


@pytest.mark.parametrize("value,retired", [(None, True), ("", True), ("off", True), ("true", True), ("on", False), (" ON ", False)])
def test_switch(monkeypatch, value, retired):
    if value is None:
        monkeypatch.delenv("SENTINEL_CUSTOMER_SURFACE", raising=False)
    else:
        monkeypatch.setenv("SENTINEL_CUSTOMER_SURFACE", value)
    assert poller.customer_surface_retired() is retired


def test_loop_does_not_start_while_retired(monkeypatch):
    monkeypatch.delenv("SENTINEL_CUSTOMER_SURFACE", raising=False)
    monkeypatch.setattr(poller, "_task", None)
    poller.start()
    assert poller._task is None


def test_manual_sweep_refused_while_retired(monkeypatch):
    async def _noop():
        return None

    swept = []

    async def fake_sweep():
        swept.append(1)
        return 0

    monkeypatch.delenv("SENTINEL_CUSTOMER_SURFACE", raising=False)
    monkeypatch.setattr(strategy_store, "init_pool", _noop)
    monkeypatch.setattr(strategy_store, "close_pool", _noop)
    monkeypatch.setattr("app.watch.router.sweep_once", fake_sweep)
    app.dependency_overrides[require_service_token] = lambda: None
    try:
        with TestClient(app) as c:
            resp = c.post("/watch/sweep")
    finally:
        app.dependency_overrides.clear()
    assert resp.status_code == 410
    assert swept == []
