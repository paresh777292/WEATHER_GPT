from fastapi.testclient import TestClient
import httpx

from backend.app import main as app_main


client = TestClient(app_main.app)


class _DummyResponse:
    def __init__(self, status_code: int, payload: dict):
        self.status_code = status_code
        self._payload = payload
        self.text = str(payload)

    def json(self) -> dict:
        return self._payload


def _configure_providers(
    monkeypatch,
    *,
    llm_provider="auto",
    gemini_key=None,
    gemini_model="gemini-3.5-flash-lite",
    openrouter_key=None,
    openrouter_model="openrouter/free",
    llm_api_url=None,
    llm_api_key=None,
    llm_model=None,
    groq_key="gsk_legacy_ignored_in_auto",
):
    monkeypatch.setattr(app_main, "LLM_PROVIDER", llm_provider)
    monkeypatch.setattr(app_main, "GEMINI_API_KEY", gemini_key)
    monkeypatch.setattr(app_main, "GEMINI_MODEL", gemini_model)
    monkeypatch.setattr(app_main, "OPENROUTER_API_KEY", openrouter_key)
    monkeypatch.setattr(app_main, "OPENROUTER_MODEL", openrouter_model)
    monkeypatch.setattr(app_main, "LLM_API_URL", llm_api_url)
    monkeypatch.setattr(app_main, "LLM_API_KEY", llm_api_key)
    monkeypatch.setattr(app_main, "LLM_MODEL", llm_model)
    monkeypatch.setattr(app_main, "GROQ_API_KEY", groq_key)


def test_auto_provider_prefers_gemini_and_ignores_groq(monkeypatch):
    _configure_providers(
        monkeypatch,
        gemini_key="test-gemini-key",
        openrouter_key="test-openrouter-key",
        groq_key="test-groq-key",
    )

    targets = app_main._get_llm_targets()
    assert [t["name"] for t in targets] == ["gemini", "openrouter"]

    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["llm_provider"] == "gemini"
    assert body["llm_configured"] is True
    assert body["llm_model"] == "gemini-3.5-flash-lite"
    assert body["gemini_configured"] is True
    assert body["openrouter_configured"] is True


def test_missing_free_provider_returns_500_even_with_groq_key(monkeypatch):
    _configure_providers(monkeypatch, groq_key="test-groq-key")

    res = client.post("/api/chat", json={"message": "hello", "language": "en"})
    assert res.status_code == 500
    assert "GEMINI_API_KEY" in res.json()["detail"]


def test_gemini_native_request_skips_thought_parts(monkeypatch):
    _configure_providers(monkeypatch, gemini_key="AIzaTestKey")
    monkeypatch.setattr(app_main, "extract_city", lambda _: None)
    captured = {}

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def post(self, url, headers=None, json=None):
            captured["url"] = url
            captured["headers"] = headers
            captured["json"] = json
            return _DummyResponse(
                200,
                {
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {"text": "internal thought", "thought": True},
                                    {"text": "Kal Mumbai mein halki baarish ho sakti hai."},
                                ]
                            }
                        }
                    ]
                },
            )

    monkeypatch.setattr(app_main.httpx, "AsyncClient", _FakeAsyncClient)

    res = client.post("/api/chat", json={"message": "kal baarish hogi?", "language": "auto"})
    assert res.status_code == 200
    assert res.json()["reply"] == "Kal Mumbai mein halki baarish ho sakti hai."
    assert captured["url"].endswith("/gemini-3.5-flash-lite:generateContent")
    assert captured["headers"]["x-goog-api-key"] == "AIzaTestKey"
    assert "systemInstruction" in captured["json"]


def test_auto_falls_back_to_openrouter_on_gemini_429(monkeypatch):
    _configure_providers(
        monkeypatch,
        gemini_key="AIzaTestKey",
        openrouter_key="sk-or-test",
    )
    calls = []

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def post(self, url, headers=None, json=None):
            calls.append(url)
            if "generativelanguage.googleapis.com" in url:
                return _DummyResponse(429, {"error": {"message": "Rate limit exceeded"}})
            return _DummyResponse(
                200,
                {
                    "choices": [
                        {"message": {"content": "OpenRouter fallback reply working."}}
                    ]
                },
            )

    monkeypatch.setattr(app_main.httpx, "AsyncClient", _FakeAsyncClient)

    res = client.get("/api/chat-test")
    assert res.status_code == 200
    body = res.json()
    assert body["success"] is True
    assert body["provider"] == "openrouter"
    assert body["model"] == "openrouter/free"
    assert body["reply"] == "OpenRouter fallback reply working."
    assert len(calls) == 2


def test_invalid_gemini_key_does_not_fall_back_silently(monkeypatch):
    _configure_providers(
        monkeypatch,
        gemini_key="AQ.bad_key",
        openrouter_key="sk-or-test",
    )
    monkeypatch.setattr(app_main, "extract_city", lambda _: None)
    calls = []

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def post(self, url, headers=None, json=None):
            calls.append(url)
            return _DummyResponse(401, {"error": {"message": "API key not valid"}})

    monkeypatch.setattr(app_main.httpx, "AsyncClient", _FakeAsyncClient)

    res = client.post("/api/chat", json={"message": "weather update", "language": "en"})
    assert res.status_code == 502
    detail = res.json()["detail"]
    assert detail["provider"] == "gemini"
    assert "invalid or unauthorized" in detail["message"].lower()
    assert len(calls) == 1


def test_ollama_provider_config(monkeypatch):
    _configure_providers(
        monkeypatch,
        llm_provider="ollama",
        llm_model="qwen2.5:7b",
    )

    targets = app_main._get_llm_targets()
    assert len(targets) == 1
    assert targets[0]["name"] == "ollama"
    assert targets[0]["url"] == "http://localhost:11434/v1/chat/completions"
    assert targets[0]["model"] == "qwen2.5:7b"
    url, headers, payload = app_main._build_llm_request(targets[0], "sys", "usr")
    assert url == "http://localhost:11434/v1/chat/completions"
    assert "Authorization" not in headers
    assert payload["max_tokens"] == 1500


def test_openrouter_request_includes_reasoning_and_budget(monkeypatch):
    _configure_providers(monkeypatch, openrouter_key="sk-or-test")
    targets = app_main._get_llm_targets()
    assert len(targets) == 1
    url, headers, payload = app_main._build_llm_request(targets[0], "sys", "usr")
    assert url == "https://openrouter.ai/api/v1/chat/completions"
    assert headers["Authorization"] == "Bearer sk-or-test"
    assert payload["max_tokens"] == 2500
    assert payload["reasoning"] == {"effort": "minimal", "exclude": True}


def test_timeout_falls_back_to_openrouter(monkeypatch):
    _configure_providers(
        monkeypatch,
        gemini_key="AIzaTestKey",
        openrouter_key="sk-or-test",
    )

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def post(self, url, headers=None, json=None):
            if "generativelanguage.googleapis.com" in url:
                raise httpx.ReadTimeout("timeout")
            return _DummyResponse(
                200,
                {"choices": [{"message": {"content": "Recovered after timeout."}}]},
            )

    monkeypatch.setattr(app_main.httpx, "AsyncClient", _FakeAsyncClient)

    res = client.get("/api/groq-test")
    assert res.status_code == 200
    assert res.json()["provider"] == "openrouter"
    assert res.json()["reply"] == "Recovered after timeout."

