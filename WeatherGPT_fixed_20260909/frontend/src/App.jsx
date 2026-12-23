import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircleMarker, MapContainer, TileLayer, useMap, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import "./App.css";

const HOSTNAME = window.location.hostname;
const REQUEST_TIMEOUT_MS = 12000;
const ROUTE_TIMEOUT_MS = 25000;
const CHAT_TIMEOUT_MS = 45000;
const VOICE_TIMEOUT_MS = 45000;
const DEFAULT_API_ROOT = HOSTNAME === "localhost" || HOSTNAME === "127.0.0.1"
  ? "http://localhost:8000"
  : window.location.origin;
const API_ROOT = (import.meta.env.VITE_API_BASE_URL || DEFAULT_API_ROOT).replace(/\/api\/?$/, "");
const DEFAULT_LOCATION = { name: "Mumbai", admin1: "Maharashtra", country: "India", latitude: 19.076, longitude: 72.8777, timezone: "Asia/Kolkata" };

const WEATHER_LABELS = { 0:"Clear sky",1:"Mainly clear",2:"Partly cloudy",3:"Overcast",45:"Fog",48:"Rime fog",51:"Light drizzle",53:"Moderate drizzle",55:"Dense drizzle",56:"Freezing drizzle",57:"Freezing drizzle",61:"Slight rain",63:"Moderate rain",65:"Heavy rain",66:"Freezing rain",67:"Heavy freezing rain",71:"Slight snow",73:"Moderate snow",75:"Heavy snow",77:"Snow grains",80:"Slight rain showers",81:"Moderate rain showers",82:"Heavy rain showers",95:"Thunderstorm",96:"Thunderstorm with hail",99:"Thunderstorm with heavy hail" };
const RAIN_CODES = new Set([51,53,55,56,57,61,63,65,66,67,80,81,82,95,96,99]);

/* ============================================================
   Inline SVG Icons (crisp, accessible, zero ambiguity)
   ============================================================ */
function DropletIcon({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 1.5C8 1.5 3 7.2 3 10.5a5 5 0 0 0 10 0C13 7.2 8 1.5 8 1.5Z" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="9" cy="9" r="6" />
      <path d="M13.5 13.5L18 18" />
    </svg>
  );
}

function AlertIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

function SparkleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8L12 2z" />
    </svg>
  );
}

function MapUpdater({ center }) {
  const map = useMap();
  useEffect(() => {
    map.flyTo(center, Math.max(map.getZoom(), 11), { duration: 0.45 });
  }, [map, center]);
  return null;
}

function MapClick({ onSelect }) {
  useMapEvents({ click: (e) => onSelect(e.latlng.lat, e.latlng.lng) });
  return null;
}

function finite(value, digits = 1, fallback = "—") {
  if (value === null || value === undefined || value === "") return fallback;
  const x = Number(value);
  return Number.isFinite(x) ? Number(x.toFixed(digits)).toString() : fallback;
}

function text(value, fallback = "Unavailable") {
  return value === null || value === undefined || value === "" ? fallback : String(value);
}

function weatherLabel(code, fallback = "Unavailable") {
  return WEATHER_LABELS[Number(code)] || fallback;
}

function iconFor(condition = "") {
  const v = String(condition).toLowerCase();
  if (/unavailable|pending|unknown/.test(v)) return "—";
  if (v.includes("thunder")) return "⛈️";
  if (v.includes("rain") || v.includes("drizzle")) return "🌧️";
  if (v.includes("cloud")) return "⛅";
  if (v.includes("fog")) return "🌫️";
  if (v.includes("snow")) return "🌨️";
  return "☀️";
}

function displayName(location) {
  return [location?.name, location?.admin1, location?.country].filter(Boolean).join(", ") || "Selected location";
}

function friendlyError(error) {
  const m = String(error?.message || "");
  if (m.includes("Failed to fetch") || m.includes("Backend unreachable")) {
    return "Weather service is unavailable right now. Please make sure the backend is running.";
  }
  if (m.includes("404") || m.toLowerCase().includes("not found")) {
    return "That location could not be found. Try a nearby city name.";
  }
  return m || "Something went wrong. Please try again.";
}

function sourceLabel(source) {
  if (source?.fallback) return "Fallback template · no live observation";
  const label = source?.label || "Weather source unavailable";
  return source?.stale ? `Cached · ${label}` : label;
}

function windUnitLabel(unit) {
  return unit === "mph" ? "mph" : "km/h";
}

function weatherTheme(weather) {
  const current = weather?.forecast?.current || {};
  const condition = String(current.condition_text || weatherLabel(current.weather_code, "")).toLowerCase();
  const code = Number(current.weather_code);
  if (RAIN_CODES.has(code) || /rain|storm|thunder|drizzle|snow/.test(condition)) return "rain";
  if ([2, 3, 45, 48].includes(code) || /cloud|overcast|fog/.test(condition)) return "cloudy";
  return "clear";
}

function updatedLabel(value) {
  if (!value) return "Update time unavailable";
  try {
    return new Date(value).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  } catch {
    return "Update time unavailable";
  }
}

function relativeAge(value) {
  const timestamp = new Date(value || "").getTime();
  if (!Number.isFinite(timestamp)) return "Age unknown";
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 60) return "Updated just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `Updated ${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Updated ${hours}h ago`;
  return `Updated ${Math.floor(hours / 24)}d ago`;
}

function dateLabel(date, index = 0) {
  if (index === 0) return "Today";
  if (index === 1) return "Tomorrow";
  try {
    return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" });
  } catch {
    return date;
  }
}

function chatStorageKey(location) {
  return `weathergpt:chat:${[location?.name, location?.admin1, location?.country].filter(Boolean).join("|").toLowerCase() || "default"}`;
}

function readChatMessages(location) {
  try {
    const saved = JSON.parse(localStorage.getItem(chatStorageKey(location)) || "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function readStoredArray(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function readOfflineWeather() {
  try {
    const value = JSON.parse(localStorage.getItem("weathergpt:offline-weather") || "null");
    return value?.weather?.forecast?.current ? value : null;
  } catch {
    return null;
  }
}

function markWeatherStale(weather, savedAt) {
  return weather
    ? {
        ...weather,
        status: "cached",
        updatedAt: weather.updatedAt || savedAt || weather.source?.last_updated,
        source: { ...(weather.source && typeof weather.source === "object" ? weather.source : {}), stale: true },
      }
    : null;
}

function hasCurrentObservation(weather) {
  const temperature = weather?.forecast?.current?.temperature_2m;
  return temperature !== null && temperature !== undefined && Number.isFinite(Number(temperature));
}

function formatTemperature(value, unit) {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "—";
  const number = Number(value);
  return Number(unit === "f" ? (number * 9) / 5 + 32 : number).toFixed(1);
}

function formatWind(value, unit) {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "—";
  const number = Number(value);
  return Number(unit === "mph" ? number * 0.621371 : number).toFixed(1);
}

function airQualitySourceInfo(airQuality) {
  if (!airQuality?.available || !airQuality?.current) {
    return { label: "Air quality unavailable", updated: "No reading received" };
  }
  const c = airQuality.current;
  const labelText = String(c.aqi_label || "");
  let source = "Open-Meteo Air Quality";
  if (airQuality.provider === "openaq" || /openaq/i.test(labelText)) {
    source = c.station_name ? `OpenAQ · ${c.station_name}` : "OpenAQ";
  } else if (c.aqi_category || /google|us\)/i.test(labelText)) {
    source = "Google Air Quality";
  }
  const prefix = airQuality.status === "cached" ? "Cached · " : "";
  const timeValue = c.time || airQuality.updatedAt;
  return {
    label: `${prefix}${source}`,
    updated: timeValue ? `${updatedLabel(timeValue)} (${relativeAge(timeValue)})` : "Update time unavailable",
  };
}

async function jsonFetch(path, options = {}) {
  const { timeoutMs = REQUEST_TIMEOUT_MS, ...fetchOptions } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${API_ROOT}${path}`, { ...fetchOptions, signal: controller.signal });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = data?.detail;
      if (typeof detail === "string") throw new Error(detail);
      if (detail?.message) {
        const sarvam = typeof detail.sarvam_error === "string"
          ? detail.sarvam_error
          : detail.sarvam_error?.error?.message || detail.sarvam_error?.message || "";
        throw new Error(sarvam ? `${detail.message}: ${sarvam}` : detail.message);
      }
      throw new Error(data?.message || "Request failed");
    }
    return data;
  } catch (error) {
    if (error.name === "AbortError") throw new Error("The request took too long. Please try again.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

const inflight = new Map();
function deduped(key, fn) {
  if (inflight.has(key)) return inflight.get(key);
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

function cityWeather(city) {
  return deduped(`city:${city.trim().toLowerCase()}`, () => jsonFetch(`/api/weather/city/${encodeURIComponent(city)}`));
}
function coordinateWeather(latitude, longitude, timezone = "auto") {
  return deduped(`coord:${latitude.toFixed(4)}:${longitude.toFixed(4)}`, () =>
    jsonFetch("/api/weather/coordinates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ latitude, longitude, timezone }),
    })
  );
}
function chatWeather(message, language, city) {
  return jsonFetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, language, city: city || null }),
    timeoutMs: CHAT_TIMEOUT_MS,
  });
}
function checkRouteWeather(origin, destination) {
  return jsonFetch("/api/routes/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ origin, destination }),
    timeoutMs: ROUTE_TIMEOUT_MS,
  });
}
function airQualityWeather(latitude, longitude, timezone = "auto") {
  return jsonFetch("/api/air-quality/coordinates", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ latitude, longitude, timezone }),
  });
}
function cityAirQuality(city) {
  return jsonFetch(`/api/aqi?city=${encodeURIComponent(city)}`);
}
async function reverseLookup(latitude, longitude) {
  const qs = new URLSearchParams({ lat: String(latitude), lon: String(longitude), format: "jsonv2", zoom: "10", addressdetails: "1" });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${qs}`, {
      headers: { Accept: "application/json", "Accept-Language": "en" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("Unable to identify that map location.");
    const address = (await response.json())?.address || {};
    return {
      name: address.city || address.town || address.municipality || address.village || address.suburb || address.county || "Selected location",
      admin1: address.state || address.region || "",
      country: address.country || "",
      latitude,
      longitude,
      timezone: "auto",
    };
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Location lookup took too long. Please try again.");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/* ============================================================
   Data Derivation & AQI-Aware Risk / Advice Engine
   ============================================================ */
function rowsFrom(weather) {
  const d = weather?.forecast?.daily;
  if (!d?.time) return [];
  return d.time.map((date, i) => ({
    date,
    min: d.temperature_2m_min?.[i],
    max: d.temperature_2m_max?.[i],
    rain: d.precipitation_probability_max?.[i],
    precipitation: d.precipitation_sum?.[i],
    condition: d.condition_text?.[i] || weatherLabel(d.weather_code?.[i]) || "Unavailable",
  }));
}

function localWeatherNow(timezone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone || "Asia/Kolkata",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")), minute: Number(get("minute")) };
}

function parseForecastLocalTime(value, timezone) {
  const raw = String(value || "");
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    const date = new Date(raw);
    if (!Number.isFinite(date.getTime())) return null;
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone || "Asia/Kolkata",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(date);
    const get = (type) => parts.find((p) => p.type === type)?.value;
    return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")), minute: Number(get("minute")) };
  }
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!match) return null;
  return { date: `${match[1]}-${match[2]}-${match[3]}`, hour: Number(match[4] || 0), minute: Number(match[5] || 0) };
}

function hourlySlots(weather, limit = 24) {
  const h = weather?.forecast?.hourly;
  if (!h?.time?.length) return [];
  const timezone = weather?.forecast?.timezone || weather?.timezone || weather?.location?.timezone || "Asia/Kolkata";
  const now = localWeatherNow(timezone);
  const future = h.time
    .map((time, i) => ({
      time,
      temp: h.temperature_2m?.[i],
      prob: h.precipitation_probability?.[i],
      mm: h.precipitation?.[i],
      code: h.weather_code?.[i],
    }))
    .filter((slot) => {
      const local = parseForecastLocalTime(slot.time, timezone);
      if (!local) return false;
      if (local.date !== now.date) return local.date > now.date;
      if (local.hour !== now.hour) return local.hour > now.hour;
      return local.minute >= now.minute;
    });
  const source = future.length ? future : h.time.map((time, i) => ({
    time,
    temp: h.temperature_2m?.[i],
    prob: h.precipitation_probability?.[i],
    mm: h.precipitation?.[i],
    code: h.weather_code?.[i],
  }));
  return source.slice(0, limit).map((slot, i) => {
    const local = parseForecastLocalTime(slot.time, timezone);
    const inCurrentHour = local?.date === now.date && local?.hour === now.hour;
    const localTime = local ? `${String(local.hour).padStart(2, "0")}:${String(local.minute).padStart(2, "0")}` : String(slot.time).slice(11, 16) || slot.time;
    return { ...slot, label: i === 0 && inCurrentHour ? "Now" : localTime };
  });
}

function aqiAdvice(aqi) {
  const value = aqi === null || aqi === undefined || aqi === "" ? NaN : Number(aqi);
  if (!Number.isFinite(value) || value < 0) return null;
  if (value <= 50) return { level: "low", label: "Good", shortAdvice: "Clean air for normal outdoor activity.", warning: false };
  if (value <= 100) return { level: "moderate", label: "Moderate", shortAdvice: "Sensitive groups should consider limiting prolonged outdoor exertion.", warning: false };
  if (value <= 150) return { level: "moderate", label: "Unhealthy for sensitive groups", shortAdvice: "Children, older adults, and people with lung or heart conditions should reduce prolonged outdoor exertion and consider a mask.", warning: false };
  if (value <= 200) return { level: "high", label: "Unhealthy", shortAdvice: "Limit prolonged or heavy outdoor exertion. Everyone should reduce time outside and wear a well-fitted N95/KN95 mask outdoors.", warning: true };
  if (value <= 300) return { level: "severe", label: "Very unhealthy", shortAdvice: "Avoid outdoor exertion and stay indoors when possible. Wear a well-fitted N95/KN95 mask if you must go out.", warning: true };
  return { level: "severe", label: "Hazardous", shortAdvice: "Health warning: avoid all outdoor exertion and keep windows closed. Wear an N95/KN95 mask if stepping outside.", warning: true };
}

function computeCombinedRisk(weather, aqiValue) {
  const baseRisk = weather?.risk;
  const baseAvailable = baseRisk?.score !== null && baseRisk?.score !== undefined && Number.isFinite(Number(baseRisk.score));
  const baseScore = baseAvailable ? Number(baseRisk.score) : null;
  const risks = Array.isArray(baseRisk?.risks) ? [...baseRisk.risks] : [];

  const aqi = aqiValue === null || aqiValue === undefined || aqiValue === "" ? NaN : Number(aqiValue);
  let aqiScore = null;
  if (Number.isFinite(aqi) && aqi >= 0) {
    if (aqi >= 301) {
      aqiScore = 95;
      risks.push({ type: `Hazardous air quality (AQI ${Math.round(aqi)})`, severity: "severe", score: 95 });
    } else if (aqi >= 201) {
      aqiScore = 88;
      risks.push({ type: `Very unhealthy air quality (AQI ${Math.round(aqi)})`, severity: "severe", score: 88 });
    } else if (aqi >= 151) {
      aqiScore = 76;
      risks.push({ type: `Unhealthy air quality (AQI ${Math.round(aqi)})`, severity: "high", score: 76 });
    } else if (aqi >= 101) {
      aqiScore = 58;
      risks.push({ type: `Air quality — sensitive groups (AQI ${Math.round(aqi)})`, severity: "moderate", score: 58 });
    } else if (aqi >= 51) {
      aqiScore = 30;
    } else {
      aqiScore = 10;
    }
  }

  if (baseScore === null && aqiScore === null) {
    return { available: false, score: null, severity: "unavailable", risks: [] };
  }

  const score = Math.max(baseScore ?? 0, aqiScore ?? 0);
  const severity = score >= 85 && aqi >= 201 ? "severe" : score >= 70 ? "high" : score >= 40 ? "moderate" : "low";
  return { available: true, score: Math.round(score), severity, risks };
}

function bestOutdoorWindow(rain, timezone, aqiValue) {
  const aqi = aqiValue === null || aqiValue === undefined || aqiValue === "" ? NaN : Number(aqiValue);
  const hasUnhealthyAqi = Number.isFinite(aqi) && aqi >= 151;
  const hasSensitiveAqi = Number.isFinite(aqi) && aqi >= 101 && aqi < 151;

  if (!rain.some((slot) => slot.prob !== null && slot.prob !== undefined && Number.isFinite(Number(slot.prob)))) {
    return hasUnhealthyAqi ? `Limit outdoor time (AQI ${Math.round(aqi)})` : "Unavailable";
  }
  const wakingHours = rain
    .map((slot) => ({ slot, local: parseForecastLocalTime(slot.time, timezone) }))
    .filter(({ local }) => {
      if (!local) return false;
      const minutes = local.hour * 60 + local.minute;
      return minutes >= 330 && minutes <= 1260;
    });
  const toUtcMinutes = (v) => Date.UTC(Number(v.date.slice(0, 4)), Number(v.date.slice(5, 7)) - 1, Number(v.date.slice(8, 10)), v.hour, v.minute) / 60000;
  const windows = wakingHours
    .slice(0, -1)
    .map(({ slot, local: first }, index) => {
      const { slot: next, local: second } = wakingHours[index + 1];
      const probs = [slot.prob, next.prob];
      const consecutive =
        first.hour * 60 + first.minute + 120 <= 1260 &&
        toUtcMinutes(second) - toUtcMinutes(first) === 60 &&
        probs.every((v) => v !== null && v !== undefined && Number.isFinite(Number(v)));
      if (!consecutive) return null;
      const end = new Date(Date.UTC(Number(first.date.slice(0, 4)), Number(first.date.slice(5, 7)) - 1, Number(first.date.slice(8, 10)), first.hour, first.minute + 120));
      const endLabel = `${String(end.getUTCHours()).padStart(2, "0")}:${String(end.getUTCMinutes()).padStart(2, "0")}`;
      return { slot, endLabel, risk: Number(probs[0]) + Number(probs[1]) };
    })
    .filter(Boolean);

  if (!windows.length) {
    return hasUnhealthyAqi ? `Stay indoors if possible (AQI ${Math.round(aqi)})` : "No daytime window in current forecast";
  }
  const best = windows.sort((a, b) => a.risk - b.risk)[0];
  if (hasUnhealthyAqi) {
    return `Avoid prolonged exertion (AQI ${Math.round(aqi)}); driest brief slot is ${best.slot.label}–${best.endLabel}`;
  }
  if (hasSensitiveAqi) {
    return `${best.slot.label}–${best.endLabel} (keep brief for sensitive groups, AQI ${Math.round(aqi)})`;
  }
  return `${best.slot.label}–${best.endLabel}`;
}

function hyperlocalAdvice(location, rain, aqiValue) {
  const name = String(location?.name || "").toLowerCase();
  const coastal = ["mumbai", "thane", "navi mumbai", "chennai", "kolkata", "kochi", "goa", "mangalore", "surat", "bhubaneswar", "visakhapatnam"].some((c) => name.includes(c));
  const aqi = aqiValue === null || aqiValue === undefined || aqiValue === "" ? NaN : Number(aqiValue);
  if (Number.isFinite(aqi) && aqi >= 151) {
    return {
      label: "Air-quality caution",
      advice: `AQI is ${Math.round(aqi)} right now. Limit prolonged or heavy outdoor exertion, keep indoor air filtered if possible, and wear a well-fitted mask outdoors.`,
    };
  }
  const probabilities = rain.map((slot) => slot.prob).filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number);
  if (!probabilities.length) {
    return { label: "Local outlook", advice: "Hourly rain guidance is unavailable; check the forecast again before planning outdoor activities." };
  }
  const rainRisk = Math.max(...probabilities.slice(0, 8));
  if (coastal && rainRisk >= 60) {
    return { label: "Coastal waterlogging caution", advice: "Heavy rain is possible; allow extra travel time and avoid flood-prone underpasses or low coastal roads." };
  }
  if (rainRisk === 0) {
    return { label: "Clear outdoor outlook", advice: `No rain is expected over the next ${rain.length} hours.${coastal ? " Check local tide guidance before coastal trips." : ""}` };
  }
  if (coastal && rainRisk < 30) {
    return { label: "Coastal outlook", advice: `Low rain chance (up to ${rainRisk}%) in the next ${rain.length} hours. Check tide and local alerts before coastal travel.` };
  }
  if (rainRisk < 30) {
    return { label: "Outdoor outlook", advice: `Low rain chance (up to ${rainRisk}%) over the next ${rain.length} hours.` };
  }
  return { label: coastal ? "Coastal travel caution" : "Rain-aware plans", advice: `Showers are possible (up to ${rainRisk}%) over the next ${rain.length} hours; plan errands accordingly.` };
}

function laundryAdvice(rain, aqiValue) {
  const aqi = aqiValue === null || aqiValue === undefined || aqiValue === "" ? NaN : Number(aqiValue);
  const probabilities = rain.map((slot) => slot.prob).filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number);
  if (!probabilities.length) return "Unavailable — check the forecast before drying clothes outdoors.";
  const chance = Math.max(...probabilities);
  if (chance >= 60) return "No — dry clothes indoors today. Rain is likely.";
  if (chance >= 30) return "Hold off — passing showers could dampen laundry outdoors.";
  if (Number.isFinite(aqi) && aqi >= 151) return "Dry indoors today — poor air quality can settle dust and soot on fabric.";
  if (chance === 0) return "Yes — great day to dry clothes outdoors.";
  return "Yes, mostly fine to dry outdoors — watch for an isolated light shower.";
}

function outfitAdvice(weather, aqiValue) {
  if (!hasCurrentObservation(weather)) return "Weather data unavailable.";
  const temp = Number(weather.forecast.current.temperature_2m);
  const code = Number(weather.forecast.current.weather_code);
  const rainNow = Number(weather.forecast.current.rain || weather.forecast.current.precipitation || 0);
  const rainy = RAIN_CODES.has(code) || rainNow > 0;
  const aqi = aqiValue === null || aqiValue === undefined || aqiValue === "" ? NaN : Number(aqiValue);

  let base = "Breathable clothes and sunglasses.";
  if (temp >= 32) base = "Light cotton, sunglasses, and stay hydrated.";
  else if (temp <= 22) base = "Light jacket and comfortable walking shoes.";
  if (rainy) base += " Bring a compact umbrella or rain jacket.";
  if (Number.isFinite(aqi) && aqi >= 151) base += " Wear a well-fitted N95/KN95 mask outdoors.";
  else if (Number.isFinite(aqi) && aqi >= 101) base += " Sensitive groups should carry a mask.";
  return base;
}

function runningAdvice(weather, aqiValue) {
  if (!hasCurrentObservation(weather)) return "Weather data unavailable.";
  const aqi = aqiValue === null || aqiValue === undefined || aqiValue === "" ? NaN : Number(aqiValue);
  if (Number.isFinite(aqi) && aqi >= 201) return `Move your run indoors today — AQI ${Math.round(aqi)} is very unhealthy.`;
  if (Number.isFinite(aqi) && aqi >= 151) return `Skip prolonged outdoor runs — AQI ${Math.round(aqi)} is unhealthy; opt for indoor exercise.`;
  const c = weather.forecast.current;
  const temp = Number(c.temperature_2m);
  const wind = Number(c.wind_speed_10m || 0);
  const code = Number(c.weather_code);
  const rainNow = Number(c.rain || c.precipitation || 0);
  const rainy = RAIN_CODES.has(code) || rainNow > 0;
  if (rainy) return "Wet conditions right now — choose a drier window or treadmill.";
  if (temp >= 35) return "Too hot for intense outdoor runs — hydrate and wait until cooler hours.";
  if (wind >= 40) return "Strong winds — keep outdoor runs short and cautious.";
  if (Number.isFinite(aqi) && aqi >= 101) return `Keep runs light and short — sensitive runners should stay indoors (AQI ${Math.round(aqi)}).`;
  return "Good weather and air quality for an outdoor run.";
}

/* ============================================================
   Merged 12h / 24h Interactive Chart Component
   ============================================================ */
function HourlyChart({ weather, slots12, slots24, range, onRangeChange, temperatureUnit, loading }) {
  const [activeIndex, setActiveIndex] = useState(null);
  const slots = range === "24h" ? slots24 : slots12;

  useEffect(() => {
    setActiveIndex(null);
  }, [range, weather?.source?.last_updated]);

  if (loading) {
    return <div className="skeleton skeleton-chart" aria-label="Loading hourly forecast" />;
  }
  if (weather?.source?.fallback) {
    return <div className="empty-state">Live hourly forecast is unavailable while weather providers reconnect.</div>;
  }
  if (!slots.length) {
    return <div className="empty-state">Hourly forecast data is unavailable for this location.</div>;
  }

  const width = 760;
  const height = 260;
  const pad = { top: 24, right: 52, bottom: 44, left: 52 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const toTemp = (v) => {
    if (v === null || v === undefined || v === "") return NaN;
    const n = Number(v);
    if (!Number.isFinite(n)) return NaN;
    return temperatureUnit === "f" ? (n * 9) / 5 + 32 : n;
  };

  const temps = slots.map((s) => toTemp(s.temp)).filter(Number.isFinite);
  const minT = temps.length ? Math.floor(Math.min(...temps) - 1) : 0;
  const maxT = temps.length ? Math.ceil(Math.max(...temps) + 1) : 10;
  const tempRange = Math.max(1, maxT - minT);

  const stepX = slots.length > 1 ? plotW / (slots.length - 1) : 0;
  const barW = Math.max(10, Math.min(28, (plotW / Math.max(1, slots.length)) * 0.56));
  const xAt = (i) => (slots.length > 1 ? pad.left + i * stepX : pad.left + plotW / 2);
  const yTemp = (t) => pad.top + ((maxT - t) / tempRange) * plotH;
  const yRain = (p) => pad.top + plotH - (Math.max(0, Math.min(100, p)) / 100) * plotH;

  const tempTicks = [maxT, Math.round((maxT + minT) / 2), minT];
  const rainTicks = [100, 50, 0];
  const xTickStep = range === "24h" ? 3 : 2;

  const linePoints = slots
    .map((s, i) => {
      const t = toTemp(s.temp);
      return Number.isFinite(t) ? `${xAt(i).toFixed(1)},${yTemp(t).toFixed(1)}` : null;
    })
    .filter(Boolean)
    .join(" ");

  const focusedIndex = activeIndex !== null && activeIndex < slots.length ? activeIndex : 0;
  const focused = slots[focusedIndex];
  const focusedTemp = toTemp(focused?.temp);

  return (
    <div>
      <div className="chart-legend" aria-hidden="true">
        <span className="legend-item"><i className="legend-line" />Temperature (°{temperatureUnit.toUpperCase()})</span>
        <span className="legend-item"><i className="legend-bar" />Rain chance (%)</span>
        {range === "24h" && slots24.length < 24 && (
          <span className="muted">Showing {slots24.length} available hours from provider</span>
        )}
      </div>

      <div className="hourly-chart-wrap">
        <svg
          className="hourly-chart-svg"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`Hourly temperature and rain chance for the next ${slots.length} hours`}
          onMouseLeave={() => setActiveIndex(null)}
        >
          {/* Horizontal grid & Y-axes */}
          {tempTicks.map((tick, idx) => {
            const y = pad.top + (idx / 2) * plotH;
            return (
              <g key={`tick-${idx}`}>
                <line className="grid-line" x1={pad.left} y1={y} x2={width - pad.right} y2={y} />
                <text className="axis-label" x={pad.left - 8} y={y + 4} textAnchor="end">
                  {tick}°
                </text>
                <text className="axis-label" x={width - pad.right + 8} y={y + 4} textAnchor="start">
                  {rainTicks[idx]}%
                </text>
              </g>
            );
          })}

          {/* Axis titles */}
          <text className="axis-label" x={pad.left} y={14} textAnchor="start">
            Temp (°{temperatureUnit.toUpperCase()})
          </text>
          <text className="axis-label" x={width - pad.right} y={14} textAnchor="end">
            Rain (%)
          </text>
          <text className="axis-label" x={pad.left + plotW / 2} y={height - 6} textAnchor="middle">
            Local time ({range})
          </text>

          {/* Rain probability bars */}
          {slots.map((slot, i) => {
            const prob = Number.isFinite(Number(slot.prob)) ? Math.max(0, Math.min(100, Number(slot.prob))) : 0;
            const barH = (prob / 100) * plotH;
            return (
              <rect
                key={`bar-${slot.time}-${i}`}
                className={`rain-rect ${activeIndex === i ? "is-active" : ""}`}
                x={xAt(i) - barW / 2}
                y={yRain(prob)}
                width={barW}
                height={Math.max(prob > 0 ? 3 : 0, barH)}
                rx="4"
              />
            );
          })}

          {/* Temperature line */}
          {linePoints && <polyline className="temp-line" points={linePoints} />}

          {/* Hover vertical guide & active dot */}
          {activeIndex !== null && activeIndex < slots.length && (() => {
            const t = toTemp(slots[activeIndex].temp);
            return (
              <g>
                <line className="hover-guide" x1={xAt(activeIndex)} y1={pad.top} x2={xAt(activeIndex)} y2={pad.top + plotH} />
                {Number.isFinite(t) && (
                  <circle cx={xAt(activeIndex)} cy={yTemp(t)} r="5" fill="#1565c0" stroke="#ffffff" strokeWidth="2" />
                )}
              </g>
            );
          })()}

          {/* X-axis time labels */}
          {slots.map((slot, i) => {
            const show = i === 0 || i === slots.length - 1 || i % xTickStep === 0;
            if (!show) return null;
            return (
              <text key={`lbl-${slot.time}-${i}`} className="axis-label" x={xAt(i)} y={pad.top + plotH + 20} textAnchor="middle">
                {slot.label}
              </text>
            );
          })}

          {/* Accessible hover/focus hit targets */}
          {slots.map((slot, i) => {
            const colW = slots.length > 1 ? plotW / (slots.length - 1) : plotW;
            return (
              <rect
                key={`hit-${slot.time}-${i}`}
                x={Math.max(pad.left, xAt(i) - colW / 2)}
                y={pad.top}
                width={colW}
                height={plotH}
                fill="transparent"
                tabIndex={0}
                role="button"
                aria-label={`${slot.label}: ${Number.isFinite(toTemp(slot.temp)) ? `${toTemp(slot.temp).toFixed(1)} degrees ${temperatureUnit.toUpperCase()}` : "temperature unavailable"}, rain chance ${finite(slot.prob, 0)} percent`}
                onMouseEnter={() => setActiveIndex(i)}
                onFocus={() => setActiveIndex(i)}
                onClick={() => setActiveIndex(i)}
              />
            );
          })}
        </svg>
      </div>

      {/* Live readout for hovered/focused hour (defaults to first hour) */}
      <div className="hourly-readout" aria-live="polite">
        <strong>{focused?.label}</strong>
        <span>
          {Number.isFinite(focusedTemp) ? `${focusedTemp.toFixed(1)}°${temperatureUnit.toUpperCase()}` : "Temp unavailable"}
        </span>
        <span className="rain-chip">
          <DropletIcon size={14} />
          Rain chance {finite(focused?.prob, 0)}%
        </span>
        <span className="muted">
          Precip {finite(focused?.mm, 1)} mm · Hover or focus the chart to inspect any hour
        </span>
      </div>
    </div>
  );
}

/* ============================================================
   Main WeatherGPT Dashboard
   ============================================================ */
export default function App() {
  const [initialOfflineWeather] = useState(readOfflineWeather);
  const [selected, setSelected] = useState(() => initialOfflineWeather?.selected || DEFAULT_LOCATION);
  const [weather, setWeather] = useState(() => markWeatherStale(initialOfflineWeather?.weather, initialOfflineWeather?.savedAt));
  const [search, setSearch] = useState(() => initialOfflineWeather?.selected?.name || "Mumbai");
  const [language, setLanguage] = useState("auto");
  const [chatInput, setChatInput] = useState("");
  const [messages, setMessages] = useState(() => readChatMessages(initialOfflineWeather?.selected || DEFAULT_LOCATION));
  const [busy, setBusy] = useState(false);
  const [mapBusy, setMapBusy] = useState(false);
  const [voiceState, setVoiceState] = useState("idle");
  const [error, setError] = useState("");
  const [riskWhy, setRiskWhy] = useState(false);
  const [history, setHistory] = useState(() => readStoredArray("weathergpt:recent"));
  const [recording, setRecording] = useState(false);
  const [temperatureUnit, setTemperatureUnit] = useState(() => localStorage.getItem("weathergpt:temperature-unit") || "c");
  const [windUnit, setWindUnit] = useState(() => localStorage.getItem("weathergpt:wind-unit") || "kmh");
  const [favorites, setFavorites] = useState(() => readStoredArray("weathergpt:favorites"));
  const [groundPin, setGroundPin] = useState(null);
  const [airQuality, setAirQuality] = useState(() => initialOfflineWeather?.airQuality || null);
  const [routeFrom, setRouteFrom] = useState("Mumbai");
  const [routeTo, setRouteTo] = useState("Pune");
  const [routeResult, setRouteResult] = useState(null);
  const [compareA, setCompareA] = useState("Mumbai");
  const [compareB, setCompareB] = useState("Lonavala");
  const [compareResult, setCompareResult] = useState(null);
  const [offlineWeather, setOfflineWeather] = useState(initialOfflineWeather);
  const [weatherRetryCity, setWeatherRetryCity] = useState("");
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [toolsTab, setToolsTab] = useState("commute");
  const [hourlyRange, setHourlyRange] = useState("12h");
  const [chatBusy, setChatBusy] = useState(false);
  const [voiceNote, setVoiceNote] = useState("");
  const [mobileChatOpen, setMobileChatOpen] = useState(false);

  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const audioRef = useRef(null);
  const audioUrlRef = useRef(null);
  const ttsAbortRef = useRef(null);
  const voiceRequestRef = useRef(0);
  const cacheRetryRef = useRef(new Set());
  const retryTimerRef = useRef(null);
  const chatEndRef = useRef(null);
  const chatInputRef = useRef(null);

  useEffect(() => () => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, chatBusy]);

  useEffect(() => {
    if (!mobileChatOpen) return undefined;
    chatInputRef.current?.focus();
    const onKeyDown = (event) => {
      if (event.key === "Escape") setMobileChatOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileChatOpen]);

  const center = useMemo(() => {
    const latitude = Number(selected.latitude);
    const longitude = Number(selected.longitude);
    return Number.isFinite(latitude) && Number.isFinite(longitude)
      ? [latitude, longitude]
      : [DEFAULT_LOCATION.latitude, DEFAULT_LOCATION.longitude];
  }, [selected.latitude, selected.longitude]);

  const rows = useMemo(() => rowsFrom(weather), [weather]);
  const slots12 = useMemo(() => hourlySlots(weather, 12), [weather]);
  const slots24 = useMemo(() => hourlySlots(weather, 24), [weather]);
  const current = weather?.forecast?.current;

  const applyWeather = useCallback((result, fallbackLocation = selected) => {
    if (!result) return;
    const location = result.location || fallbackLocation || DEFAULT_LOCATION;
    const normalized = { ...location, timezone: location.timezone || result?.forecast?.timezone || "Asia/Kolkata" };
    if (chatStorageKey(normalized) !== chatStorageKey(selected)) setMessages(readChatMessages(normalized));
    setWeather(result);
    setSelected(normalized);
    setSearch(location.name || fallbackLocation?.name || "");
    const key = displayName(normalized);
    setHistory((prev) => [key, ...prev.filter((x) => x !== key)].slice(0, 6));
    const cached = { weather: result, selected: normalized, savedAt: new Date().toISOString() };
    setOfflineWeather(cached);
    try {
      localStorage.setItem("weathergpt:offline-weather", JSON.stringify(cached));
    } catch {
      setError("Weather is available, but this device could not save an offline copy.");
    }
  }, [selected]);

  useEffect(() => {
    try {
      localStorage.setItem(chatStorageKey(selected), JSON.stringify(messages.slice(-60)));
    } catch {}
  }, [messages, selected]);

  useEffect(() => {
    try {
      localStorage.setItem("weathergpt:recent", JSON.stringify(history.slice(0, 6)));
      localStorage.setItem("weathergpt:favorites", JSON.stringify(favorites));
      localStorage.setItem("weathergpt:temperature-unit", temperatureUnit);
      localStorage.setItem("weathergpt:wind-unit", windUnit);
    } catch {}
  }, [history, favorites, temperatureUnit, windUnit]);

  const loadCity = useCallback(async (city) => {
    const value = String(city || "").trim();
    if (!value) return;
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setBusy(true);
    setWeatherLoading(true);
    setAirQuality(null);
    setSuggestionsOpen(false);
    setSuggestions([]);
    setError("");
    setWeatherRetryCity("");
    try {
      const [weatherResult, airResult] = await Promise.allSettled([cityWeather(value), cityAirQuality(value)]);
      let acceptedWeather = null;
      if (weatherResult.status === "fulfilled") {
        const result = weatherResult.value;
        const resultCity = String(result?.location?.name || value).toLowerCase();
        const alreadyHaveCity = resultCity === String(selected.name || "").toLowerCase() && hasCurrentObservation(weather);
        if (!(result?.source?.fallback && alreadyHaveCity)) {
          applyWeather(result);
          acceptedWeather = result;
        } else {
          acceptedWeather = weather;
        }
        if (result?.source?.fallback) {
          setError("Live weather is unavailable. Showing saved information while providers retry.");
          setWeatherRetryCity(value);
          const retryKey = value.toLowerCase();
          if (!cacheRetryRef.current.has(retryKey)) {
            cacheRetryRef.current.add(retryKey);
            retryTimerRef.current = window.setTimeout(() => {
              retryTimerRef.current = null;
              if (document.visibilityState === "visible") loadCity(value);
            }, 3500);
          }
        } else {
          cacheRetryRef.current.delete(value.toLowerCase());
          setError(result.status === "cached" ? "Showing the last saved forecast while live data refreshes." : "");
          setWeatherRetryCity(result.status === "cached" ? value : "");
        }
      } else {
        setError(weather ? `Live update unavailable. Showing saved forecast for ${displayName(selected)}.` : friendlyError(weatherResult.reason));
        setWeatherRetryCity(value);
      }

      if (airResult.status === "fulfilled") {
        const air = airResult.value;
        setAirQuality(air);
        if (acceptedWeather) {
          try {
            const saved = JSON.parse(localStorage.getItem("weathergpt:offline-weather") || "null");
            if (saved && String(saved.selected?.name || "").toLowerCase() === String((acceptedWeather.location || selected).name || "").toLowerCase()) {
              const updated = { ...saved, airQuality: air };
              localStorage.setItem("weathergpt:offline-weather", JSON.stringify(updated));
              setOfflineWeather(updated);
            }
          } catch {}
        }
      } else {
        setAirQuality({ available: false, current: null, status: "unavailable" });
      }
    } finally {
      setBusy(false);
      setWeatherLoading(false);
    }
  }, [applyWeather, selected, weather]);

  useEffect(() => {
    loadCity(selected.name || "Mumbai");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const query = search.trim();
    if (query.length < 2 || query.toLowerCase() === selected.name?.toLowerCase()) {
      setSuggestions([]);
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const requestTimeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const params = new URLSearchParams({ name: query, count: "5", language: "en", format: "json" });
        const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Location suggestions are temporarily unavailable.");
        const data = await response.json();
        setSuggestions(Array.isArray(data.results) ? data.results : []);
        setSuggestionsOpen(true);
      } catch (err) {
        if (err.name !== "AbortError") setSuggestions([]);
      } finally {
        clearTimeout(requestTimeout);
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search, selected.name]);

  async function selectMapLocation(latitude, longitude) {
    setMapBusy(true);
    setWeatherLoading(true);
    setAirQuality(null);
    setError("");
    setWeatherRetryCity("");
    try {
      const location = await reverseLookup(latitude, longitude);
      const [weatherResult, airResult] = await Promise.allSettled([
        coordinateWeather(latitude, longitude, "auto"),
        airQualityWeather(latitude, longitude, location.timezone || "auto"),
      ]);
      if (weatherResult.status === "fulfilled") applyWeather({ ...weatherResult.value, location: weatherResult.value.location || location }, location);
      else {
        setError(weather ? `Live update unavailable. Showing saved forecast for ${displayName(selected)}.` : friendlyError(weatherResult.reason));
        setWeatherRetryCity(displayName(location));
      }
      setAirQuality(airResult.status === "fulfilled" ? airResult.value : { available: false, current: null, status: "unavailable" });
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setMapBusy(false);
      setWeatherLoading(false);
    }
  }

  async function selectSuggestedLocation(item) {
    const latitude = Number(item?.latitude);
    const longitude = Number(item?.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      await loadCity(item?.name || "");
      return;
    }
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    const location = {
      name: item.name,
      admin1: item.admin1 || "",
      country: item.country || "",
      latitude,
      longitude,
      timezone: item.timezone || "auto",
    };
    setBusy(true);
    setWeatherLoading(true);
    setAirQuality(null);
    setSuggestionsOpen(false);
    setSuggestions([]);
    setError("");
    setWeatherRetryCity("");
    try {
      const [weatherResult, airResult] = await Promise.allSettled([
        coordinateWeather(latitude, longitude, location.timezone),
        airQualityWeather(latitude, longitude, location.timezone),
      ]);
      if (weatherResult.status === "fulfilled") applyWeather({ ...weatherResult.value, location }, location);
      else setError(weather ? `Live update unavailable. Showing saved forecast for ${displayName(selected)}.` : friendlyError(weatherResult.reason));
      setAirQuality(airResult.status === "fulfilled" ? airResult.value : { available: false, current: null, status: "unavailable" });
    } finally {
      setBusy(false);
      setWeatherLoading(false);
    }
  }

  function useMyLocation() {
    if (!navigator.geolocation) {
      setError("Geolocation is not supported by this browser.");
      return;
    }
    setMapBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        await selectMapLocation(position.coords.latitude, position.coords.longitude);
        setMapBusy(false);
      },
      () => {
        setMapBusy(false);
        setError("Location access was denied or unavailable.");
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 300000 }
    );
  }

  function toggleFavorite() {
    const key = displayName(selected);
    setFavorites((prev) => (prev.some((item) => item === key) ? prev.filter((item) => item !== key) : [key, ...prev].slice(0, 12)));
  }

  function addGroundTruthPin() {
    setGroundPin({ latitude: selected.latitude, longitude: selected.longitude, createdAt: new Date().toISOString() });
  }

  async function checkRoute() {
    if (!routeFrom.trim() || !routeTo.trim()) return;
    setBusy(true);
    setError("");
    try {
      const result = await checkRouteWeather(routeFrom, routeTo);
      setRouteResult({
        from: routeFrom,
        to: routeTo,
        max: result.rain_risk_percent,
        advice: result.advice,
        duration: result.duration_minutes,
        delay: result.traffic_delay_minutes,
        noTraffic: result.no_traffic_minutes,
      });
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  async function compareCities() {
    if (!compareA.trim() || !compareB.trim()) return;
    setBusy(true);
    setError("");
    try {
      const [a, b] = await Promise.all([cityWeather(compareA), cityWeather(compareB)]);
      const rawTempA = a.forecast?.current?.temperature_2m;
      const rawTempB = b.forecast?.current?.temperature_2m;
      const hasA = rawTempA !== null && rawTempA !== undefined && Number.isFinite(Number(rawTempA));
      const hasB = rawTempB !== null && rawTempB !== undefined && Number.isFinite(Number(rawTempB));
      if (!hasA || !hasB) {
        setCompareResult(null);
        setError(`Live comparison data is unavailable for ${!hasA ? compareA : compareB}. Please try again shortly.`);
        return;
      }
      const tempA = Number(rawTempA);
      const tempB = Number(rawTempB);
      const rainA = Number(a.forecast?.current?.precipitation || 0);
      const rainB = Number(b.forecast?.current?.precipitation || 0);
      setCompareResult({
        a: { name: a.location?.name || compareA, temp: tempA, rain: rainA },
        b: { name: b.location?.name || compareB, temp: tempB, rain: rainB },
        verdict:
          Math.abs(tempA - tempB) <= 2 && rainA === rainB
            ? `Both cities are similarly comfortable; ${tempA <= tempB ? compareA : compareB} is slightly milder.`
            : rainA < rainB
              ? `${compareA} has lower rain risk than ${compareB}.`
              : `${compareB} has lower rain risk than ${compareA}.`,
      });
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  async function speakCommuterBriefing() {
    if (!hasCurrentObservation(weather)) {
      await speakText(`Live weather data is unavailable for ${selected.name}. Please retry the forecast later.`);
      return;
    }
    const c = current || {};
    const rainChance = slots12[0]?.prob;
    const aqiNum = Number(aqiValue);
    const aqiSentence = Number.isFinite(aqiNum) && aqiNum >= 151
      ? `Air quality alert: AQI is ${Math.round(aqiNum)}, which is unhealthy. Limit outdoor exertion.`
      : Number.isFinite(aqiNum) && aqiNum >= 0
        ? `Air quality index is ${Math.round(aqiNum)}.`
        : "";
    const brief = `Good morning. ${selected.name} is ${formatTemperature(c.temperature_2m, temperatureUnit)} degrees ${temperatureUnit.toUpperCase()}, feels like ${formatTemperature(c.apparent_temperature, temperatureUnit)}. ${rainChance === null || rainChance === undefined ? "Rain probability is unavailable." : `Rain chance is ${finite(rainChance, 0)} percent.`} ${aqiSentence} ${Number(c.precipitation || 0) > 0 ? "Carry an umbrella." : "Check the hourly forecast before leaving."}`;
    await speakText(brief);
  }

  async function submitChat(e, messageOverride = null, shouldSpeak = false, fromVoice = false, isRetry = false) {
    e.preventDefault();
    const message = String(messageOverride ?? chatInput).trim();
    if (!message || busy) return;
    if (!isRetry) setMessages((items) => [...items, { role: "user", text: message }]);
    if (fromVoice) setChatInput(message);
    else if (!isRetry) setChatInput("");
    setBusy(true);
    setChatBusy(true);
    setError("");
    setVoiceState("thinking");
    try {
      const result = await chatWeather(message, language, selected?.name);
      const reply = result?.reply || "I couldn't get a weather answer right now.";
      setMessages((items) => [...items.filter((item) => !isRetry || item.retryText !== message), { role: "assistant", text: reply }]);
      if (result?.weather) applyWeather(result.weather, result.location || selected);
      else if (result?.location?.name) await loadCity(result.location.name);
      if (shouldSpeak) await speakText(reply);
    } catch (err) {
      const msg = friendlyError(err);
      setError(msg);
      setMessages((items) => [...items.filter((item) => !isRetry || item.retryText !== message), { role: "assistant", text: "WeatherGPT couldn't reach a response this time.", retryText: message }]);
    } finally {
      setBusy(false);
      setChatBusy(false);
      if (!shouldSpeak) setVoiceState("idle");
    }
  }

  async function startVoice() {
    if (recording || busy) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Browser microphone recording is not supported.");
      return;
    }
    try {
      stopSpeaking();
      setError("");
      setVoiceState("listening");
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const mimeCandidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/ogg"];
      const mime = mimeCandidates.find((item) => MediaRecorder.isTypeSupported(item)) || "";
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      const actualMime = recorder.mimeType || mime || "audio/webm";
      const chunks = [];
      mediaRecorderRef.current = recorder;
      chunksRef.current = chunks;
      setRecording(true);
      setVoiceNote("Recording started — speak now.");

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunks.push(event.data);
      };
      recorder.onerror = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (mediaRecorderRef.current === recorder) mediaRecorderRef.current = null;
        setRecording(false);
        setVoiceState("idle");
        setVoiceNote("");
        setError("Microphone recording failed.");
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        if (mediaRecorderRef.current === recorder) mediaRecorderRef.current = null;
        setRecording(false);
        if (!chunks.length) {
          setVoiceState("idle");
          setVoiceNote("");
          setError("No audio was captured. Check your microphone and try again.");
          return;
        }
        const blob = new Blob(chunks, { type: actualMime });
        if (blob.size < 1000) {
          setVoiceState("idle");
          setVoiceNote("");
          setError(`Audio file is too small (${blob.size} bytes). Check your microphone input.`);
          return;
        }
        setVoiceState("thinking");
        setVoiceNote(`Sending ${Math.round(blob.size / 1024)} KB audio to Sarvam...`);
        const form = new FormData();
        const extension = actualMime.includes("ogg") ? "ogg" : actualMime.includes("mp4") ? "m4a" : "webm";
        form.append("audio", blob, `weather-gpt.${extension}`);
        form.append("language", language || "auto");
        try {
          const result = await jsonFetch("/api/voice/transcribe", {
            method: "POST",
            body: form,
            timeoutMs: VOICE_TIMEOUT_MS,
          });
          const transcript = String(result?.transcript || "").trim();
          if (!transcript) throw new Error("Sarvam returned an empty transcript.");
          setChatInput(transcript);
          setVoiceNote(`Heard: ${transcript}`);
          await submitChat({ preventDefault() {} }, transcript, true, true);
        } catch (err) {
          setVoiceState("idle");
          setVoiceNote("");
          setError(`Voice transcription error: ${err?.message || "Unknown error"}`);
        }
      };
      recorder.start(250);
    } catch (err) {
      setRecording(false);
      setVoiceState("idle");
      setVoiceNote("");
      setError(
        err?.name === "NotAllowedError"
          ? "Microphone permission denied."
          : err?.name === "NotFoundError"
            ? "No microphone found."
            : `Microphone error: ${err?.message || "Unknown error"}`
      );
    }
  }

  function stopVoice() {
    const recorder = mediaRecorderRef.current;
    if (!recorder) return;
    try {
      if (recorder.state === "recording" || recorder.state === "paused") {
        try { recorder.requestData(); } catch {}
        recorder.stop();
      }
    } catch (e) {
      setRecording(false);
      setVoiceState("idle");
      setError(`Unable to stop microphone: ${e?.message || "unknown error"}`);
    }
  }

  function stopSpeaking() {
    voiceRequestRef.current += 1;
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch {}
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setVoiceState(recording ? "listening" : "idle");
  }

  async function speakText(value) {
    stopSpeaking();
    const id = ++voiceRequestRef.current;
    try {
      setVoiceState("speaking");
      const controller = new AbortController();
      ttsAbortRef.current = controller;
      const response = await fetch(`${API_ROOT}/api/voice/speak`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: value, language }),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Voice playback unavailable");
      if (id !== voiceRequestRef.current) return;
      const bytes = Uint8Array.from(atob(data.audio_base64), (c) => c.charCodeAt(0));
      const blob = new Blob([bytes], { type: data.mime_type || "audio/wav" });
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      await new Promise((resolve, reject) => {
        audio.onended = () => {
          if (id === voiceRequestRef.current) {
            URL.revokeObjectURL(url);
            audioUrlRef.current = null;
            audioRef.current = null;
            setVoiceState("idle");
          }
          resolve();
        };
        audio.onerror = () => {
          if (id === voiceRequestRef.current) {
            URL.revokeObjectURL(url);
            audioUrlRef.current = null;
            audioRef.current = null;
            setVoiceState("idle");
            setError("Voice playback could not be completed.");
          }
          resolve();
        };
        audio.play().catch(reject);
      });
    } catch (e) {
      if (id === voiceRequestRef.current) {
        if (audioUrlRef.current) {
          URL.revokeObjectURL(audioUrlRef.current);
          audioUrlRef.current = null;
        }
        audioRef.current = null;
        setVoiceState("idle");
      }
      if (e.name !== "AbortError") setError(friendlyError(e));
    }
  }

  function quickAsk(question) {
    setChatInput(question);
    chatInputRef.current?.focus();
  }

  const aqiCurrent = airQuality?.available ? airQuality.current : null;
  const aqiValue = aqiCurrent?.aqi ?? aqiCurrent?.us_aqi;
  const aqiLabel = aqiCurrent?.aqi_label || "US AQI";
  const pm25Value = aqiCurrent?.pm2_5;
  const airInfo = aqiAdvice(aqiValue);
  const aqiSource = airQualitySourceInfo(airQuality);
  const combinedRisk = computeCombinedRisk(weather, aqiValue);

  const cachedAge = weather?.source?.fallback
    ? "Age unknown"
    : relativeAge(weather?.updatedAt || offlineWeather?.savedAt || weather?.source?.last_updated);
  const isWeatherCached = Boolean(weather?.source?.fallback || weather?.status === "cached" || weather?.source?.stale);
  const weatherBadge = weather?.source?.fallback
    ? "Saved · Live unavailable"
    : isWeatherCached
      ? `Cached · ${cachedAge}`
      : weather?.source?.provider
        ? "Live"
        : "Ready";

  const weatherUpdatedText = weather?.source?.fallback
    ? "Live observation unavailable"
    : weather?.source?.last_updated
      ? `${updatedLabel(weather.source.last_updated)} (${relativeAge(weather.source.last_updated)})`
      : "Update time unavailable";

  const localAdvice = hyperlocalAdvice(selected, slots12, aqiValue);
  const bestWindow = bestOutdoorWindow(slots12, weather?.forecast?.timezone || selected.timezone, aqiValue);
  const laundryText = laundryAdvice(slots12, aqiValue);
  const outfitText = outfitAdvice(weather, aqiValue);
  const runningText = runningAdvice(weather, aqiValue);
  const lastAssistantReply = [...messages].reverse().find((item) => item.role === "assistant" && !item.retryText)?.text || "";

  const forecastCount = rows.length;
  const forecastHeading = forecastCount ? `${forecastCount}-day forecast` : "Multi-day forecast";

  const weekTemps = rows.flatMap((row) => [row.min, row.max]).filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number);
  const weekMin = weekTemps.length ? Math.min(...weekTemps) : 0;
  const weekMax = weekTemps.length ? Math.max(...weekTemps) : 1;
  const weekRange = Math.max(1, weekMax - weekMin);
  const currentTemperature = current?.temperature_2m === null || current?.temperature_2m === undefined ? NaN : Number(current.temperature_2m);
  const currentTemperaturePosition = Number.isFinite(currentTemperature)
    ? Math.max(0, Math.min(100, ((currentTemperature - weekMin) / weekRange) * 100))
    : null;

  const theme = weatherTheme(weather);
  const hazyAqi = Number.isFinite(Number(aqiValue)) && Number(aqiValue) >= 151;
  const weatherHighAlerts = (weather?.risk?.risks || []).filter((item) => item.severity === "high" || item.severity === "severe");
  const isFavorited = favorites.some((item) => item === displayName(selected));

  const riskCardTone =
    combinedRisk.severity === "severe"
      ? "is-severe"
      : combinedRisk.severity === "high"
        ? "is-high"
        : combinedRisk.severity === "moderate"
          ? "is-moderate"
          : combinedRisk.available
            ? ""
            : "is-unavailable";

  const aqiCardTone = !airInfo
    ? "is-unavailable"
    : airInfo.level === "severe"
      ? "is-severe"
      : airInfo.level === "high"
        ? "is-high"
        : airInfo.level === "moderate"
          ? "is-moderate"
          : "";

  const pressureVal = Number(current?.pressure_msl);
  const hasPressure = Number.isFinite(pressureVal) && pressureVal > 0;

  return (
    <div className={`app theme-${theme}${hazyAqi ? " aqi-hazy" : ""}`}>
      <header className="topbar">
        <a
          className="brand"
          href="#top"
          aria-label="WeatherGPT home"
          onClick={(event) => event.preventDefault()}
        >
          <span className="brand-mark" aria-hidden="true">W</span>
          <span className="brand-title">
            WeatherGPT<span className="brand-badge">Beta</span>
          </span>
        </a>

        <div className="nav-search">
          <form
            className="searchbar"
            onSubmit={(event) => {
              event.preventDefault();
              loadCity(search);
            }}
            role="search"
          >
            <div className="search-input-wrap">
              <span className="search-icon"><SearchIcon /></span>
              <input
                className="text-input"
                value={search}
                onFocus={() => suggestions.length && setSuggestionsOpen(true)}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setSuggestionsOpen(true);
                }}
                placeholder="Search city…"
                aria-label="Search a city"
                autoComplete="off"
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Loading" : "Search"}
            </button>
          </form>

          {suggestionsOpen && suggestions.length > 0 && (
            <div className="suggestions" role="listbox" aria-label="City suggestions">
              {suggestions.map((item, index) => (
                <button
                  type="button"
                  role="option"
                  aria-selected="false"
                  key={`${item.id || item.name}-${index}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => selectSuggestedLocation(item)}
                >
                  <strong>{item.name}</strong>
                  <span>{[item.admin1, item.country].filter(Boolean).join(", ")}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="nav-controls">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={useMyLocation}
            disabled={mapBusy}
            aria-label="Use my current location"
          >
            <span aria-hidden="true">⌖</span>
            <span className="location-label">My location</span>
          </button>

          <div className="segmented" role="group" aria-label="Temperature unit">
            <button
              type="button"
              className={`btn btn-ghost ${temperatureUnit === "c" ? "is-active" : ""}`}
              aria-pressed={temperatureUnit === "c"}
              aria-label="Show temperature in Celsius"
              onClick={() => setTemperatureUnit("c")}
            >
              °C
            </button>
            <button
              type="button"
              className={`btn btn-ghost ${temperatureUnit === "f" ? "is-active" : ""}`}
              aria-pressed={temperatureUnit === "f"}
              aria-label="Show temperature in Fahrenheit"
              onClick={() => setTemperatureUnit("f")}
            >
              °F
            </button>
          </div>

          <div className="segmented" role="group" aria-label="Wind speed unit">
            <button
              type="button"
              className={`btn btn-ghost ${windUnit === "kmh" ? "is-active" : ""}`}
              aria-pressed={windUnit === "kmh"}
              aria-label="Show wind speed in kilometers per hour"
              onClick={() => setWindUnit("kmh")}
            >
              km/h
            </button>
            <button
              type="button"
              className={`btn btn-ghost ${windUnit === "mph" ? "is-active" : ""}`}
              aria-pressed={windUnit === "mph"}
              aria-label="Show wind speed in miles per hour"
              onClick={() => setWindUnit("mph")}
            >
              mph
            </button>
          </div>

          <select
            className="select-input"
            value={language}
            onChange={(event) => setLanguage(event.target.value)}
            aria-label="Chat language"
          >
            <option value="auto">Auto</option>
            <option value="en">EN</option>
            <option value="hi">HI</option>
            <option value="mr">MR</option>
          </select>
        </div>
      </header>

      <main className="shell" id="top">
        {error && (
          <div className="error-banner" role="alert">
            <div className="error-banner-text">
              <strong>Notice: </strong>{error}
            </div>
            <div className="error-banner-actions">
              {weatherRetryCity && (
                <button type="button" className="btn btn-secondary" onClick={() => loadCity(weatherRetryCity)} disabled={busy}>
                  Retry
                </button>
              )}
              <button type="button" className="btn btn-ghost" onClick={() => setError("")} aria-label="Dismiss message">
                Dismiss
              </button>
            </div>
          </div>
        )}

        <div className="dashboard-grid">
          {/* 8-Column Main Content */}
          <div className="main-column">
            {/* 1. Current weather and alerts */}
            <section className="card card-primary" aria-labelledby="current-heading">
              <div className="current-header">
                <div>
                  <span className="section-label">Current weather</span>
                  <h1 className="location-title" id="current-heading">{displayName(selected)}</h1>
                </div>
                <div className="current-actions">
                  <span className={`status-pill ${isWeatherCached ? "is-cached" : ""}`}>{weatherBadge}</span>
                  <button
                    type="button"
                    className={`btn btn-secondary btn-icon ${isFavorited ? "is-active" : ""}`}
                    onClick={toggleFavorite}
                    aria-label={isFavorited ? `Remove ${displayName(selected)} from favorites` : `Save ${displayName(selected)} as favorite`}
                    aria-pressed={isFavorited}
                  >
                    {isFavorited ? "★" : "☆"}
                  </button>
                </div>
              </div>

              {/* Prominent Health & Weather Alerts */}
              {(airInfo?.warning || weatherHighAlerts.length > 0) && (
                <div className="health-alerts" role="alert" aria-live="polite">
                  {airInfo?.warning && (
                    <div className={`alert-callout ${airInfo.level === "severe" ? "is-severe" : ""}`}>
                      <span className="alert-callout-icon"><AlertIcon /></span>
                      <div className="alert-callout-body">
                        <strong>
                          Health alert: {airInfo.label} air quality (AQI {finite(aqiValue, 0)})
                        </strong>
                        <p>{airInfo.shortAdvice}</p>
                      </div>
                    </div>
                  )}
                  {weatherHighAlerts.map((item, idx) => (
                    <div className="alert-callout" key={`${item.type}-${idx}`}>
                      <span className="alert-callout-icon"><AlertIcon /></span>
                      <div className="alert-callout-body">
                        <strong>Weather alert: {text(item.type)}</strong>
                        <p>Severity: {text(item.severity)}. Check hourly outlook and plan travel cautiously.</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {weatherLoading && !weather ? (
                <div className="skeleton-stack" aria-label="Loading current weather">
                  <div className="skeleton skeleton-hero" />
                  <div className="skeleton skeleton-row" />
                </div>
              ) : current ? (
                <>
                  <div className="hero-grid">
                    <div className="temp-hero">
                      <span className="weather-glyph" aria-hidden="true">
                        {iconFor(current.condition_text || weatherLabel(current.weather_code))}
                      </span>
                      <div className="current-temp">
                        {formatTemperature(current.temperature_2m, temperatureUnit)}
                        <span>°{temperatureUnit.toUpperCase()}</span>
                      </div>
                      <div className="condition-meta">
                        <strong>{text(current.condition_text, weatherLabel(current.weather_code))}</strong>
                        <span>Feels like {formatTemperature(current.apparent_temperature, temperatureUnit)}°{temperatureUnit.toUpperCase()}</span>
                      </div>
                    </div>

                    <div className="summary-badges">
                      <button
                        type="button"
                        className={`summary-card ${riskCardTone}`}
                        onClick={() => setRiskWhy((v) => !v)}
                        aria-expanded={riskWhy}
                        aria-label={combinedRisk.available ? `Smart risk ${combinedRisk.score} out of 100, ${combinedRisk.severity}. Toggle breakdown.` : "Smart risk unavailable"}
                      >
                        <span className="summary-label">Smart risk</span>
                        <span className="summary-value">
                          {combinedRisk.available ? combinedRisk.score : "N/A"}
                          {combinedRisk.available && <small>/100</small>}
                        </span>
                        <span className="summary-sub">
                          {combinedRisk.available ? `${combinedRisk.severity.charAt(0).toUpperCase()}${combinedRisk.severity.slice(1)} · ${riskWhy ? "Hide details" : "Why?"}` : "No live reading"}
                        </span>
                      </button>

                      <div className={`summary-card static ${aqiCardTone}`}>
                        <span className="summary-label">Air quality</span>
                        {airInfo ? (
                          <>
                            <span className="summary-value">
                              {finite(aqiValue, 0)}
                              <small>{aqiLabel}</small>
                            </span>
                            <span className="summary-sub">
                              {airInfo.label} · PM2.5 {finite(pm25Value, 1)}{" "}
                              <span className="unit-literal">µg/m³</span>
                            </span>
                          </>
                        ) : (
                          <>
                            <span className="summary-value">—</span>
                            <span className="summary-sub">Air quality unavailable</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {riskWhy && (
                    <div className="risk-breakdown">
                      <strong>Risk drivers (weather + air quality):</strong>
                      {combinedRisk.risks.length ? (
                        <ul>
                          {combinedRisk.risks.map((item, idx) => (
                            <li key={`${item.type}-${idx}`}>
                              {text(item.type)} — {text(item.severity)} (score {finite(item.score, 0)})
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="muted" style={{ marginTop: 4 }}>
                          {combinedRisk.available ? "No elevated weather or air-quality risks detected." : "Risk details appear once live data loads."}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="kpi-strip">
                    <div className="kpi-tile">
                      <span className="kpi-label">Humidity</span>
                      <strong className="kpi-value">{finite(current.relative_humidity_2m, 0)}<small>%</small></strong>
                    </div>
                    <div className="kpi-tile">
                      <span className="kpi-label">Wind</span>
                      <strong className="kpi-value">{formatWind(current.wind_speed_10m, windUnit)}<small>{windUnitLabel(windUnit)}</small></strong>
                    </div>
                    <div className="kpi-tile">
                      <span className="kpi-label">Rain</span>
                      <strong className="kpi-value">{finite(current.precipitation)}<small>mm</small></strong>
                    </div>
                    <div className={`kpi-tile ${hasPressure ? "" : "is-unavailable"}`}>
                      <span className="kpi-label">Pressure</span>
                      <strong className="kpi-value">
                        {hasPressure ? finite(pressureVal, 0) : "N/A"}
                        {hasPressure && <small>hPa</small>}
                      </strong>
                    </div>
                  </div>

                  <div className="source-strip">
                    <div className="source-item">
                      <strong>Weather source: {sourceLabel(weather?.source)}</strong>
                      <span>{weatherUpdatedText}</span>
                    </div>
                    <div className="source-item">
                      <strong>Air quality source: {aqiSource.label}</strong>
                      <span>{aqiSource.updated}</span>
                    </div>
                  </div>
                </>
              ) : (
                <div className="empty-state">Current weather is unavailable. Search another city or retry.</div>
              )}
            </section>

            {/* 2. Hourly (merged 12h / 24h chart) */}
            <section className="card card-secondary" aria-labelledby="hourly-heading">
              <div className="section-heading">
                <div>
                  <span className="section-label">Hourly outlook</span>
                  <h2 className="section-title" id="hourly-heading">Temperature & rain chance</h2>
                </div>
                <div className="hourly-controls">
                  <div className="segmented" role="group" aria-label="Hourly forecast range">
                    <button
                      type="button"
                      className={`btn btn-ghost ${hourlyRange === "12h" ? "is-active" : ""}`}
                      aria-pressed={hourlyRange === "12h"}
                      onClick={() => setHourlyRange("12h")}
                    >
                      12h
                    </button>
                    <button
                      type="button"
                      className={`btn btn-ghost ${hourlyRange === "24h" ? "is-active" : ""}`}
                      aria-pressed={hourlyRange === "24h"}
                      onClick={() => setHourlyRange("24h")}
                    >
                      24h
                    </button>
                  </div>
                </div>
              </div>
              <HourlyChart
                weather={weather}
                slots12={slots12}
                slots24={slots24}
                range={hourlyRange}
                onRangeChange={setHourlyRange}
                temperatureUnit={temperatureUnit}
                loading={weatherLoading && !weather}
              />
            </section>

            {/* 3. Daily forecast (titled by actual count returned) */}
            <section className="card card-secondary" aria-labelledby="daily-heading">
              <div className="section-heading">
                <div>
                  <span className="section-label">Daily outlook</span>
                  <h2 className="section-title" id="daily-heading">{forecastHeading}</h2>
                </div>
                <span className="muted">{selected.name}</span>
              </div>

              {weatherLoading && !weather ? (
                <div className="skeleton-stack" aria-label="Loading daily forecast">
                  {[0, 1, 2, 3, 4].map((k) => <div className="skeleton skeleton-row" key={k} />)}
                </div>
              ) : weather?.source?.fallback ? (
                <div className="empty-state">Daily forecast is unavailable while weather providers reconnect.</div>
              ) : rows.length ? (
                <div className="forecast-list">
                  {rows.map((row, index) => {
                    const low = Number(row.min);
                    const high = Number(row.max);
                    const rainPct = Number.isFinite(Number(row.rain)) ? Math.max(0, Math.min(100, Number(row.rain))) : null;
                    const left = Number.isFinite(low) ? Math.max(0, ((low - weekMin) / weekRange) * 100) : 0;
                    const width = Number.isFinite(high) && Number.isFinite(low) ? Math.max(6, ((high - low) / weekRange) * 100) : 0;
                    return (
                      <div className={`forecast-row ${index === 0 ? "is-today" : ""}`} key={row.date}>
                        <span className="forecast-day">{dateLabel(row.date, index)}</span>
                        <span className="forecast-icon" role="img" aria-label={text(row.condition)}>{iconFor(row.condition)}</span>
                        <span className="rain-meter" aria-label={rainPct !== null ? `Rain chance ${Math.round(rainPct)} percent` : "Rain chance unavailable"}>
                          <span className="rain-droplet"><DropletIcon size={14} /></span>
                          <span className="rain-mini-track" aria-hidden="true">
                            <i style={{ width: `${rainPct ?? 0}%` }} />
                          </span>
                          <span>{rainPct !== null ? `${Math.round(rainPct)}%` : "—"}</span>
                        </span>
                        <span className="forecast-low">{formatTemperature(row.min, temperatureUnit)}°</span>
                        <div className="range-track" aria-label={`Range ${finite(row.min)} to ${finite(row.max)} degrees`}>
                          <i style={{ left: `${left}%`, width: `${width}%` }} />
                          {index === 0 && currentTemperaturePosition !== null && (
                            <em className="today-temp-dot" style={{ left: `${currentTemperaturePosition}%` }} title={`Current ${formatTemperature(current?.temperature_2m, temperatureUnit)}°`} />
                          )}
                        </div>
                        <span className="forecast-high">{formatTemperature(row.max, temperatureUnit)}°</span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="empty-state">Daily forecast data is unavailable.</div>
              )}
            </section>

            {/* 4. Local insight and map */}
            <div className="insight-map-grid">
              <section className="card card-secondary" aria-labelledby="insight-heading">
                <div className="section-heading">
                  <div>
                    <span className="section-label">Local insight</span>
                    <h2 className="section-title" id="insight-heading">{localAdvice.label}</h2>
                  </div>
                </div>
                <p className="context-copy">{localAdvice.advice}</p>

                <div className="advice-list">
                  <div className={`advice-item ${hazyAqi ? "is-warning" : ""}`}>
                    <span className="advice-label">Running</span>
                    <span className="advice-text">{runningText}</span>
                  </div>
                  <div className={`advice-item ${hazyAqi ? "is-warning" : ""}`}>
                    <span className="advice-label">Outfit</span>
                    <span className="advice-text">{outfitText}</span>
                  </div>
                  <div className="advice-item">
                    <span className="advice-label">Laundry</span>
                    <span className="advice-text">{laundryText}</span>
                  </div>
                  <div className={`advice-item ${hazyAqi ? "is-warning" : ""}`}>
                    <span className="advice-label">Best 2-hour window</span>
                    <span className="advice-text">{bestWindow}</span>
                  </div>
                </div>

                <div className="insight-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={speakCommuterBriefing}
                    disabled={!weather || voiceState === "speaking"}
                  >
                    {voiceState === "speaking" ? "Playing briefing…" : "Play 15-sec briefing"}
                  </button>
                </div>
              </section>

              <section className="card card-secondary map-card" aria-labelledby="map-heading">
                <div className="section-heading">
                  <div>
                    <span className="section-label">Explore</span>
                    <h2 className="section-title" id="map-heading">Location map</h2>
                  </div>
                  <span className="muted">Click map to select</span>
                </div>

                <div className="map-wrap">
                  <MapContainer center={center} zoom={11} scrollWheelZoom className="map">
                    <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
                    <MapUpdater center={center} />
                    <MapClick onSelect={selectMapLocation} />
                    <CircleMarker center={center} radius={9} pathOptions={{ color: "#1565c0", fillColor: "#4fa3f7", fillOpacity: 0.9, weight: 3 }} />
                    {groundPin && (
                      <CircleMarker center={[groundPin.latitude, groundPin.longitude]} radius={8} pathOptions={{ color: "#a15800", fillColor: "#f7b731", fillOpacity: 0.95, weight: 3 }} />
                    )}
                  </MapContainer>
                  {mapBusy && <div className="map-loading" role="status">Finding weather…</div>}
                  <div className="map-overlay">
                    <strong>{displayName(selected)}</strong>
                    <small>{finite(selected.latitude, 4)}, {finite(selected.longitude, 4)}</small>
                  </div>
                </div>

                <div className="map-footer">
                  <span className="map-recent">
                    {history.length ? `Recent: ${history.slice(0, 2).join(" · ")}` : "Recent locations appear here"}
                  </span>
                  <button type="button" className="btn btn-secondary" onClick={addGroundTruthPin}>
                    <DropletIcon size={14} />
                    Report rain
                  </button>
                </div>
              </section>
            </div>

            {/* 5. Weather tools */}
            <section className="card card-secondary" aria-labelledby="tools-heading">
              <div className="section-heading">
                <div>
                  <span className="section-label">Plan ahead</span>
                  <h2 className="section-title" id="tools-heading">Weather tools</h2>
                </div>
                <div className="tool-tabs" role="tablist" aria-label="Weather tools">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={toolsTab === "commute"}
                    className={`btn btn-ghost ${toolsTab === "commute" ? "is-active" : ""}`}
                    onClick={() => setToolsTab("commute")}
                  >
                    Commute & route
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={toolsTab === "compare"}
                    className={`btn btn-ghost ${toolsTab === "compare" ? "is-active" : ""}`}
                    onClick={() => setToolsTab("compare")}
                  >
                    Trip comparison
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={toolsTab === "offline"}
                    className={`btn btn-ghost ${toolsTab === "offline" ? "is-active" : ""}`}
                    onClick={() => setToolsTab("offline")}
                  >
                    Saved offline
                  </button>
                </div>
              </div>

              {toolsTab === "commute" ? (
                <div>
                  <div className="tool-form">
                    <input className="text-input" value={routeFrom} onChange={(e) => setRouteFrom(e.target.value)} aria-label="Route origin" placeholder="Origin" />
                    <span className="tool-sep" aria-hidden="true">→</span>
                    <input className="text-input" value={routeTo} onChange={(e) => setRouteTo(e.target.value)} aria-label="Route destination" placeholder="Destination" />
                    <button type="button" className="btn btn-primary" onClick={checkRoute} disabled={busy || !routeFrom.trim() || !routeTo.trim()}>
                      Check route
                    </button>
                  </div>
                  {routeResult ? (
                    <div className="tool-result">
                      <strong>
                        {routeResult.from} → {routeResult.to}: {routeResult.duration ? `${routeResult.duration} min` : "Duration unavailable"}
                      </strong>
                      <p>
                        {routeResult.delay ? `Traffic delay: ${routeResult.delay} min · ` : ""}
                        Rain risk: {routeResult.max}%
                      </p>
                      <p>{routeResult.advice}</p>
                    </div>
                  ) : (
                    <div className="empty-state" style={{ marginTop: 16, minHeight: 80 }}>
                      Enter origin and destination to check travel time, traffic delay, and rain risk.
                    </div>
                  )}
                </div>
              ) : toolsTab === "compare" ? (
                <div>
                  <div className="tool-form">
                    <input className="text-input" value={compareA} onChange={(e) => setCompareA(e.target.value)} aria-label="First city" placeholder="First city" />
                    <span className="tool-sep" aria-hidden="true">vs</span>
                    <input className="text-input" value={compareB} onChange={(e) => setCompareB(e.target.value)} aria-label="Second city" placeholder="Second city" />
                    <button type="button" className="btn btn-primary" onClick={compareCities} disabled={busy || !compareA.trim() || !compareB.trim()}>
                      Compare
                    </button>
                  </div>
                  {compareResult ? (
                    <div className="comparison-grid">
                      <div className="comparison-tile">
                        <strong>{compareResult.a.name}</strong>
                        <span className="comparison-temp">{formatTemperature(compareResult.a.temp, temperatureUnit)}°{temperatureUnit.toUpperCase()}</span>
                        <small>Current rain: {finite(compareResult.a.rain)} mm</small>
                      </div>
                      <div className="comparison-tile">
                        <strong>{compareResult.b.name}</strong>
                        <span className="comparison-temp">{formatTemperature(compareResult.b.temp, temperatureUnit)}°{temperatureUnit.toUpperCase()}</span>
                        <small>Current rain: {finite(compareResult.b.rain)} mm</small>
                      </div>
                      <p className="comparison-verdict">{compareResult.verdict}</p>
                    </div>
                  ) : (
                    <div className="empty-state" style={{ marginTop: 16, minHeight: 80 }}>
                      Compare two cities side by side for temperature and rainfall.
                    </div>
                  )}
                </div>
              ) : (
                <div className="offline-box">
                  <strong>{offlineWeather?.selected?.name || "No saved forecast yet"}</strong>
                  {offlineWeather?.weather ? (
                    <>
                      <p>
                        {formatTemperature(offlineWeather.weather.forecast?.current?.temperature_2m, temperatureUnit)}°{temperatureUnit.toUpperCase()} · {text(offlineWeather.weather.forecast?.current?.condition_text)}
                      </p>
                      <p className="muted">
                        Saved {offlineWeather.savedAt ? new Date(offlineWeather.savedAt).toLocaleString() : "previously"}
                      </p>
                    </>
                  ) : (
                    <p>Your latest forecast is stored automatically on this device after it loads.</p>
                  )}
                  {lastAssistantReply && (
                    <p style={{ marginTop: 12 }}>
                      <strong>Last weather advice: </strong>{lastAssistantReply}
                    </p>
                  )}
                </div>
              )}
            </section>
          </div>

          {/* 4-Column Sticky AI Panel (Drawer on mobile/tablet) */}
          <div
            className={`ai-column ${mobileChatOpen ? "is-open" : ""}`}
            role={mobileChatOpen ? "dialog" : undefined}
            aria-modal={mobileChatOpen ? "true" : undefined}
            aria-label="WeatherGPT AI assistant"
          >
            {mobileChatOpen && (
              <button
                type="button"
                className="chat-backdrop"
                aria-label="Close AI chat"
                onClick={() => setMobileChatOpen(false)}
              />
            )}
            <aside className="card card-primary ai-panel">
              <div className="ai-header">
                <div className="ai-identity">
                  <div className="assistant-avatar" aria-hidden="true"><SparkleIcon /></div>
                  <div>
                    <h2 className="section-title">WeatherGPT AI</h2>
                    <span className={`voice-status ${voiceState}`}>
                      {voiceState === "listening" ? "Listening" : voiceState === "thinking" ? "Thinking" : voiceState === "speaking" ? "Speaking" : "Ready to help"}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-icon ai-close-btn"
                  aria-label="Close AI chat"
                  onClick={() => setMobileChatOpen(false)}
                >
                  ✕
                </button>
              </div>

              <p className="ai-intro">Ask about {selected.name}, air quality, rain, travel, or what to wear.</p>

              <div className="quick-row">
                {["Should I carry an umbrella?", "Can I go running?", "Is it safe to travel?", "Best time to go outside?"].map((question) => (
                  <button
                    type="button"
                    className="btn btn-secondary quick-chip"
                    key={question}
                    onClick={() => quickAsk(question)}
                  >
                    {question}
                  </button>
                ))}
              </div>

              <div className="chat-log" aria-live="polite">
                {messages.length === 0 && (
                  <div className="chat-empty">Your weather assistant is ready. Ask a question to get started.</div>
                )}
                {messages.map((message, index) => (
                  <div className={`chat-message ${message.role}`} key={`${message.role}-${index}`}>
                    <div className="chat-bubble">
                      <div>{message.text}</div>
                      {message.role === "assistant" && (
                        <div className="chat-bubble-actions">
                          <button
                            type="button"
                            className="btn btn-ghost"
                            onClick={() => (voiceState === "speaking" ? stopSpeaking() : speakText(message.text))}
                            aria-label={voiceState === "speaking" ? "Stop reading answer aloud" : "Read answer aloud"}
                          >
                            {voiceState === "speaking" ? "Stop" : "Speak"}
                          </button>
                        </div>
                      )}
                    </div>
                    {message.retryText && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={busy}
                        onClick={(event) => submitChat(event, message.retryText, false, false, true)}
                      >
                        Retry
                      </button>
                    )}
                  </div>
                ))}
                {chatBusy && (
                  <div className="chat-message assistant">
                    <div className="chat-bubble typing">Checking the latest weather and air quality…</div>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>

              <div className="ai-footer">
                <div className="voice-hint" aria-live="polite">
                  {voiceNote || (recording ? "Tap stop when finished speaking." : "Speak in English, Hindi, Marathi or Hinglish.")}
                </div>
                <form className="chat-form" onSubmit={submitChat}>
                  <button
                    type="button"
                    className={`btn btn-icon mic-btn ${recording ? "btn-danger is-recording" : "btn-secondary"}`}
                    onClick={recording ? stopVoice : startVoice}
                    disabled={busy}
                    aria-label={recording ? "Stop voice recording" : "Start voice recording"}
                  >
                    {recording ? "■" : "🎙"}
                  </button>
                  <input
                    ref={chatInputRef}
                    className="text-input"
                    value={chatInput}
                    onChange={(event) => setChatInput(event.target.value)}
                    placeholder={`Ask about ${selected.name}…`}
                    aria-label="Ask WeatherGPT AI"
                    disabled={busy}
                  />
                  <button type="submit" className="btn btn-primary" disabled={busy || !chatInput.trim()}>
                    Send
                  </button>
                </form>
              </div>
            </aside>
          </div>
        </div>
      </main>

      <footer className="dashboard-footer">
        Weather and air-quality readings may vary by provider and local station coverage.
      </footer>

      {/* Mobile / Tablet Floating AI Chat Button */}
      <button
        type="button"
        className="btn btn-primary chat-fab"
        onClick={() => setMobileChatOpen(true)}
        aria-label="Open WeatherGPT AI chat"
        aria-expanded={mobileChatOpen}
      >
        <SparkleIcon />
        <span>Ask AI</span>
      </button>
    </div>
  );
}
