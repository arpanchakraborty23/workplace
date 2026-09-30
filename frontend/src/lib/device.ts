const API = (import.meta.env.VITE_API_URL as string) || "http://localhost:8000";
const DEVICE_KEY = "mk_device_id";

function headers(extra: Record<string, string> = {}): Record<string, string> {
  const t = localStorage.getItem("mk_token");
  return {
    "Content-Type": "application/json",
    ...(t ? { Authorization: `Bearer ${t}` } : {}),
    ...(getDeviceId() ? { "X-Device-Id": getDeviceId() } : {}),
    ...extra,
  };
}

export function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return `dev-${Date.now()}`;
  }
}

export function getDeviceName(): string {
  try {
    const ua = navigator.userAgent || "";
    const browser = /Edg\//.test(ua)
      ? "Edge"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Firefox\//.test(ua)
          ? "Firefox"
          : /Safari\//.test(ua)
            ? "Safari"
            : "Browser";
    const os = /Windows/.test(ua)
      ? "Windows"
      : /Macintosh/.test(ua)
        ? "macOS"
        : /Android/.test(ua)
          ? "Android"
          : /iPhone|iPad/.test(ua)
            ? "iOS"
            : /Linux/.test(ua)
              ? "Linux"
              : "Device";
    return `${browser} on ${os}`;
  } catch {
    return "Unknown device";
  }
}

export function getPlatform(): string {
  try {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    return nav.userAgentData?.platform || navigator.platform || "web";
  } catch {
    return "web";
  }
}

export interface DeviceSession {
  id: string;
  user_id: string;
  device_id: string;
  device_name: string | null;
  platform: string | null;
  user_agent: string | null;
  ip_address: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracy_m: number | null;
  location_label: string | null;
  location_updated_at: string | null;
  is_active: boolean;
  is_current: boolean;
  last_seen: string | null;
  created_at: string | null;
  user_email?: string | null;
  user_name?: string | null;
}

/** Register (upsert) this browser as a device session. Fire-and-forget safe. */
export async function registerDevice(): Promise<DeviceSession | null> {
  try {
    const token = localStorage.getItem("mk_token");
    if (!token) return null;
    const res = await fetch(`${API}/api/devices/register`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        device_id: getDeviceId(),
        device_name: getDeviceName(),
        platform: getPlatform(),
        user_agent: (navigator.userAgent || "").slice(0, 512),
      }),
    });
    if (!res.ok) return null;
    return (await res.json()) as DeviceSession;
  } catch {
    return null;
  }
}

export async function fetchMyDevices(): Promise<DeviceSession[]> {
  const res = await fetch(`${API}/api/devices/me`, { headers: headers() });
  if (!res.ok) throw new Error("Failed to load devices");
  return res.json();
}

export async function fetchDeviceConsent(): Promise<boolean> {
  const res = await fetch(`${API}/api/devices/consent`, { headers: headers() });
  if (!res.ok) return false;
  const j = await res.json();
  return !!j.enabled;
}

export async function setDeviceConsent(enabled: boolean): Promise<boolean> {
  const res = await fetch(`${API}/api/devices/consent`, {
    method: "PUT",
    headers: headers(),
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) throw new Error("Failed to save consent");
  return !!((await res.json()).enabled ?? enabled);
}

export function getBrowserLocation(): Promise<{ latitude: number; longitude: number; accuracy_m: number | null }> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new Error("Geolocation not supported in this browser"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy_m: pos.coords.accuracy ?? null,
        }),
      (err) => reject(new Error(err.message || "Location permission denied")),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }
    );
  });
}

export function mapsLink(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat},${lng}`;
}

const geoCache = new Map<string, string>();

/**
 * Resolve a human-readable place name from coordinates using the free
 * BigDataCloud reverse-geocode client (no key, CORS-enabled). Cached in-memory.
 * Returns null when offline / rate-limited so callers can fall back to raw coords.
 */
export async function reverseGeocode(lat: number, lng: number): Promise<string | null> {
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  const hit = geoCache.get(key);
  if (hit) return hit;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`,
      { signal: ctrl.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return null;
    const j = await res.json();
    const parts = [j.city || j.locality, j.principalSubdivision, j.countryName].filter(Boolean);
    const label = parts.join(", ") || null;
    if (label) geoCache.set(key, label);
    return label;
  } catch {
    return null;
  }
}

export function coordsLabel(lat: number, lng: number): string {
  return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
}

export async function shareMyLocation(label?: string | null): Promise<DeviceSession> {
  const pos = await getBrowserLocation();
  let resolved = label || null;
  if (!resolved) {
    try {
      resolved = await reverseGeocode(pos.latitude, pos.longitude);
    } catch {
      resolved = null;
    }
  }
  const res = await fetch(`${API}/api/devices/current/location`, {
    method: "PATCH",
    headers: headers(),
    body: JSON.stringify({
      latitude: pos.latitude,
      longitude: pos.longitude,
      accuracy_m: pos.accuracy_m,
      location_label: label || null,
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || "Location update failed");
  return body as DeviceSession;
}

export async function revokeDevice(deviceId: string): Promise<void> {
  const res = await fetch(`${API}/api/devices/${encodeURIComponent(deviceId)}/revoke`, {
    method: "POST",
    headers: headers(),
  });
  if (!res.ok) throw new Error("Revoke failed");
}

export async function fetchAllDevices(userId?: string): Promise<DeviceSession[]> {
  const q = userId ? `?user_id=${encodeURIComponent(userId)}` : "";
  const res = await fetch(`${API}/api/devices/all${q}`, { headers: headers() });
  if (!res.ok) throw new Error("Failed to load employee devices");
  return res.json();
}
