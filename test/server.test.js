import assert from "node:assert/strict";
import { test } from "node:test";
import { sseResponse } from "../dist/server.js";

// sent before the first message of each name
const newName = (name) => `event: sse-name\ndata: "${name}"\n\n`;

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
  assert.equal(new TextDecoder().decode(value), newName("message") + 'data: {"text":"hello"}\n\n');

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
  assert.equal(new TextDecoder().decode(value), newName("message") + "data: null\n\n");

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
      newName("message") + "data: 1\n\nevent: close\ndata: null\n\n",
    );
    assert.equal(cleaned, 1);
  }
});

test("sends named events and rejects unsafe names", async () => {
  const response = sseResponse((send, close) => {
    send(1, { event: "like" });
    for (const name of ["close", "sse-name", "open", "error", "a\nb", "a\rb"])
      assert.throws(() => send(1, { event: name }), /Invalid event name/);
    close();
    return () => {};
  });

  assert.equal(
    await response.text(),
    newName("like") + "event: like\ndata: 1\n\nevent: close\ndata: null\n\n",
  );
});

test("waits for an async setup", async () => {
  let cleaned = 0;
  let finish;
  const response = sseResponse(async (send) => {
    send("before");
    await new Promise((resolve) => (finish = resolve));
    send("after");
    return () => cleaned++;
  });

  const reader = response.body.getReader();
  const read = async () => new TextDecoder().decode((await reader.read()).value);
  assert.equal(await read(), newName("message") + 'data: "before"\n\n'); // sent during the setup
  finish();
  assert.equal(await read(), 'data: "after"\n\n');

  await new Promise(setImmediate);
  await reader.cancel();
  assert.equal(cleaned, 1);
});

test("cleans up when the user leaves during an async setup", async () => {
  let cleaned = 0;
  let finish;
  const response = sseResponse(async () => {
    await new Promise((resolve) => (finish = resolve));
    return () => cleaned++;
  });

  await response.body.cancel();
  assert.equal(cleaned, 0);
  finish();
  await new Promise(setImmediate);
  assert.equal(cleaned, 1);
});

test("breaks the stream when an async setup fails", async () => {
  let send;
  const response = sseResponse(async (s) => {
    send = s;
    throw new Error("no database");
  });

  await assert.rejects(response.text(), /no database/);
  send("late"); // must not throw
});

test("sends ids and rejects unsafe ones", async () => {
  const response = sseResponse((send, close) => {
    send(1, { id: 0 });
    send(2, { event: "like", id: "b" });
    for (const id of ["a\nb", "a\rb", "a\0b"])
      assert.throws(() => send(1, { id }), /Invalid id/);
    close();
    return () => {};
  });

  assert.equal(
    await response.text(),
    newName("message") +
      "id: 0\ndata: 1\n\n" +
      newName("like") +
      "event: like\nid: b\ndata: 2\n\nevent: close\ndata: null\n\n",
  );
});

test("disconnects a client that reads too slowly", async () => {
  let cleaned = 0;
  let send;
  const response = sseResponse((s) => {
    send = s;
    return () => cleaned++;
  });
  const big = "x".repeat(600 * 1024);

  const reader = response.body.getReader();
  for (let i = 0; i < 5; i++) {
    send(big);
    await reader.read(); // keeps up, so no limit is reached
  }
  assert.equal(cleaned, 0);

  send(big);
  send(big);
  assert.equal(cleaned, 0);
  send(big); // more than 1 MB is waiting
  assert.equal(cleaned, 1);
  send(big); // must not throw
  await assert.rejects(reader.read(), /too slowly/);
});

test("close still works when too much is waiting", async () => {
  const response = sseResponse((send, close) => {
    send("x".repeat(1024 * 1024));
    close();
    return () => {};
  });
  assert.match(await response.text(), /event: close\ndata: null\n\n$/);
});

test("works without a cleanup function", async () => {
  for (const subscribe of [
    (send, close) => {
      send(1);
      close();
    },
    async (send, close) => {
      send(1);
      close();
    },
  ])
    assert.match(await sseResponse(subscribe).text(), /\n\ndata: 1\n\n/);

  await sseResponse(() => {}).body.cancel(); // must not throw
});

test("maxUnsentBytes changes the limit for slow clients", async () => {
  let cleaned = 0;
  const response = sseResponse(
    (send) => {
      for (let i = 0; i < 3; i++) send("x".repeat(100));
      return () => cleaned++;
    },
    { maxUnsentBytes: 150 },
  );

  assert.equal(cleaned, 1);
  await assert.rejects(response.text(), /too slowly/);
});
