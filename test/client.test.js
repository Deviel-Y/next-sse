import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";

// react-dom looks for these when it is imported
const { window } = new JSDOM();
globalThis.window = window;
globalThis.document = window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { createRoot } = await import("react-dom/client");
const { useSSE } = await import("../dist/client.js");

// jsdom has no EventSource
class FakeEventSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static all = [];

  readyState = FakeEventSource.CONNECTING;

  constructor(url, options) {
    this.url = url;
    this.withCredentials = options.withCredentials;
    FakeEventSource.all.push(this);
  }

  listeners = {};

  addEventListener(name, listener) {
    const previous = this.listeners[name];
    this.listeners[name] = (event) => {
      previous?.(event);
      listener(event);
    };
  }

  open() {
    this.readyState = FakeEventSource.OPEN;
    this.onopen();
  }

  message(data, event = "message", lastEventId = "") {
    this.listeners[event]?.({ data: JSON.stringify(data), lastEventId });
  }

  error(readyState) {
    this.readyState = readyState;
    this.onerror();
  }

  close() {
    this.readyState = FakeEventSource.CLOSED;
  }
}
globalThis.EventSource = FakeEventSource;

let root;
let result;
let reconnect;

const Probe = ({ url, options }) => {
  ({ reconnect, ...result } = useSSE(url, options));
  return null;
};
const render = (url, options) =>
  act(() => root.render(createElement(Probe, { url, options })));

beforeEach(() => {
  FakeEventSource.all = [];
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));

test("starts connecting, then opens and keeps the newest message", async () => {
  await render("/a");
  const [source] = FakeEventSource.all;
  assert.equal(source.url, "/a");
  assert.deepEqual(result, { data: null, state: "connecting" });

  await act(() => source.open());
  assert.deepEqual(result, { data: null, state: "open" });

  await act(() => source.message({ n: 1 }));
  await act(() => source.message({ n: 2 }));
  assert.deepEqual(result, { data: { n: 2 }, state: "open" });
});

test("shows if the browser is reconnecting or has given up", async () => {
  await render("/a");
  const [source] = FakeEventSource.all;
  await act(() => source.open());

  await act(() => source.error(FakeEventSource.CONNECTING));
  assert.equal(result.state, "connecting");

  await act(() => source.error(FakeEventSource.CLOSED));
  assert.equal(result.state, "failed");
});

test("connects again only when the url changes", async () => {
  await render("/a");
  await act(() => FakeEventSource.all[0].open());
  await act(() => FakeEventSource.all[0].message({ n: 1 }));

  await render("/a");
  assert.equal(FakeEventSource.all.length, 1);
  assert.deepEqual(result.data, { n: 1 });

  await render("/b");
  const [first, second] = FakeEventSource.all;
  assert.equal(FakeEventSource.all.length, 2);
  assert.equal(first.readyState, FakeEventSource.CLOSED);
  assert.equal(second.url, "/b");
  assert.deepEqual(result, { data: null, state: "connecting" });
});

test("closes the connection on unmount", async () => {
  await render("/a");
  await act(() => root.unmount());
  assert.equal(FakeEventSource.all[0].readyState, FakeEventSource.CLOSED);
});

test("stops when the server closes the stream", async () => {
  await render("/a");
  const [source] = FakeEventSource.all;
  await act(() => source.open());
  await act(() => source.message({ n: 1 }));

  await act(() => source.listeners.close());
  assert.equal(source.readyState, FakeEventSource.CLOSED);
  assert.deepEqual(result, { data: { n: 1 }, state: "closed" });
});

test("keeps plain values, even falsy ones", async () => {
  await render("/a");
  const [source] = FakeEventSource.all;

  for (const value of [5, 0, "", false]) {
    await act(() => source.message(value));
    assert.equal(result.data, value);
  }
});

test("sends cookies to other origins only when asked", async () => {
  await render("/a");
  assert.equal(FakeEventSource.all[0].withCredentials, false);

  await render("/a", { withCredentials: true });
  assert.equal(FakeEventSource.all[1].withCredentials, true);

  // a new but equal options object must not reconnect
  await render("/a", { withCredentials: true });
  assert.equal(FakeEventSource.all.length, 2);
});

test("pausing disconnects but keeps the data", async () => {
  await render("/a", { pause: true });
  assert.equal(FakeEventSource.all.length, 0);
  assert.deepEqual(result, { data: null, state: "paused" });

  await render("/a", { pause: false });
  const [first] = FakeEventSource.all;
  assert.equal(result.state, "connecting");
  await act(() => first.open());
  await act(() => first.message({ n: 1 }));

  await render("/a", { pause: true });
  assert.equal(first.readyState, FakeEventSource.CLOSED);
  assert.deepEqual(result, { data: { n: 1 }, state: "paused" });

  await render("/a", { pause: false });
  assert.equal(FakeEventSource.all.length, 2);
  assert.deepEqual(result, { data: { n: 1 }, state: "connecting" });

  // a new url clears the data, even while paused
  await render("/a", { pause: true });
  await render("/b", { pause: true });
  assert.deepEqual(result, { data: null, state: "paused" });
});

test("reconnects after the stream closed or failed", async () => {
  await render("/a");
  const firstReconnect = reconnect;
  const [first] = FakeEventSource.all;
  await act(() => first.open());
  await act(() => first.message({ n: 1 }));
  await act(() => first.listeners.close());
  assert.equal(result.state, "closed");

  await act(() => reconnect());
  assert.equal(FakeEventSource.all.length, 2);
  assert.deepEqual(result, { data: { n: 1 }, state: "connecting" });

  await act(() => FakeEventSource.all[1].error(FakeEventSource.CLOSED));
  assert.equal(result.state, "failed");

  await act(() => reconnect());
  await act(() => FakeEventSource.all[2].open());
  assert.equal(result.state, "open");

  // the same function on every render, safe in a dependency list
  assert.equal(reconnect, firstReconnect);
});

test("shares one connection between calls with the same url", async () => {
  const results = {};
  const Named = ({ name }) => {
    results[name] = useSSE("/a");
    return null;
  };
  const show = (...names) =>
    act(() =>
      root.render(names.map((name) => createElement(Named, { key: name, name }))),
    );

  await show("x");
  const [source] = FakeEventSource.all;
  await act(() => source.open());
  await act(() => source.message(1));

  // a late caller gets the state and the newest message
  await show("x", "y");
  assert.equal(FakeEventSource.all.length, 1);
  assert.equal(results.y.state, "open");
  assert.equal(results.y.data, 1);

  await act(() => source.message(2));
  assert.equal(results.x.data, 2);
  assert.equal(results.y.data, 2);

  await show("y");
  assert.equal(source.readyState, FakeEventSource.OPEN);
  await show();
  assert.equal(source.readyState, FakeEventSource.CLOSED);

  await show("x", "y");
  const second = FakeEventSource.all[1];
  await act(() => second.listeners.close());
  assert.equal(results.x.state, "closed");
  assert.equal(results.y.state, "closed");

  await act(() => results.x.reconnect());
  await act(() => results.y.reconnect());
  assert.equal(FakeEventSource.all.length, 3);
});

test("keeps the newest message of each event name on one connection", async () => {
  const results = {};
  const Named = ({ event }) => {
    results[event] = useSSE("/a", { event });
    return null;
  };
  await act(() =>
    root.render(
      ["message", "like"].map((event) =>
        createElement(Named, { key: event, event }),
      ),
    ),
  );
  assert.equal(FakeEventSource.all.length, 1);
  const [source] = FakeEventSource.all;

  await act(() => source.message(1));
  assert.equal(results.message.data, 1);
  assert.equal(results.like.data, null);

  await act(() => source.message(2, "like"));
  assert.equal(results.message.data, 1);
  assert.equal(results.like.data, 2);
});

test("clears the data when the event name changes", async () => {
  await render("/a", { event: "like" });
  await act(() => FakeEventSource.all[0].message(1, "like"));
  assert.equal(result.data, 1);

  await render("/a", { event: "comment" });
  assert.equal(result.data, null);
});

test("never shows data from another url or event", async () => {
  const seen = [];
  const Recorder = ({ url, event }) => {
    seen.push(useSSE(url, { event }).data);
    return null;
  };
  const show = (url, event) =>
    act(() => root.render(createElement(Recorder, { url, event })));

  await show("/a");
  await act(() => FakeEventSource.all.at(-1).message(1));
  assert.equal(seen.at(-1), 1);

  seen.length = 0;
  await show("/b");
  await show("/b", "like");
  assert.ok(seen.every((data) => data === null));
});

test("an old connection does not remove a newer one", async () => {
  const results = {};
  const Named = ({ name }) => {
    results[name] = useSSE("/a");
    return null;
  };
  const show = (...names) =>
    act(() =>
      root.render(names.map((name) => createElement(Named, { key: name, name }))),
    );

  await show("x", "y");
  await act(() => FakeEventSource.all[0].listeners.close());
  await act(() => results.x.reconnect());
  await show("x"); // y leaves the old connection
  await show("x", "z"); // z shares the new one
  assert.equal(FakeEventSource.all.length, 2);
});

test("calls onMessage once for every message", async () => {
  const got = [];
  const options = (tag) => ({ onMessage: (data) => got.push([tag, data]) });

  await render("/a", options("first"));
  const [source] = FakeEventSource.all;
  await act(() => {
    source.open();
    source.message(1);
    source.message(1); // the same value is still a new message
    source.message(null);
    source.message("other", "like");
  });
  await act(() => source.error(FakeEventSource.CONNECTING)); // not a message
  assert.deepEqual(got, [["first", 1], ["first", 1], ["first", null]]);

  // a new function is used without a new connection
  await render("/a", options("second"));
  await act(() => source.message(2));
  assert.equal(FakeEventSource.all.length, 1);
  assert.deepEqual(got.at(-1), ["second", 2]);
  assert.equal(got.length, 4);
});

test("onMessage works on a shared connection", async () => {
  const got = { x: [], y: [], like: [] };
  const Named = ({ name, event }) => {
    useSSE("/a", { event, onMessage: (data) => got[name].push(data) });
    return null;
  };
  const x = createElement(Named, { key: "x", name: "x" });
  const y = createElement(Named, { key: "y", name: "y" });
  const like = createElement(Named, { key: "l", name: "like", event: "like" });

  await act(() => root.render([x, like]));
  const [source] = FakeEventSource.all;
  await act(() => source.message(1));
  await act(() => root.render([x, like, y])); // too late for the first message
  await act(() => source.message(2));
  await act(() => source.message(3, "like"));
  assert.equal(FakeEventSource.all.length, 1);
  assert.deepEqual(got, { x: [1, 2], y: [2], like: [3] });
});

test("json: false gives the text as it is", async () => {
  const got = [];
  const onMessage = (text) => got.push(text);
  await render("/a", { json: false, onMessage });
  const [source] = FakeEventSource.all;

  await act(() => source.listeners.message({ data: "hello" }));
  assert.equal(result.data, "hello");
  await act(() => source.listeners.message({ data: "5" }));
  assert.equal(result.data, "5"); // not the number 5
  assert.deepEqual(got, ["hello", "5"]);
});

test("one connection can give both JSON and text", async () => {
  const results = {};
  const got = [];
  const Named = ({ json }) => {
    results[json] = useSSE("/a", { json, onMessage: (data) => got.push(data) });
    return null;
  };
  await act(() =>
    root.render(
      [true, false].map((json) =>
        createElement(Named, { key: String(json), json }),
      ),
    ),
  );
  await act(() => FakeEventSource.all[0].message({ n: 1 }));

  assert.equal(FakeEventSource.all.length, 1);
  assert.deepEqual(results.true.data, { n: 1 });
  assert.equal(results.false.data, '{"n":1}');
  assert.deepEqual(got, [{ n: 1 }, '{"n":1}']);
});

test("a late component gets the newest message of a new event name", async () => {
  const results = {};
  const got = [];
  const Named = ({ event }) => {
    const onMessage = (data) => got.push([event, data]);
    results[event] = useSSE("/a", { event, onMessage });
    return null;
  };
  const show = (...events) =>
    act(() =>
      root.render(
        events.map((event) => createElement(Named, { key: event, event })),
      ),
    );

  await show("like");
  const [source] = FakeEventSource.all;
  await act(() => {
    source.message("comment", "sse-name");
    source.message(1, "comment");
    source.message(2, "comment");
  });

  await show("like", "comment");
  assert.equal(FakeEventSource.all.length, 1);
  assert.equal(results.comment.data, 2);
  assert.deepEqual(got, []); // it is not a new message

  await act(() => source.message(3, "comment"));
  assert.deepEqual(got, [["comment", 3]]);
});

test("sends the last id after a pause and a reconnect", async () => {
  const lastUrl = () => FakeEventSource.all.at(-1).url;
  const receive = (id) =>
    act(() => FakeEventSource.all.at(-1).message(1, "message", id));

  await render("/a");
  assert.equal(lastUrl(), "/a");
  await receive("5&6");

  await render("/a", { pause: true });
  await render("/a");
  assert.equal(lastUrl(), "/a?lastEventId=5%266");

  await receive(""); // a message without an id keeps the last id
  await act(() => reconnect());
  assert.equal(lastUrl(), "/a?lastEventId=5%266");

  await receive("7");
  await act(() => reconnect());
  assert.equal(lastUrl(), "/a?lastEventId=7");

  // the id belongs to the old url and event
  await render("/b?x=1");
  assert.equal(lastUrl(), "/b?x=1");
  await receive("1");
  await act(() => reconnect());
  assert.equal(lastUrl(), "/b?x=1&lastEventId=1");
  await render("/b?x=1", { event: "like" });
  assert.equal(lastUrl(), "/b?x=1");
});

test("a paused component keeps its own last id", async () => {
  const Named = ({ pause }) => {
    useSSE("/a", { pause });
    return null;
  };
  const show = (pauseX, pauseY) =>
    act(() =>
      root.render([
        createElement(Named, { key: "x", pause: pauseX }),
        createElement(Named, { key: "y", pause: pauseY }),
      ]),
    );

  await show(false, false);
  const [source] = FakeEventSource.all;
  await act(() => source.message(1, "message", "1"));
  await show(true, false);
  await act(() => source.message(2, "message", "2"));
  await show(true, true);
  await show(false, true);
  assert.equal(FakeEventSource.all[1].url, "/a?lastEventId=1");
});
