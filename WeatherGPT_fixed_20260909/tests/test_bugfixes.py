import asyncio

from backend.app import main as app_main
from backend.app.services.historical_weather import (
    get_latest_weather,
    load_city_weather,
)


def test_google_current_air_pressure_uses_millibars_field():
    normalized = app_main.google_current_to_normalized({
        "temperature": {"degrees": 30.2},
        "feelsLikeTemperature": {"degrees": 33.1},
        "relativeHumidity": 72,
        "airPressure": {"meanSeaLevelMillibars": 1009.4},
        "weatherCondition": {
            "type": "PARTLY_CLOUDY",
            "description": {"text": "Partly cloudy"},
        },
        "currentTime": "2026-12-23T10:00:00Z",
    })

    assert normalized["pressure_msl"] == 1009.4
    assert normalized["weather_code"] == 2


def test_weatherapi_precipitation_hours_counts_wet_hours():
    forecast = app_main.weatherapi_to_forecast({
        "location": {"tz_id": "Asia/Kolkata"},
        "current": {"temp_c": 28, "condition": {"code": 1000, "text": "Sunny"}},
        "forecast": {
            "forecastday": [
                {
                    "date": "2026-12-23",
                    "day": {
                        "maxtemp_c": 31,
                        "mintemp_c": 24,
                        "daily_will_it_rain": 1,
                        "daily_chance_of_rain": 70,
                        "totalprecip_mm": 6.4,
                        "condition": {"code": 1183, "text": "Light rain"},
                    },
                    "hour": [
                        {"time": "2026-12-23 00:00", "will_it_rain": 0, "precip_mm": 0},
                        {"time": "2026-12-23 01:00", "will_it_rain": 1, "precip_mm": 1.2},
                        {"time": "2026-12-23 02:00", "will_it_rain": 0, "precip_mm": 0.4},
                        {"time": "2026-12-23 03:00", "will_it_rain": 1, "precip_mm": 4.8},
                    ],
                }
            ]
        },
    })

    assert forecast["daily"]["precipitation_hours"][0] == 3


def test_build_weather_context_handles_none_weather_codes():
    weather = {
        "location": {"name": "Mumbai", "country": "India"},
        "forecast": {
            "current": {"temperature_2m": 30, "weather_code": None},
            "daily": {
                "time": ["2026-12-23"],
                "weather_code": [None],
                "temperature_2m_max": [32],
                "temperature_2m_min": [25],
                "rain_sum": [0],
                "precipitation_probability_max": [10],
            },
        },
    }

    context = app_main.build_weather_context(weather)
    assert "Unknown" in context
    assert "2026-12-23" in context


def test_extract_route_llm_skips_normal_weather_questions(monkeypatch):
    called = False

    async def fail_if_called(*args, **kwargs):
        nonlocal called
        called = True
        return None, False, None

    monkeypatch.setattr(
        app_main,
        "_get_llm_targets",
        lambda: [{"name": "groq", "kind": "openai", "model": "test"}],
    )
    monkeypatch.setattr(app_main, "_call_llm_target", fail_if_called)

    for msg in [
        "Best time to go outside?",
        "Should I carry an umbrella today?",
        "What is the weather in Mumbai tomorrow?",
    ]:
        res = asyncio.run(app_main.extract_route_llm(msg))
        assert res["intent"] == "other"
    assert called is False


def test_local_fallback_is_not_cached(monkeypatch):
    weather = {
        "location": {"name": "Nagpur"},
        "source": {"last_updated": "2026-12-23T10:00:00Z"},
        "forecast": {"current": {"temperature_2m": 31}},
    }
    app_main.CHAT_REPLY_CACHE.clear()
    monkeypatch.setattr(
        app_main,
        "_get_llm_targets",
        lambda: [{"name": "groq", "kind": "openai", "model": "test"}],
    )

    async def fail_target(*args, **kwargs):
        from fastapi import HTTPException
        return None, True, HTTPException(status_code=502, detail="temporary error")

    monkeypatch.setattr(app_main, "_call_llm_target", fail_target)
    _, target1 = asyncio.run(
        app_main._ask_chatbot_with_meta("Is it hot?", weather, "en")
    )
    assert target1["name"] == "local"

    async def succeed_target(*args, **kwargs):
        return "Yes, Nagpur is warm at 31°C.", False, None

    monkeypatch.setattr(app_main, "_call_llm_target", succeed_target)
    reply2, target2 = asyncio.run(
        app_main._ask_chatbot_with_meta("Is it hot?", weather, "en")
    )
    assert target2["name"] == "groq"
    assert "31" in reply2


def test_fallback_weather_keeps_stale_true(monkeypatch):
    cache_key = "test:fallback-stale"
    app_main.WEATHER_RESPONSE_CACHE.pop(cache_key, None)

    async def fail_load():
        raise app_main.HTTPException(status_code=503, detail="down")

    fallback = {
        "forecast": {"current": {"temperature_2m": None}},
        "source": {"label": "Fallback", "fallback": True, "stale": True},
    }
    res = asyncio.run(app_main._load_weather_response(cache_key, fail_load, lambda: fallback))
    assert res["status"] == "cached"
    assert res["source"]["fallback"] is True
    assert res["source"]["stale"] is True


def test_historical_iso_dates_are_not_dropped():
    bhub = load_city_weather("bhubaneswar")
    rourkela = load_city_weather("rourkela")
    assert len(bhub) == 11935
    assert len(rourkela) == 426
    assert get_latest_weather("bhubaneswar")["date"] == "2022-09-04"
    assert get_latest_weather("rourkela")["date"] == "2022-09-04"


def test_pm25_to_us_aqi_uses_2024_epa_breakpoints():
    assert app_main.pm25_to_us_aqi(9.0) == (50, "Good")
    assert app_main.pm25_to_us_aqi(9.1) == (51, "Moderate")
    assert app_main.pm25_to_us_aqi(35.4) == (100, "Moderate")
    assert app_main.pm25_to_us_aqi(55.4) == (150, "Unhealthy for sensitive groups")
    assert app_main.pm25_to_us_aqi(-999) == (None, None)


def test_openaq_normalizes_recent_pm25_and_ignores_negative_values():
    from datetime import datetime, timezone

    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    location = {
        "id": 123,
        "name": "Bandra Kurla Complex",
        "sensors": [
            {"id": 10, "parameter": {"id": 2, "name": "pm25"}},
            {"id": 11, "parameter": {"id": 1, "name": "pm10"}},
        ],
    }
    latest = {
        "results": [
            {"sensorsId": 10, "value": -999, "datetime": {"utc": now_iso}},
            {"sensorsId": 10, "value": 25.0, "datetime": {"utc": now_iso}},
            {"sensorsId": 11, "value": 61.2, "datetime": {"utc": now_iso}},
        ]
    }
    res = app_main.normalize_openaq_air_quality(location, latest)
    assert res["provider"] == "openaq"
    assert res["current"]["pm2_5"] == 25.0
    assert res["current"]["pm10"] == 61.2
    assert res["current"]["aqi_label"] == "US AQI (OpenAQ)"
    assert res["current"]["us_aqi"] == 81


def test_openaq_preferred_over_google_and_falls_back_to_open_meteo(monkeypatch):
    import httpx

    monkeypatch.setattr(app_main, "OPENAQ_API_KEY", "openaq-test-key")
    monkeypatch.setattr(app_main, "GOOGLE_AIR_QUALITY_API_KEY", "google-test-key")
    openaq_payload = {"current": {"aqi": 68, "pm2_5": 18.0}, "hourly": None}
    fallback_payload = {"current": {"us_aqi": 72}, "hourly": None}

    async def fake_openaq(lat, lon):
        return openaq_payload

    async def fail_if_google_called(lat, lon):
        raise AssertionError("Google AQI should not be called when OpenAQ is configured")

    async def fake_open_meteo(lat, lon, tz):
        return fallback_payload

    monkeypatch.setattr(app_main, "fetch_openaq_air_quality", fake_openaq)
    monkeypatch.setattr(app_main, "fetch_google_air_quality", fail_if_google_called)
    monkeypatch.setattr(app_main, "fetch_air_quality", fake_open_meteo)

    assert asyncio.run(app_main._fetch_air_quality_bounded(19, 72, "Asia/Kolkata")) is openaq_payload

    async def failing_openaq(lat, lon):
        raise httpx.ConnectError("openaq unreachable")

    monkeypatch.setattr(app_main, "fetch_openaq_air_quality", failing_openaq)
    assert asyncio.run(app_main._fetch_air_quality_bounded(19, 72, "Asia/Kolkata")) is fallback_payload

