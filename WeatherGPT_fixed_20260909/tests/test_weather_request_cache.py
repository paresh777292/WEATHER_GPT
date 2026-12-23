import asyncio
from datetime import datetime, timedelta, timezone

import pytest
import httpx

from backend.app import main as app_main


def _weather_response(temperature=22):
    return {
        "forecast": {"current": {"temperature_2m": temperature}},
        "source": {"label": "Open-Meteo", "stale": False},
    }


def test_stale_weather_is_returned_while_refresh_runs(monkeypatch):
    cache_key = "test:stale-weather"
    cached = _weather_response()
    cached["updatedAt"] = (datetime.now(timezone.utc) - timedelta(minutes=10)).isoformat()
    monkeypatch.setitem(app_main.WEATHER_RESPONSE_CACHE, cache_key, cached)
    monkeypatch.setattr(app_main, "WEATHER_CACHE_TTL_SECONDS", 1)

    async def refreshed_response():
        return _weather_response(temperature=24)

    async def run():
        response = await app_main._load_weather_response(
            cache_key,
            refreshed_response,
            lambda: _weather_response(),
        )
        task = app_main.WEATHER_REFRESH_TASKS.get(cache_key)
        if task:
            await task
        return response

    response = asyncio.run(run())

    assert response["forecast"]["current"]["temperature_2m"] == 22
    assert response["status"] == "cached"
    assert response["source"]["stale"] is True
    assert cached["source"]["stale"] is False
    assert app_main.WEATHER_RESPONSE_CACHE[cache_key]["forecast"]["current"]["temperature_2m"] == 24


def test_weather_failure_without_cache_returns_and_stores_fallback(monkeypatch):
    cache_key = "test:weather-fallback"
    app_main.WEATHER_RESPONSE_CACHE.pop(cache_key, None)

    async def failed_response():
        raise app_main.HTTPException(status_code=503, detail="Providers unavailable")

    fallback = _weather_response()
    fallback["source"]["fallback"] = True
    response = asyncio.run(
        app_main._load_weather_response(
            cache_key,
            failed_response,
            lambda: fallback.copy(),
        )
    )

    assert response["status"] == "cached"
    assert response["source"]["fallback"] is True
    assert app_main.WEATHER_RESPONSE_CACHE[cache_key]["source"]["fallback"] is True


def test_default_mumbai_fallback_has_unknown_observations():
    fallback = app_main.WEATHER_RESPONSE_CACHE["city:mumbai"]

    assert fallback["location"]["name"] == "Mumbai"
    assert fallback["status"] == "cached"
    assert fallback["source"]["fallback"] is True
    assert fallback["forecast"]["current"]["temperature_2m"] is None


def test_google_air_quality_normalizes_us_aqi_and_pm25():
    response = app_main.normalize_google_air_quality({
        "dateTime": "2026-12-23T12:00:00Z",
        "indexes": [
            {"code": "uaqi", "aqi": 35, "displayName": "Universal AQI"},
            {"code": "usa_epa", "aqi": 42, "displayName": "AQI (US)", "category": "Good air quality"},
        ],
        "pollutants": [
            {"code": "pm25", "concentration": {"value": 8.4, "units": "MICROGRAMS_PER_CUBIC_METER"}},
        ],
    })

    assert response["current"]["aqi"] == 42
    assert response["current"]["us_aqi"] == 42
    assert response["current"]["aqi_label"] == "AQI (US)"
    assert response["current"]["pm2_5"] == 8.4


def test_google_aqi_is_preferred_and_open_meteo_remains_fallback(monkeypatch):
    monkeypatch.setattr(app_main, "OPENAQ_API_KEY", None)
    monkeypatch.setattr(app_main, "GOOGLE_AIR_QUALITY_API_KEY", "configured")
    fallback = {"current": {"us_aqi": 60}, "hourly": None}

    async def google_response(latitude, longitude):
        return {"current": {"aqi": 35}, "hourly": None}

    async def open_meteo_response(latitude, longitude, timezone):
        return fallback

    monkeypatch.setattr(app_main, "fetch_google_air_quality", google_response)
    monkeypatch.setattr(app_main, "fetch_air_quality", open_meteo_response)

    async def run_google():
        return await app_main._fetch_air_quality_bounded(19, 72, "Asia/Kolkata")

    assert asyncio.run(run_google())["current"]["aqi"] == 35

    async def unavailable_google(latitude, longitude):
        raise httpx.ConnectError("provider unavailable")

    monkeypatch.setattr(app_main, "fetch_google_air_quality", unavailable_google)

    async def run_fallback():
        return await app_main._fetch_air_quality_bounded(19, 72, "Asia/Kolkata")

    assert asyncio.run(run_fallback()) is fallback


def test_provider_timeout_does_not_wait_for_cancellation(monkeypatch):
    monkeypatch.setattr(app_main, "WEATHER_PROVIDER_TIMEOUT_SECONDS", 0.01)

    async def run():
        finished = asyncio.Event()

        async def slow_provider():
            try:
                await asyncio.sleep(0.3)
            except asyncio.CancelledError:
                await asyncio.sleep(0.25)
            finally:
                finished.set()

        started = asyncio.get_running_loop().time()
        with pytest.raises(asyncio.TimeoutError):
            await app_main._run_weather_provider("slow", slow_provider)
        elapsed = asyncio.get_running_loop().time() - started
        await asyncio.wait_for(finished.wait(), timeout=0.5)
        await asyncio.sleep(0)
        return elapsed

    assert asyncio.run(run()) < 0.15


def test_cancelling_weather_race_cleans_up_provider_tasks(monkeypatch):
    monkeypatch.setattr(app_main, "GOOGLE_WEATHER_API_KEY", "configured")
    monkeypatch.setattr(app_main, "WEATHERAPI_KEY", "configured")

    async def run():
        started = 0
        finished = 0
        all_started = asyncio.Event()
        all_finished = asyncio.Event()

        async def slow_provider(*args):
            nonlocal started, finished
            started += 1
            if started == 3:
                all_started.set()
            try:
                await asyncio.sleep(10)
            finally:
                finished += 1
                if finished == 3:
                    all_finished.set()

        monkeypatch.setattr(app_main, "_google_weather_bundle", slow_provider)
        monkeypatch.setattr(app_main, "_weatherapi_bundle", slow_provider)
        monkeypatch.setattr(app_main, "_open_meteo_bundle", slow_provider)

        task = asyncio.create_task(app_main.get_weather_bundle(19, 72))
        await asyncio.wait_for(all_started.wait(), timeout=0.5)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        await asyncio.wait_for(all_finished.wait(), timeout=0.5)

    asyncio.run(run())
