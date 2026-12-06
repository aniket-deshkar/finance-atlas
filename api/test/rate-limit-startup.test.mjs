import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";

function startWith(secret) {
  const env = {
    ...process.env,
    ATLAS_OWNER_UID: "synthetic-owner",
    ATLAS_FIREBASE_PROJECT: "synthetic-project"
  };
  if (secret === undefined) delete env.ATLAS_RATE_LIMIT_SECRET;
  else env.ATLAS_RATE_LIMIT_SECRET = secret;
  return spawnSync(process.execPath, ["main.mjs"], {cwd: new URL("..", import.meta.url), env, encoding: "utf8", timeout: 60_000});
}

test("API startup refuses a missing or malformed limiter secret", () => {
  for (const secret of [undefined, "invalid"]) {
    const result = startWith(secret);
    assert.equal(result.error, undefined, result.error?.message);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Configure a 256-bit rate-limit secret/);
    assert.equal(result.stderr.includes(secret ?? "no-secret"), false);
  }
});
