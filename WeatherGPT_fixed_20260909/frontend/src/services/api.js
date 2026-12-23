const HOSTNAME = typeof window !== "undefined" ? window.location.hostname : "localhost";
const DEFAULT_API_BASE = HOSTNAME === "localhost" || HOSTNAME === "127.0.0.1"
  ? "http://localhost:8000/api"
  : `${window.location.origin}/api`;
const RAW_API_BASE = (import.meta.env.VITE_API_BASE_URL || DEFAULT_API_BASE).replace(/\/+$/, "");
const API_BASE = RAW_API_BASE.endsWith("/api") ? RAW_API_BASE : `${RAW_API_BASE}/api`;

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });

  let data;
  try {
    data = await response.json();
  } catch {
    data = {};
  }

  if (!response.ok) {
    throw new Error(data.detail || `Request failed: ${response.status}`);
  }
  return data;
}

export function getWeatherByCity(city) {
  return request(`/weather/city/${encodeURIComponent(city)}`);
}

export function getAlerts(city) {
  return request(`/alerts/${encodeURIComponent(city)}`);
}

export function getClimate(city) {
  return request(`/climate/${encodeURIComponent(city)}`);
}

export function sendChat(message, language = "en") {
  return request("/chat", {
    method: "POST",
    body: JSON.stringify({ message, language }),
  });
}
