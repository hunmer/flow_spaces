import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { waitForEmbeddedServer } from "./server-ready.mjs";

test("only the embedded server readiness message unlocks navigation", async () => {
  const child = new EventEmitter();
  const ready = waitForEmbeddedServer(child);
  child.emit("message", { type: "other" });
  assert.equal(child.listenerCount("message"), 1);
  child.emit("message", { type: "flow-spaces:ready" });
  assert.equal(await ready, true);
  assert.deepEqual(child.eventNames(), []);
});

for (const event of ["error", "exit", "timeout"]) {
  test(`embedded server ${event} ends startup wait and removes listeners`, async () => {
    const child = new EventEmitter();
    const ready = waitForEmbeddedServer(child, 10);
    if (event !== "timeout") child.emit(event);
    assert.equal(await ready, false);
    assert.deepEqual(child.eventNames(), []);
  });
}
