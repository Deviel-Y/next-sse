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

test("close ends the stream and cleans up once", async () => {
  for (const closeNow of [true, false]) {
    let cleaned = 0;
    let close;
    const response = sseResponse((send, c) => {
      close = c;
      send(1);
      if (closeNow) close(); // before cleanup exists
      return () => cleaned++;
    });
    close();
    close(); // must not throw

    assert.equal(
      await response.text(), // resolves only when the stream ends
      "data: 1\n\nevent: close\ndata: null\n\n",
    );
    assert.equal(cleaned, 1);
  }
});

test("sends named events and rejects unsafe names", async () => {
  const response = sseResponse((send, close) => {
    send(1, "like");
    for (const name of ["close", "open", "error", "a\nb", "a\rb"])
      assert.throws(() => send(1, name), /Invalid event name/);
    close();
    return () => {};
  });

  assert.equal(
    await response.text(),
    "event: like\ndata: 1\n\nevent: close\ndata: null\n\n",
  );
});
