import {test} from "node:test";
import assert from "node:assert/strict";
import {blank, importLedger} from "../lib/ledger.ts";
import {
  autocompletePlaces, buildPlaceSearchQuery, collectMappedTransactions, fetchPlaceDetails,
  mapGooglePlaceTypeToCategory, mapsRegionHint, resolveMapsApiKey
} from "../lib/google-maps.ts";

test("buildPlaceSearchQuery strips amounts, refs, URLs, emails, and bank noise while appending city bias", () => {
  assert.equal(
    buildPlaceSearchQuery("UPI/DR/432109876543/STARBUCKS BKC INR 450.00 Ref 987654321012 user@okhdfcbank https://x.example", "Mumbai"),
    "STARBUCKS BKC Mumbai"
  );
  assert.equal(buildPlaceSearchQuery("Shell Petrol Bengaluru", "Bengaluru"), "Shell Petrol Bengaluru");
  assert.equal(buildPlaceSearchQuery("https://bank.example/alert", "Delhi"), "");
});

test("mapGooglePlaceTypeToCategory maps Google Places types strictly to existing ledger categories", () => {
  const expense = blank().categories.expense;
  assert.equal(mapGooglePlaceTypeToCategory(["coffee_shop", "cafe"], expense), "Food");
  assert.equal(mapGooglePlaceTypeToCategory(["gas_station"], expense), "Transportation");
  assert.equal(mapGooglePlaceTypeToCategory(["pharmacy", "health"], expense), "Health/medical");
  assert.equal(mapGooglePlaceTypeToCategory(["hotel", "lodging"], expense), "Travel");
  assert.equal(mapGooglePlaceTypeToCategory(["unknown_type"], expense), "");
});

test("collectMappedTransactions aggregates spend and collections per verified location and importLedger validates coordinates", () => {
  const asOf = "2026-12-20";
  const ledger = blank();
  ledger.accounts = [{id: "bank-1", name: "HDFC Savings", type: "bank", opening: 50000, openingDate: "2026-01-01"}];
  ledger.transactions = [
    {
      id: "t1", date: "2026-12-10", type: "expense", amount: 1200, accountId: "bank-1", category: "Food",
      note: "Fisherman's Wharf", collection: "GoaTrip",
      location: {placeId: "place-goa-1", label: "Fisherman's Wharf", city: "Panaji", lat: 15.49, lng: 73.82},
    },
    {
      id: "t2", date: "2026-12-11", type: "expense", amount: 800, accountId: "bank-1", category: "Food",
      note: "Fisherman's Wharf", collection: "GoaTrip",
      location: {placeId: "place-goa-1", label: "Fisherman's Wharf", city: "Panaji", lat: 15.49, lng: 73.82},
    },
    {
      id: "t3", date: "2026-12-12", type: "expense", amount: 500, accountId: "bank-1", category: "Transportation",
      note: "Shell Fuel",
      location: {placeId: "place-blr-1", label: "Shell Fuel", city: "Bengaluru", lat: 12.97, lng: 77.59},
    },
  ];

  const all = collectMappedTransactions(ledger.transactions);
  assert.equal(all.length, 2);
  assert.equal(all[0].label, "Fisherman's Wharf");
  assert.equal(all[0].totalSpentMinor, 200_000);
  assert.equal(all[0].count, 2);

  const goaOnly = collectMappedTransactions(ledger.transactions, {collection: "GoaTrip"});
  assert.equal(goaOnly.length, 1);
  assert.equal(goaOnly[0].city, "Panaji");

  const imported = importLedger(ledger);
  assert.equal(imported.transactions[0].location?.placeId, "place-goa-1");

  const withCustomKey = {
    ...ledger,
    settings: {...ledger.settings, integrations: {mapsEnabled: true, mapsApiKey: "AIzaTestCustomKey123", mapsRegion: "Mumbai"}},
  };
  assert.equal(resolveMapsApiKey(withCustomKey), "AIzaTestCustomKey123");
  assert.equal(mapsRegionHint(withCustomKey), "Mumbai");
});

test("autocompletePlaces and fetchPlaceDetails send sessionToken, field mask, and cache results", async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  const seen = [];
  globalThis.fetch = async (url, init = {}) => {
    calls += 1;
    seen.push({url: String(url), headers: init.headers, body: init.body ? JSON.parse(String(init.body)) : null});
    if (String(url).includes("places:autocomplete")) {
      return new Response(JSON.stringify({
        suggestions: [{
          placePrediction: {
            placeId: "place-ngp-cafe",
            text: {text: "Corridor Seven, Dharampeth, Nagpur"},
            structuredFormat: {mainText: {text: "Corridor Seven"}, secondaryText: {text: "Dharampeth, Nagpur"}},
            types: ["cafe", "coffee_shop"],
          },
        }],
      }), {status: 200, headers: {"content-type": "application/json"}});
    }
    return new Response(JSON.stringify({
      id: "place-ngp-cafe",
      displayName: {text: "Corridor Seven"},
      formattedAddress: "392, Dharampeth, Nagpur, Maharashtra 440010, India",
      location: {latitude: 21.138, longitude: 79.065},
      primaryType: "coffee_shop",
      types: ["cafe", "coffee_shop"],
    }), {status: 200, headers: {"content-type": "application/json"}});
  };

  try {
    const preds = await autocompletePlaces({
      input: "Corridor Seven",
      regionHint: "Nagpur",
      apiKey: "AIzaTest",
      sessionToken: "sess-1",
      allowedCategories: ["Food", "Travel"],
    });
    assert.equal(preds.length, 1);
    assert.equal(preds[0].mainText, "Corridor Seven");
    assert.equal(preds[0].categorySuggestion, "Food");
    assert.equal(seen[0].body.sessionToken, "sess-1");

    // Second identical query uses session cache (0 additional fetch calls)
    await autocompletePlaces({input: "Corridor Seven", regionHint: "Nagpur", apiKey: "AIzaTest", sessionToken: "sess-1", allowedCategories: ["Food", "Travel"]});
    assert.equal(calls, 1);

    const details = await fetchPlaceDetails({
      placeId: "place-ngp-cafe",
      apiKey: "AIzaTest",
      sessionToken: "sess-1",
      allowedCategories: ["Food", "Travel"],
    });
    assert.equal(details?.city, "Nagpur");
    assert.equal(details?.lat, 21.138);
    assert.equal(details?.categorySuggestion, "Food");
    assert.ok(seen[1].url.includes("sessionToken=sess-1"));
    assert.equal(seen[1].headers["X-Goog-FieldMask"], "id,displayName,formattedAddress,location,primaryType,types");
  } finally {
    globalThis.fetch = realFetch;
  }
});
