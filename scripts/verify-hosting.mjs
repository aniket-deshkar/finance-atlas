import assert from "node:assert/strict";

const origin = new URL(process.argv[2] ?? "");
assert.match(origin.href, /^https:\/\/[a-z0-9-]+\.web\.app\/$/, "Use the staging Firebase Hosting origin.");
const expected = process.env.ATLAS_RELEASE_SHA;
assert.match(expected ?? "", /^[a-f0-9]{40}$/, "An expected commit SHA is required.");
const expectedApi = process.env.ATLAS_API_RELEASE_SHA ?? expected;
assert.match(expectedApi, /^[a-f0-9]{40}$/, "Use a full API commit SHA.");

async function get(path, status) {
  const response = await fetch(new URL(path, origin), {redirect:"error", signal:AbortSignal.timeout(20_000)});
  assert.equal(response.status, status, path);
  return response;
}
const [home, connect, release, health, sync, models] = await Promise.all([
  get("/", 200), get("/connect/", 200), get("/release.json", 200), get("/health", 200),
  get("/v1/sync/head", 401), get("/v1/ai/models", 401), get("/__/auth/handler", 200), get("/__/auth/iframe", 200)
]);
for (const response of [home, connect]) {
  const policy = (response.headers.get("content-security-policy") ?? "").split(";").map(value => value.trim());
  const script = policy.find(value => value.startsWith("script-src "));
  assert.ok(script?.includes("'sha256-"), "Hosting must send inline script hashes.");
  assert.ok(!script.includes("'unsafe-inline'"), "Inline JavaScript must require a hash.");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
}
for (const response of [release, health, sync, models]) assert.match(response.headers.get("cache-control") ?? "", /\bno-store\b/);
const metadata = await release.json();
assert.equal(metadata.revision, expected, "Hosting release revision");
assert.equal(metadata.flavor, "private", "Private workspace build");
assert.equal(metadata.cloud, true, "Cloud integration enabled");
const status = await health.json();
assert.equal(status.status, "ok");
assert.equal(status.revision, expectedApi, "API release revision");
console.log("Verified Hosting revision " + expected + ", API revision " + expectedApi + ", script policy and anonymous authorization.");
