"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { StatusBadge } from "./components-21st";
import {
  autocompletePlaces, cachedPlaceForMerchant, collectMappedTransactions, computeSpendRoute,
  fetchPlaceDetails, loadGoogleMapsJs, mapsRegionHint, resolveMapsApiKey, searchPlacesForMerchant,
  type PlacePrediction, type PlaceSuggestion, type SpendRouteResult
} from "../lib/google-maps";
import { money, row, type Entry, type Ledger, type PlaceLocation } from "../lib/ledger";
import { Icon } from "./icons";

export function PlaceMiniMap({place, apiKey}: {place: PlaceLocation; apiKey: string}) {
  const el = useRef<HTMLDivElement | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!el.current || !apiKey || typeof place.lat !== "number" || typeof place.lng !== "number") return;
    let active = true;
    setErr("");
    void loadGoogleMapsJs(apiKey).then(maps => {
      if (!active || !el.current) return;
      const position = {lat: place.lat!, lng: place.lng!};
      const map = new maps.Map(el.current, {
        center: position,
        zoom: 15,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
      });
      const marker = new maps.Marker({position, map, title: place.label});
      const info = new maps.InfoWindow();
      const card = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = place.label;
      card.appendChild(title);
      if (place.address || place.city) {
        const sub = document.createElement("div");
        sub.textContent = place.address || place.city || "";
        card.appendChild(sub);
      }
      info.setContent(card);
      info.open({map, anchor: marker});
    }).catch(e => {
      if (active) setErr(e instanceof Error ? e.message : "Map preview unavailable.");
    });
    return () => {active = false;};
  }, [apiKey, place.lat, place.lng, place.label, place.address, place.city]);

  if (typeof place.lat !== "number" || typeof place.lng !== "number") return null;

  return <div className="stack">
    <div
      ref={el}
      aria-label={`Map preview for ${place.label}`}
      style={{width: "100%", height: "190px", borderRadius: "10px", border: "1px solid var(--border, #2c3e45)"}}
    />
    {err && <small className="error" role="alert">{err}</small>}
  </div>;
}

export function PlaceLookupControl({
  ledger,
  query,
  allowedCategories,
  selected,
  disabled = false,
  onSelect,
  onClear,
}: {
  ledger: Ledger;
  query: string;
  allowedCategories: string[];
  selected?: PlaceLocation | null;
  disabled?: boolean;
  onSelect: (suggestion: PlaceSuggestion) => void;
  onClear?: () => void;
}) {
  const apiKey = resolveMapsApiKey(ledger);
  const region = mapsRegionHint(ledger);
  const mapsOn = Boolean(apiKey) && row(ledger.settings.integrations).mapsEnabled !== false;
  const [typedPlace, setTypedPlace] = useState("");
  const [busy, setBusy] = useState(false);
  const [predictions, setPredictions] = useState<PlacePrediction[]>([]);
  const [results, setResults] = useState<PlaceSuggestion[]>([]);
  const [error, setError] = useState("");
  const activeAbort = useRef<AbortController | null>(null);
  const sessionTokenRef = useRef<string>(typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : String(Date.now()));
  const lastAutoQuery = useRef("");

  const effectiveQuery = (typedPlace || query).trim();

  const runTextSearch = async (override?: string, opts: {autoSelectSingle?: boolean} = {}) => {
    const clean = (override ?? effectiveQuery).trim();
    if (!clean) {
      setError("Type a cafe, shop, or merchant name first (e.g. Corridor Seven Nagpur).");
      return;
    }
    const cached = cachedPlaceForMerchant(ledger, clean);
    if (cached && !override) {
      onSelect({...cached, categorySuggestion: ""});
      setPredictions([]);
      setResults([]);
      setError("");
      return;
    }
    activeAbort.current?.abort();
    const controller = new AbortController();
    activeAbort.current = controller;
    setBusy(true);
    setError("");
    setPredictions([]);
    setResults([]);
    try {
      const found = await searchPlacesForMerchant({
        query: clean,
        regionHint: region,
        apiKey,
        allowedCategories,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      if (controller.signal.aborted) return;
      setResults(found);
      if (found.length === 1 && opts.autoSelectSingle) {
        onSelect(found[0]);
        setResults([]);
      } else if (!found.length) {
        setError("No matching Google Places found for that merchant/place.");
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Google Places lookup failed.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const selectPrediction = async (prediction: PlacePrediction) => {
    activeAbort.current?.abort();
    const controller = new AbortController();
    activeAbort.current = controller;
    setBusy(true);
    setError("");
    try {
      const details = await fetchPlaceDetails({
        placeId: prediction.placeId,
        apiKey,
        sessionToken: sessionTokenRef.current,
        allowedCategories,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      if (controller.signal.aborted) return;
      // Session completed via Place Details -> start fresh session token for next lookup.
      sessionTokenRef.current = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : String(Date.now());
      if (details) {
        lastAutoQuery.current = details.label;
        setTypedPlace(details.label);
        onSelect(details);
        setPredictions([]);
        setResults([]);
      } else {
        setError("Could not load details for that place.");
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Could not load place details.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  useEffect(() => {
    if (!mapsOn || disabled) return;
    const target = effectiveQuery;
    const minLen = typedPlace.trim().length > 0 ? 2 : 3;
    if (target.length < minLen) {
      activeAbort.current?.abort();
      setPredictions([]);
      setResults([]);
      setBusy(false);
      lastAutoQuery.current = "";
      return;
    }
    if (selected && target.toLowerCase() === selected.label.toLowerCase()) return;
    if (target === lastAutoQuery.current) return;

    const cached = cachedPlaceForMerchant(ledger, target);
    const timer = window.setTimeout(async () => {
      lastAutoQuery.current = target;
      if (cached) {
        setResults([{...cached, categorySuggestion: ""}]);
        setPredictions([]);
        return;
      }
      activeAbort.current?.abort();
      const controller = new AbortController();
      activeAbort.current = controller;
      setBusy(true);
      setError("");
      try {
        const list = await autocompletePlaces({
          input: target,
          regionHint: region,
          apiKey,
          sessionToken: sessionTokenRef.current,
          allowedCategories,
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
        });
        if (controller.signal.aborted) return;
        setPredictions(list);
        setResults([]);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : "Place autocomplete failed.");
        }
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveQuery, typedPlace, mapsOn, disabled, selected?.label, region]);

  useEffect(() => () => {
    activeAbort.current?.abort();
  }, []);

  const useCurrentGps = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setError("Browser GPS geolocation is unavailable.");
      return;
    }
    setBusy(true);
    setError("");
    navigator.geolocation.getCurrentPosition(
      pos => {
        setBusy(false);
        const label = effectiveQuery || "Pinned GPS spot";
        onSelect({
          placeId: `gps:${pos.coords.latitude.toFixed(4)},${pos.coords.longitude.toFixed(4)}`,
          label,
          ...(region ? {city: region.split(",")[0].trim()} : {}),
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          categorySuggestion: "",
        });
      },
      geoErr => {
        setBusy(false);
        setError(geoErr.message || "Could not read device location.");
      },
      {enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000},
    );
  };

  if (!mapsOn && !selected) return null;

  return <div className="stack">
    {mapsOn && <div className="filter-row">
      <label style={{flex: "1 1 220px"}}>
        Search place on Google Maps {busy ? "· Searching…" : "(live Autocomplete)"}
        <input
          type="text"
          value={typedPlace}
          disabled={disabled}
          placeholder={query ? `Auto-suggesting "${query}"…` : region ? `Start typing place in ${region}…` : "Start typing cafe, shop or city…"}
          onChange={e => {
            setTypedPlace(e.target.value);
            if (selected) onClear?.();
          }}
          onKeyDown={e => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (predictions.length > 0) void selectPrediction(predictions[0]);
              else void runTextSearch(typedPlace || query, {autoSelectSingle: true});
            }
          }}
        />
      </label>
    </div>}
    <div className="button-row">
      {mapsOn && <button type="button" disabled={disabled || busy} onClick={() => void runTextSearch(typedPlace || query, {autoSelectSingle: true})}>
        <Icon name="compass" /><span>{busy ? "Searching Places…" : "Find & show on map (Text Search)"}</span>
      </button>}
      <button type="button" disabled={disabled || busy} onClick={useCurrentGps}>
        <Icon name="globe" /><span>Pin GPS</span>
      </button>
      {selected && <StatusBadge dot tone="info">
        {selected.label}{selected.city ? ` · ${selected.city}` : ""}
      </StatusBadge>}
      {selected && onClear && <button type="button" disabled={disabled} onClick={() => {
        setTypedPlace("");
        setPredictions([]);
        setResults([]);
        lastAutoQuery.current = "";
        onClear();
      }}>Clear place</button>}
    </div>
    {error && <small className="error" role="alert">{error}</small>}
    {predictions.length > 0 && <div className="atlas-security-list" role="listbox" aria-label="Google Places autocomplete">
      {predictions.map(item => <div key={item.placeId} className="atlas-security-subitem">
        <span>
          <strong>{item.mainText}</strong>
          {item.secondaryText ? ` · ${item.secondaryText}` : ""}
          {item.categorySuggestion ? ` · Suggests ${item.categorySuggestion}` : ""}
        </span>
        <button type="button" disabled={disabled || busy} onClick={() => void selectPrediction(item)}>Select &amp; pin</button>
      </div>)}
    </div>}
    {results.length > 0 && <div className="atlas-security-list" role="listbox" aria-label="Google Places suggestions">
      {results.map(item => <div key={item.placeId || item.label} className="atlas-security-subitem">
        <span>
          <strong>{item.label}</strong>
          {item.address ? ` · ${item.address}` : ""}
          {item.categorySuggestion ? ` · Suggests ${item.categorySuggestion}` : ""}
        </span>
        <button type="button" disabled={disabled} onClick={() => {
          lastAutoQuery.current = item.label;
          setTypedPlace(item.label);
          onSelect(item);
          setResults([]);
          setError("");
        }}>Pin on map</button>
      </div>)}
    </div>}
    {selected && mapsOn && <PlaceMiniMap place={selected} apiKey={apiKey} />}
  </div>;
}

export function SpendMapPanel({
  ledger,
  entries,
  defaultOpen = false,
  title = "Spend & trip map",
}: {
  ledger: Ledger;
  entries: Entry[];
  defaultOpen?: boolean;
  title?: string;
}) {
  const apiKey = resolveMapsApiKey(ledger);
  const enabled = Boolean(apiKey) && row(ledger.settings.integrations).mapsEnabled !== false;
  const [open, setOpen] = useState(defaultOpen);
  const [collectionFilter, setCollectionFilter] = useState("");
  const [showRoute, setShowRoute] = useState(false);
  const [routeBusy, setRouteBusy] = useState(false);
  const [routeData, setRouteData] = useState<SpendRouteResult | null>(null);
  const [mapError, setMapError] = useState("");
  const mapEl = useRef<HTMLDivElement | null>(null);

  const mappedAll = useMemo(() => collectMappedTransactions(entries), [entries]);
  const collections = useMemo(
    () => [...new Set(mappedAll.flatMap(p => p.collections))].sort(),
    [mappedAll]
  );
  const visiblePlaces = useMemo(
    () => collectMappedTransactions(entries, collectionFilter ? {collection: collectionFilter} : {}),
    [entries, collectionFilter]
  );
  const chronologicalStops = useMemo(() => {
    const filtered = entries
      .filter(e => (!collectionFilter || e.collection === collectionFilter) && typeof e.location?.lat === "number" && typeof e.location?.lng === "number")
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date));
    const deduped: {lat: number; lng: number; label: string}[] = [];
    for (const e of filtered) {
      const lat = e.location!.lat!;
      const lng = e.location!.lng!;
      const prev = deduped.at(-1);
      if (!prev || Math.abs(prev.lat - lat) > 0.0005 || Math.abs(prev.lng - lng) > 0.0005) {
        deduped.push({lat, lng, label: e.location!.label});
      }
    }
    return deduped;
  }, [entries, collectionFilter]);

  useEffect(() => {
    setRouteData(null);
  }, [collectionFilter, entries]);

  useEffect(() => {
    if (!showRoute || !enabled || chronologicalStops.length < 2) return;
    let active = true;
    setRouteBusy(true);
    setMapError("");
    void computeSpendRoute({
      stops: chronologicalStops,
      apiKey,
      travelMode: "DRIVE",
      signal: AbortSignal.timeout(15_000),
    }).then(res => {
      if (active) setRouteData(res);
    }).catch(err => {
      if (active) setMapError(err instanceof Error ? err.message : "Could not compute route.");
    }).finally(() => {
      if (active) setRouteBusy(false);
    });
    return () => {active = false;};
  }, [showRoute, enabled, apiKey, chronologicalStops]);

  useEffect(() => {
    if (!open || !enabled || !mapEl.current || !visiblePlaces.length) return;
    let cancelled = false;
    setMapError("");
    void loadGoogleMapsJs(apiKey).then(maps => {
      if (cancelled || !mapEl.current) return;
      const first = visiblePlaces[0];
      const map = new maps.Map(mapEl.current, {
        center: {lat: first.lat, lng: first.lng},
        zoom: visiblePlaces.length === 1 ? 14 : 11,
        mapTypeControl: false,
        streetViewControl: false,
      });
      const bounds = new maps.LatLngBounds();
      const info = new maps.InfoWindow();
      for (const place of visiblePlaces) {
        const position = {lat: place.lat, lng: place.lng};
        bounds.extend(position);
        const marker = new maps.Marker({position, map, title: place.label});
        marker.addListener("click", () => {
          const card = document.createElement("div");
          const titleEl = document.createElement("strong");
          titleEl.textContent = place.label;
          card.appendChild(titleEl);
          if (place.city || place.address) {
            const addr = document.createElement("div");
            addr.textContent = place.city || place.address;
            card.appendChild(addr);
          }
          const stats = document.createElement("div");
          stats.textContent = `${place.count} txn(s) · Spent ${money(place.totalSpentMinor)}`;
          card.appendChild(stats);
          info.setContent(card);
          info.open({map, anchor: marker});
        });
      }
      if (routeData?.path.length && typeof maps.Polyline === "function") {
        new maps.Polyline({
          path: routeData.path,
          geodesic: true,
          strokeColor: "#0ea5e9",
          strokeOpacity: 0.9,
          strokeWeight: 4,
          map,
        });
      }
      if (visiblePlaces.length > 1) map.fitBounds(bounds, 48);
    }).catch(err => {
      if (!cancelled) setMapError(err instanceof Error ? err.message : "Could not load Google Maps.");
    });
    return () => {cancelled = true;};
  }, [open, enabled, apiKey, visiblePlaces, routeData]);

  if (!mappedAll.length && !enabled) return null;

  return <details className="settings-disclosure atlas-tools" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>
      <span>{title} ({mappedAll.length} mapped {mappedAll.length === 1 ? "place" : "places"})</span>
      <Icon name="down" />
    </summary>
    <div className="stack">
      <div className="button-row">
        {collections.length > 0 && <label>Trip / collection filter
          <select value={collectionFilter} onChange={e => setCollectionFilter(e.target.value)}>
            <option value="">All collections &amp; locations</option>
            {collections.map(tag => <option key={tag} value={tag}>#{tag}</option>)}
          </select>
        </label>}
        {enabled && chronologicalStops.length >= 2 && <button type="button" disabled={routeBusy} onClick={() => setShowRoute(v => !v)}>
          <Icon name="compass" /><span>{routeBusy ? "Calculating route…" : showRoute ? "Hide route (Routes API)" : "Draw trip route (Routes API)"}</span>
        </button>}
        {routeData && <StatusBadge dot tone="info">
          Route: {routeData.distanceKm} km · ~{routeData.durationMinutes} min
        </StatusBadge>}
      </div>
      {!visiblePlaces.length ? (
        <p className="muted">No transactions in this filter have Google Maps places attached yet. Type a place or click &ldquo;Find &amp; show on map&rdquo; when adding or editing transactions.</p>
      ) : <>
        {enabled ? (
          <>
            <div
              ref={mapEl}
              aria-label="Google Maps spend map"
              style={{width: "100%", height: "320px", borderRadius: "12px", border: "1px solid var(--border, #2c3e45)"}}
            />
            {mapError && <p className="error" role="alert">{mapError}</p>}
          </>
        ) : (
          <p className="muted">Enable Google Maps in Data &amp; settings &rarr; Integrations to render the interactive map canvas.</p>
        )}
        <div className="atlas-security-list">
          {visiblePlaces.slice(0, 12).map(place => <div key={place.key} className="atlas-security-subitem">
            <span>
              <strong>{place.label}</strong>
              {place.city ? ` · ${place.city}` : ""}
              {` · ${place.count} ${place.count === 1 ? "txn" : "txns"}`}
              {place.categories.length ? ` · ${place.categories.join(", ")}` : ""}
            </span>
            <strong>{money(place.totalSpentMinor)}</strong>
          </div>)}
        </div>
      </>}
    </div>
  </details>;
}
