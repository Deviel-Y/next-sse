import assert from "node:assert/strict";
import { test } from "node:test";
import { sseResponse } from "../dist/server.js";

test("sends messages and cleans up on disconnect", async () => {
  let cleaned = false;
  let send;
  const response = sseResponse((s) => {
    send = s;
    send({ text: "hello" });
    return () => {
      cleaned = true;
    };
  });

  const reader = response.body.getReader();
  const { value } = await reader.read();
  assert.equal(new TextDecoder().decode(value), 'data: {"text":"hello"}\n\n');

  await reader.cancel();
  assert.equal(cleaned, true);
  send("late"); // must not throw
});

test("sends null when the data has no JSON form", async () => {
  const response = sseResponse((send) => {
    send(undefined);
    return () => {};
  });

  const reader = response.body.getReader();
  const { value } = await reader.read();
  assert.equal(new TextDecoder().decode(value), "data: null\n\n");

  await reader.cancel();
});
