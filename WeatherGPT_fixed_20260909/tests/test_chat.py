import asyncio
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT / "backend"))

from backend.app import main as app_main


def test_chat_reply():
    weather = {
        "location": {"name": "Mumbai"},
        "forecast": {"current": {
            "temperature_2m": 30,
            "weather_code": 1,
            "wind_speed_10m": 10,
            "precipitation": 0,
        }},
    }
    weather["forecast"]["hourly"] = {"precipitation_probability": [20, 25, 30, 45]}
    text = app_main.chat_reply("Should I carry an umbrella in Mumbai?", weather, "en")
    assert "Mumbai" in text
    assert "medium" in text.lower()
    assert "umbrella" in text.lower()


def test_route_question_llm_extraction(monkeypatch):
    cases = [
        ("Agar main Bandra se Virar jaun toh mujhe kitna time lagega", "hinglish", "Bandra", "Virar"),
        ("Bandra pasun Virar la kiti vel lagel", "mr", "Bandra", "Virar"),
        ("दादर से ठाणे जाने में कितना समय लगेगा", "hi", "दादर", "ठाणे"),
        ("From Lower Parel to Chhatrapati Shivaji Terminus", "en", "Lower Parel", "Chhatrapati Shivaji Terminus"),
    ]

    index = 0

    async def fake_extract(target, system_prompt, user_content):
        nonlocal index
        message, language, origin, destination = cases[index]
        index += 1
        payload = {"intent":"route_traffic","origin":origin,"destination":destination,"language":language}
        return __import__("json").dumps(payload), False, None

    monkeypatch.setattr(app_main, "_get_llm_targets", lambda: [{"name":"groq","kind":"openai","model":"test"}])
    monkeypatch.setattr(app_main, "_call_llm_target", fake_extract)

    for message, language, origin, destination in cases:
        route = asyncio.run(app_main.extract_route_llm(message))
        assert route == {"intent":"route_traffic","origin":origin,"destination":destination,"language":language}


def test_route_question_parser():
    route = app_main.extract_route("Agar mujhe Bandra se GTB jana hai toh kitna time lagega")
    assert route == ("Bandra", "GTB")

    route = app_main.extract_route("If I have to go from Bhayandar to Andheri, which route should I select?")
    assert route == ("Bhayandar", "Andheri")

    route = app_main.extract_route("Bhayandar se Andheri jaana hai, best route kya hai?")
    assert route == ("Bhayandar", "Andheri")


def test_provider_fallback_order(monkeypatch):
    monkeypatch.setattr(app_main, "LLM_PROVIDER", "auto")
    monkeypatch.setattr(app_main, "GROQ_API_KEY", "test-groq")
    monkeypatch.setattr(app_main, "OPENROUTER_API_KEY", "test-openrouter")
    monkeypatch.setattr(app_main, "GEMINI_API_KEY", "test-gemini")

    names = [target["name"] for target in app_main._get_llm_targets()]
    assert names[0] == "groq"


def test_local_fallback_when_all_providers_fail(monkeypatch):
    weather = {
        "location": {"name": "Mumbai"},
        "forecast": {"current": {
            "temperature_2m": 29,
            "weather_code": 61,
            "wind_speed_10m": 8,
            "precipitation": 1.2,
        }},
    }
    monkeypatch.setattr(app_main, "_get_llm_targets", lambda: [
        {"name": "groq", "kind": "openai", "model": "groq-test"},
        {"name": "openrouter", "kind": "openai", "model": "openrouter-test"},
    ])

    async def fail_target(target, system_prompt, user_content):
        from fastapi import HTTPException
        return None, True, HTTPException(status_code=502, detail="provider unavailable")

    monkeypatch.setattr(app_main, "_call_llm_target", fail_target)

    reply, target = asyncio.run(app_main._ask_chatbot_with_meta("Should I carry an umbrella?", weather, "en"))
    assert target["name"] == "local"
    assert "Mumbai" in reply


def test_chat_cache_reuse(monkeypatch):
    weather = {"location": {"name": "Pune"}, "forecast": {"current": {"temperature_2m": 24}}}
    app_main.CHAT_REPLY_CACHE.clear()
    monkeypatch.setattr(app_main, "_get_llm_targets", lambda: [
        {"name": "groq", "kind": "openai", "model": "groq-test"},
    ])

    calls = []

    async def succeed_target(target, system_prompt, user_content):
        calls.append(target["name"])
        return "Pune weather answer", False, None

    monkeypatch.setattr(app_main, "_call_llm_target", succeed_target)

    first = asyncio.run(app_main._ask_chatbot_with_meta("What is the weather?", weather, "en"))
    second = asyncio.run(app_main._ask_chatbot_with_meta("What is the weather?", weather, "en"))
    assert first == second
    assert calls == ["groq"]
