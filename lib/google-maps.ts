import {field, minor, row, type Entry, type Ledger, type PlaceLocation} from "./ledger.ts";

export const defaultMapsApiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";
const fallbackFirebaseKey = process.env.NEXT_PUBLIC_ATLAS_FIREBASE_API_KEY || "";

export type PlaceSuggestion = PlaceLocation & {
  categorySuggestion: string;
};

export type PlacePrediction = {
  placeId: string;
  mainText: string;
  secondaryText: string;
  fullText: string;
  categorySuggestion: string;
};

export type SpendPlaceSummary = {
  key: string;
  label: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  totalSpentMinor: number;
  totalInflowMinor: number;
  count: number;
  categories: string[];
  collections: string[];
};

export function resolveMapsApiKey(ledger?: Ledger): string {
  const integrations = ledger ? row(ledger.settings.integrations) : {};
  if (integrations.mapsEnabled === false) return "";
  const custom = field(integrations, "mapsApiKey").trim();
  if (custom) return custom;
  if (defaultMapsApiKey) return defaultMapsApiKey;
  if (integrations.mapsEnabled === true && fallbackFirebaseKey) return fallbackFirebaseKey;
  return "";
}

export function cachedPlaceForMerchant(ledger: Ledger, merchantOrNote: string): PlaceLocation | null {
  const clean = buildPlaceSearchQuery(merchantOrNote).toLowerCase();
  if (!clean) return null;
  const cache = row(ledger.settings.integrations).placeCache;
  if (!Array.isArray(cache)) return null;
  for (const item of cache) {
    if (!item || typeof item !== "object") continue;
    const rec = item as {key?: unknown; place?: unknown};
    if (typeof rec.key !== "string" || !rec.place || typeof rec.place !== "object") continue;
    if (rec.key === clean || clean.includes(rec.key) || rec.key.includes(clean)) {
      const p = rec.place as PlaceLocation;
      if (typeof p.label === "string" && p.label) return p;
    }
  }
  return null;
}

export function withRememberedPlace(ledger: Ledger, merchantOrNote: string, place: PlaceLocation): Ledger {
  const key = buildPlaceSearchQuery(merchantOrNote).toLowerCase();
  if (!key || !place.label) return ledger;
  const integrations = row(ledger.settings.integrations);
  const prev = Array.isArray(integrations.placeCache) ? (integrations.placeCache as {key?: string; place?: PlaceLocation}[]) : [];
  const next = [{key, place}, ...prev.filter(item => item?.key !== key)].slice(0, 120);
  return {
    ...ledger,
    settings: {
      ...ledger.settings,
      integrations: {...integrations, placeCache: next},
    },
  };
}

export function mapsRegionHint(ledger?: Ledger): string {
  const integrations = ledger ? row(ledger.settings.integrations) : {};
  return field(integrations, "mapsRegion").trim().slice(0, 80);
}

export function buildPlaceSearchQuery(merchantOrNote: string, regionHint = ""): string {
  const cleaned = merchantOrNote
    .replace(/(?:https?:\/\/|www\.)\S+/gi, " ")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g, " ")
    .replace(/\b(?:UPI|IMPS|NEFT|RTGS|POS|ECOM|ATM|BBPS|ACH)(?:\/DR|\/CR)?[\/-]*/gi, " ")
    .replace(/\b(?:ref|utr|rrn|txn|id|a\/?c|account|card)\s*(?:no\.?|number|ending)?\s*[:#-]?\s*[A-Za-z0-9xX*•-]{4,32}/gi, " ")
    .replace(/(?:₹|\bINR\b|\bRs\.?)\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?/gi, " ")
    .replace(/\b\d{6,}\b/g, " ")
    .replace(/#[\p{L}\p{N}_-]+/gu, " ")
    .replace(/[|/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
  if (!cleaned) return "";
  const hint = regionHint.trim().slice(0, 60);
  return hint && !cleaned.toLowerCase().includes(hint.toLowerCase()) ? `${cleaned} ${hint}` : cleaned;
}

const placeTypeCategoryMap: {types: string[]; categories: string[]}[] = [
  {types: ["restaurant", "cafe", "coffee_shop", "bakery", "fast_food_restaurant", "meal_takeaway", "meal_delivery", "ice_cream_shop"], categories: ["Food", "Dining"]},
  {types: ["supermarket", "grocery_store", "convenience_store", "market", "butcher_shop"], categories: ["Groceries", "Food"]},
  {types: ["gas_station", "electric_vehicle_charging_station", "parking", "car_repair", "car_wash", "auto_parts_store", "subway_station", "bus_station", "taxi_stand", "transit_station"], categories: ["Transportation", "Transport", "Commute"]},
  {types: ["hotel", "lodging", "resort_hotel", "airport", "train_station", "travel_agency", "tourist_attraction"], categories: ["Travel", "Holidays"]},
  {types: ["pharmacy", "drugstore", "hospital", "medical_clinic", "doctor", "dentist", "physiotherapist", "wellness_center"], categories: ["Health/medical", "Health", "Medical"]},
  {types: ["clothing_store", "shoe_store", "department_store", "shopping_mall", "electronics_store", "home_goods_store", "furniture_store", "book_store"], categories: ["Clothing", "Shopping", "Home"]},
  {types: ["gym", "fitness_center", "movie_theater", "amusement_park", "spa", "beauty_salon", "hair_salon"], categories: ["Personal", "Subscriptions", "Entertainment"]},
  {types: ["telecommunications_service_provider", "electric_utility", "utility"], categories: ["Utilities", "Bills"]},
];

export function mapGooglePlaceTypeToCategory(types: string[], allowedCategories: string[]): string {
  const lowered = new Set(types.map(t => t.toLowerCase()));
  for (const rule of placeTypeCategoryMap) {
    if (!rule.types.some(t => lowered.has(t))) continue;
    const matched = allowedCategories.find(c => rule.categories.some(target => target.toLowerCase() === c.toLowerCase()));
    if (matched) return matched;
  }
  return "";
}

function extractCityFromAddress(address: string): string {
  const parts = address.split(",").map(s => s.trim()).filter(Boolean);
  if (parts.length >= 3) return parts[parts.length - 3].replace(/\d{5,6}/g, "").trim();
  if (parts.length >= 2) return parts[parts.length - 2].replace(/\d{5,6}/g, "").trim();
  return "";
}

const sessionPlaceSearchCache = new Map<string, PlaceSuggestion[]>();
const sessionAutocompleteCache = new Map<string, PlacePrediction[]>();
const sessionPlaceDetailsCache = new Map<string, PlaceSuggestion>();

function toPlaceSuggestion(
  place: {
    id?: string;
    displayName?: {text?: string};
    formattedAddress?: string;
    location?: {latitude?: number; longitude?: number};
    primaryType?: string;
    types?: string[];
  },
  allowedCategories: string[],
): PlaceSuggestion | null {
  const placeId = (place.id || "").trim().slice(0, 160);
  const label = (place.displayName?.text || "").trim().slice(0, 160);
  if (!placeId || !label) return null;
  const address = (place.formattedAddress || "").trim().slice(0, 240);
  const city = extractCityFromAddress(address).slice(0, 80);
  const types = [place.primaryType || "", ...(place.types ?? [])].filter(Boolean);
  const lat = typeof place.location?.latitude === "number" && Number.isFinite(place.location.latitude) ? place.location.latitude : undefined;
  const lng = typeof place.location?.longitude === "number" && Number.isFinite(place.location.longitude) ? place.location.longitude : undefined;
  return {
    placeId,
    label,
    ...(address ? {address} : {}),
    ...(city ? {city} : {}),
    ...(lat !== undefined && lng !== undefined ? {lat, lng} : {}),
    ...(place.primaryType ? {placeType: place.primaryType.slice(0, 60)} : {}),
    categorySuggestion: mapGooglePlaceTypeToCategory(types, allowedCategories),
  };
}

export async function autocompletePlaces(params: {
  input: string;
  regionHint?: string;
  apiKey: string;
  sessionToken?: string;
  allowedCategories?: string[];
  signal?: AbortSignal;
}): Promise<PlacePrediction[]> {
  const textQuery = buildPlaceSearchQuery(params.input, params.regionHint);
  if (!textQuery || !params.apiKey.trim()) return [];
  const allowed = params.allowedCategories ?? [];
  const cacheKey = `${textQuery.toLowerCase()}|${allowed.join(",")}`;
  const cached = sessionAutocompleteCache.get(cacheKey);
  if (cached) return cached;

  const response = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
    method: "POST",
    signal: params.signal,
    cache: "no-store",
    credentials: "omit",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": params.apiKey.trim(),
      "X-Goog-FieldMask": "suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat.mainText.text,suggestions.placePrediction.structuredFormat.secondaryText.text,suggestions.placePrediction.types",
    },
    body: JSON.stringify({
      input: textQuery,
      ...(params.sessionToken ? {sessionToken: params.sessionToken} : {}),
      languageCode: "en",
    }),
  });

  const payload = await response.json().catch(() => null) as {
    suggestions?: {
      placePrediction?: {
        placeId?: string;
        text?: {text?: string};
        structuredFormat?: {mainText?: {text?: string}; secondaryText?: {text?: string}};
        types?: string[];
      };
    }[];
    error?: {message?: string};
  } | null;

  if (!response.ok) {
    throw new Error(payload?.error?.message || `Google Places autocomplete failed (HTTP ${response.status}).`);
  }

  const mapped = (payload?.suggestions ?? []).flatMap(item => {
    const p = item.placePrediction;
    const placeId = (p?.placeId || "").trim().slice(0, 160);
    const fullText = (p?.text?.text || "").trim().slice(0, 240);
    const mainText = (p?.structuredFormat?.mainText?.text || fullText).trim().slice(0, 160);
    if (!placeId || !mainText) return [];
    const secondaryText = (p?.structuredFormat?.secondaryText?.text || "").trim().slice(0, 200);
    return [{
      placeId,
      mainText,
      secondaryText,
      fullText: fullText || mainText,
      categorySuggestion: mapGooglePlaceTypeToCategory(p?.types ?? [], allowed),
    }];
  });
  if (sessionAutocompleteCache.size > 120) sessionAutocompleteCache.clear();
  sessionAutocompleteCache.set(cacheKey, mapped);
  return mapped;
}

export async function fetchPlaceDetails(params: {
  placeId: string;
  apiKey: string;
  sessionToken?: string;
  allowedCategories?: string[];
  signal?: AbortSignal;
}): Promise<PlaceSuggestion | null> {
  const cleanId = params.placeId.trim();
  if (!cleanId || !params.apiKey.trim()) return null;
  const allowed = params.allowedCategories ?? [];
  const cacheKey = `${cleanId}|${allowed.join(",")}`;
  const cached = sessionPlaceDetailsCache.get(cacheKey);
  if (cached) return cached;

  const qs = new URLSearchParams({languageCode: "en"});
  if (params.sessionToken) qs.set("sessionToken", params.sessionToken);

  const response = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(cleanId)}?${qs.toString()}`, {
    method: "GET",
    signal: params.signal,
    cache: "no-store",
    credentials: "omit",
    headers: {
      "X-Goog-Api-Key": params.apiKey.trim(),
      // Only Essentials + Pro fields to avoid Enterprise/Atmosphere billing tiers.
      "X-Goog-FieldMask": "id,displayName,formattedAddress,location,primaryType,types",
    },
  });

  const payload = await response.json().catch(() => null) as {
    id?: string;
    displayName?: {text?: string};
    formattedAddress?: string;
    location?: {latitude?: number; longitude?: number};
    primaryType?: string;
    types?: string[];
    error?: {message?: string};
  } | null;

  if (!response.ok) {
    throw new Error(payload?.error?.message || `Google Place details failed (HTTP ${response.status}).`);
  }
  if (!payload) return null;
  const mapped = toPlaceSuggestion(payload, allowed);
  if (mapped) {
    if (sessionPlaceDetailsCache.size > 120) sessionPlaceDetailsCache.clear();
    sessionPlaceDetailsCache.set(cacheKey, mapped);
  }
  return mapped;
}

export async function searchPlacesForMerchant(params: {
  query: string;
  regionHint?: string;
  apiKey: string;
  allowedCategories?: string[];
  signal?: AbortSignal;
}): Promise<PlaceSuggestion[]> {
  const textQuery = buildPlaceSearchQuery(params.query, params.regionHint);
  if (!textQuery || !params.apiKey.trim()) return [];
  const allowed = params.allowedCategories ?? [];
  const cacheKey = `${textQuery.toLowerCase()}|${allowed.join(",")}`;
  const cached = sessionPlaceSearchCache.get(cacheKey);
  if (cached) return cached;

  const response = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    signal: params.signal,
    cache: "no-store",
    credentials: "omit",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": params.apiKey.trim(),
      // Only Essentials + Pro fields to avoid Enterprise/Atmosphere billing tiers.
      "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.location,places.primaryType,places.types",
    },
    body: JSON.stringify({
      textQuery,
      maxResultCount: 5,
      languageCode: "en",
    }),
  });

  const payload = await response.json().catch(() => null) as {
    places?: {
      id?: string;
      displayName?: {text?: string};
      formattedAddress?: string;
      location?: {latitude?: number; longitude?: number};
      primaryType?: string;
      types?: string[];
    }[];
    error?: {message?: string};
  } | null;

  if (!response.ok) {
    throw new Error(payload?.error?.message || `Google Places lookup failed (HTTP ${response.status}).`);
  }

  const mapped = (payload?.places ?? []).flatMap(place => {
    const converted = toPlaceSuggestion(place, allowed);
    return converted ? [converted] : [];
  });
  if (sessionPlaceSearchCache.size > 80) sessionPlaceSearchCache.clear();
  sessionPlaceSearchCache.set(cacheKey, mapped);
  return mapped;
}

export function collectMappedTransactions(
  entries: Entry[],
  filters: {collection?: string; category?: string} = {}
): SpendPlaceSummary[] {
  const byKey = new Map<string, SpendPlaceSummary>();
  for (const entry of entries) {
    if (filters.collection && field(entry, "collection") !== filters.collection) continue;
    if (filters.category && field(entry, "category") !== filters.category) continue;
    const loc = entry.location;
    if (!loc || typeof loc.lat !== "number" || typeof loc.lng !== "number" || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) continue;
    const key = loc.placeId || `${loc.lat.toFixed(4)},${loc.lng.toFixed(4)}`;
    const existing = byKey.get(key) ?? {
      key,
      label: loc.label,
      city: loc.city || "",
      address: loc.address || "",
      lat: loc.lat,
      lng: loc.lng,
      totalSpentMinor: 0,
      totalInflowMinor: 0,
      count: 0,
      categories: [],
      collections: [],
    };
    const amt = minor(entry.amount);
    if (entry.type === "income" || entry.type === "refund") existing.totalInflowMinor += amt;
    else if (entry.type === "expense") existing.totalSpentMinor += amt;
    existing.count += 1;
    if (entry.category && !existing.categories.includes(entry.category)) existing.categories.push(entry.category);
    if (entry.collection && !existing.collections.includes(entry.collection)) existing.collections.push(entry.collection);
    byKey.set(key, existing);
  }
  return [...byKey.values()].sort((a, b) => b.totalSpentMinor - a.totalSpentMinor || b.count - a.count);
}

type GoogleMapsGlobal = {
  maps: {
    Map: new (el: HTMLElement, opts: Record<string, unknown>) => {
      fitBounds: (bounds: unknown, padding?: number) => void;
      setCenter: (latLng: {lat: number; lng: number}) => void;
      setZoom: (zoom: number) => void;
    };
    Marker: new (opts: Record<string, unknown>) => {
      addListener: (event: string, cb: () => void) => void;
      setMap: (map: unknown) => void;
    };
    Polyline: new (opts: Record<string, unknown>) => {
      setMap: (map: unknown) => void;
    };
    InfoWindow: new () => {
      setContent: (html: string | HTMLElement) => void;
      open: (opts: {map: unknown; anchor: unknown}) => void;
    };
    LatLngBounds: new () => {
      extend: (latLng: {lat: number; lng: number}) => void;
    };
  };
};

export type SpendRouteResult = {
  distanceKm: number;
  durationMinutes: number;
  path: {lat: number; lng: number}[];
};

export function decodeEncodedPolyline(encoded: string): {lat: number; lng: number}[] {
  const points: {lat: number; lng: number}[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    points.push({lat: Number((lat / 1e5).toFixed(6)), lng: Number((lng / 1e5).toFixed(6))});
  }
  return points;
}

export async function computeSpendRoute(params: {
  stops: {lat: number; lng: number}[];
  apiKey: string;
  travelMode?: "DRIVE" | "TRANSIT" | "WALK";
  signal?: AbortSignal;
}): Promise<SpendRouteResult | null> {
  const clean = params.stops.filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lng)).slice(0, 10);
  if (clean.length < 2 || !params.apiKey.trim()) return null;

  const origin = {location: {latLng: {latitude: clean[0].lat, longitude: clean[0].lng}}};
  const destination = {location: {latLng: {latitude: clean[clean.length - 1].lat, longitude: clean[clean.length - 1].lng}}};
  const intermediates = clean.slice(1, -1).map(pt => ({location: {latLng: {latitude: pt.lat, longitude: pt.lng}}}));

  const response = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    signal: params.signal,
    cache: "no-store",
    credentials: "omit",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": params.apiKey.trim(),
      // Essentials tier field mask only (distance, duration, polyline)
      "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline",
    },
    body: JSON.stringify({
      origin,
      destination,
      ...(intermediates.length ? {intermediates} : {}),
      travelMode: params.travelMode || "DRIVE",
    }),
  });

  const payload = await response.json().catch(() => null) as {
    routes?: {distanceMeters?: number; duration?: string; polyline?: {encodedPolyline?: string}}[];
    error?: {message?: string};
  } | null;

  if (!response.ok) {
    throw new Error(payload?.error?.message || `Google Routes API failed (HTTP ${response.status}).`);
  }
  const route = payload?.routes?.[0];
  if (!route) return null;
  const secondsMatch = /^(\d+)s$/.exec(route.duration || "");
  const durationMinutes = secondsMatch ? Math.max(1, Math.round(Number(secondsMatch[1]) / 60)) : 0;
  const distanceKm = typeof route.distanceMeters === "number" ? Number((route.distanceMeters / 1000).toFixed(1)) : 0;
  const path = route.polyline?.encodedPolyline ? decodeEncodedPolyline(route.polyline.encodedPolyline) : clean;
  return {distanceKm, durationMinutes, path};
}

let mapsLoaderPromise: Promise<GoogleMapsGlobal["maps"]> | null = null;
let loadedMapsKey = "";

export async function loadGoogleMapsJs(apiKey: string): Promise<GoogleMapsGlobal["maps"]> {
  if (typeof window === "undefined") throw new Error("Google Maps UI is only available in the browser.");
  const key = apiKey.trim();
  if (!key) throw new Error("Configure a Google Maps API key in Data & settings -> Integrations.");
  const existing = (window as unknown as {google?: GoogleMapsGlobal}).google;
  if (existing?.maps && loadedMapsKey === key) return existing.maps;

  if (!mapsLoaderPromise || loadedMapsKey !== key) {
    loadedMapsKey = key;
    mapsLoaderPromise = new Promise<GoogleMapsGlobal["maps"]>((resolve, reject) => {
      const id = "atlas-google-maps-js";
      document.getElementById(id)?.remove();
      const script = document.createElement("script");
      script.id = id;
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly`;
      script.async = true;
      script.onload = () => {
        const loaded = (window as unknown as {google?: GoogleMapsGlobal}).google;
        if (loaded?.maps) resolve(loaded.maps);
        else reject(new Error("Google Maps JavaScript API failed to initialize."));
      };
      script.onerror = () => reject(new Error("Could not load Google Maps JavaScript API. Check CSP or API key restrictions."));
      document.head.appendChild(script);
    }).catch(err => {
      mapsLoaderPromise = null;
      throw err;
    });
  }
  return mapsLoaderPromise;
}
