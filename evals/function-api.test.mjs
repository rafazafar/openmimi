import assert from "node:assert/strict";
import { test } from "node:test";
import { liveCase } from "./function-api.mjs";

test("live playback measures partial and committed text separately", async () => {
  const sent = [];
  class FixtureSocket extends EventTarget {
    constructor() {
      super();
      queueMicrotask(() => this.dispatchEvent(new Event("open")));
    }
    send(raw) {
      const message = JSON.parse(raw);
      sent.push(message);
      this.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({
            message_type: message.commit ? "committed_transcript" : "partial_transcript",
            text: "Hello",
          }),
        }),
      );
    }
    close() {}
  }
  const api = { call: async () => Response.json({ url: "wss://fixture.example.com/transcribe" }) };
  const result = await liveCase(
    api,
    { language: "en", duration: 0.1 },
    Buffer.alloc(3200),
    () => new FixtureSocket(),
  );
  assert.deepEqual(
    sent.map(({ commit, sample_rate }) => [commit, sample_rate]),
    [
      [false, 16000],
      [true, 16000],
    ],
  );
  assert.equal(result.output, "Hello");
  assert.ok(result.partialMs < result.ms);
  assert.ok(result.finalLagMs >= 0);
});
