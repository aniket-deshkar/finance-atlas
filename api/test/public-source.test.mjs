import {test} from "node:test";
import assert from "node:assert/strict";
import {publicSource} from "../assistant.mjs";

test("research links exclude credential-bearing and local-network URLs", () => {
  const source = url => ({title: "Source", url});
  assert.equal(publicSource(source("https://example.org/research")), true);
  for (const url of ["http://example.org", "https://user:secret@example.org/", "https://localhost/",
    "https://router.local/", "https://127.0.0.1/", "https://[::1]/", "https://10.0.0.1/"]) {
    assert.equal(publicSource(source(url)), false, url);
  }
});
