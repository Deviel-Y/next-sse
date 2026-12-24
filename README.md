# next-server-events

Send live updates from your server to the browser in Next.js (App Router). It uses Server-Sent Events (SSE).

The package has two parts:

- `sseResponse`: sends messages from the server.
- `useSSE`: a React hook that receives messages in the browser.

## Install

```bash
npm install next-server-events
```

You need React 18 or newer. This package works with `import`, not with `require`.

## Usage

### 1. Send messages from the server

```ts
// app/api/events/route.ts
import { sseResponse } from "next-server-events/server";

// Next.js 14 needs this line. Remove it if you use cacheComponents.
export const dynamic = "force-dynamic";

export function GET() {
  return sseResponse((send) => {
    const timer = setInterval(() => send({ time: Date.now() }), 1000);

    // This runs when the user leaves the page
    return () => clearInterval(timer);
  });
}
```

### 2. Receive messages in the browser

```tsx
// app/page.tsx
"use client";

import { useSSE } from "next-server-events/client";

export default function Page() {
  const { data, state } = useSSE<{ time: number }>("/api/events");

  return (
    <p>
      {state}: {data?.time}
    </p>
  );
}
```

## API

### `sseResponse(subscribe, options?)`

Use it in a route handler. It returns a `Response` that stays open.

- `subscribe(send, close)` is your function. It runs one time for each connection. It must return a cleanup function, or a promise of one. See [Async setup](#async-setup). The cleanup function runs when the connection closes. Use it to stop timers and listeners.
- `send(data, options?)` sends a message to the browser. `data` can be any value that works with `JSON.stringify`. `undefined` is sent as `null`. After the connection closes, `send` does nothing. `options.event` is a name for the message. See [Named events](#named-events). `options.id` is an id for the message. See [Lost messages](#lost-messages).
- `close()` ends the connection from the server. The cleanup function runs, and `useSSE` changes `state` to `"closed"` and keeps the last `data`. The browser does not connect again.

```ts
return sseResponse((send, close) => {
  let progress = 0;
  const timer = setInterval(() => {
    progress += 10;
    send({ progress });
    if (progress === 100) close();
  }, 500);

  return () => clearInterval(timer);
});
```

If you use `EventSource` without `useSSE`, listen for the `close` event and call `eventSource.close()`. If you do not, the browser connects again.

The package also sends a small hidden message every 15 seconds. This keeps the connection open when there is no new data.

#### Async setup

`subscribe` can be `async`, for example to connect to a database or Redis:

```ts
return sseResponse(async (send) => {
  const subscription = await listenToNews((news) => send(news)); // your own function
  return () => subscription.stop();
});
```

You can call `send` before the setup ends. If the user leaves during the setup, the cleanup function runs when the setup ends.

If the setup fails, the connection breaks and the browser connects again. To send an error status like 500 instead, use `await` before you call `sseResponse`.

#### Lost messages

Give each message an `id`. When a connection breaks, the browser connects again and sends the last id it received in the `Last-Event-ID` header. After `pause` or `reconnect`, `useSSE` sends it in the URL instead, as `lastEventId`. Use it to send the messages that the user missed:

```ts
export async function GET(request: Request) {
  // check the header first, because it is newer
  const lastId =
    request.headers.get("Last-Event-ID") ??
    new URL(request.url).searchParams.get("lastEventId");
  // your own functions
  const missed = lastId ? await loadNewsAfter(lastId) : [];
  if (request.signal.aborted) return new Response(null); // the user already left

  return sseResponse((send) => {
    for (const news of missed) send(news, { id: news.id });
    return onNews((news) => send(news, { id: news.id }));
  });
}
```

- The package does not save messages. Keep them in your own database.
- The id comes from the browser, so check it like any other user input.
- A message that arrives between `loadNewsAfter` and `onNews` can still be lost.
- `useSSE` sends the id only when it opens a new connection. If another component keeps the shared connection open, messages sent during a pause are lost.
- `data` keeps only the newest message. Use `options.onMessage` to get every message you send again.

#### Slow clients

If a user's connection is slow, unsent messages wait in the server's memory. When more than 1 MB is waiting, the next message breaks the connection. The cleanup function runs, the waiting messages are deleted, and the browser connects again. Do not send more than the limit at once, or this can happen again and again.

Use `options.maxUnsentBytes` to change the limit. It must be more than 0:

```ts
return sseResponse(subscribe, { maxUnsentBytes: 5 * 1024 * 1024 }); // 5 MB
```

The limit is for each connection, so many slow users can use this much memory each.

### `useSSE<T>(url, options?)`

Use it in a client component. It opens the connection when the component appears on the page, and closes it when the component is removed. If `url` or `options.event` changes, it clears `data` and connects again.

| Returns     | Type                                                           | Description                                           |
| ----------- | -------------------------------------------------------------- | ----------------------------------------------------- |
| `data`      | `T \| null`                                                    | The newest message. It is `null` before the first one |
| `state`     | `"connecting" \| "open" \| "closed" \| "failed" \| "paused"` | The status of the connection                          |
| `reconnect` | `() => void`                                                   | Starts a new connection                               |

- `"connecting"`: the browser is connecting, or connecting again after a lost connection.
- `"open"`: the connection works.
- `"closed"`: the server called `close()`.
- `"failed"`: the browser could not connect and stopped trying, for example after a 401 or 500 response. The browser does not tell the hook the reason.
- `"paused"`: you set `options.pause` to `true`.

`T` is the TypeScript type of your message. The package does not check that the message really has this type.

`T` can also be a plain value, like a number or a string:

```tsx
const { data } = useSSE<number>("/api/count");

return <p>{data === null ? "Loading..." : data}</p>;
```

Compare with `null`, because `0`, `""` and `false` are real messages. If the server sends `null`, it looks the same as no message yet.

`options.withCredentials` sends cookies to a URL on another origin. It is `false` by default. See [Cookies on another origin](#cookies-on-another-origin).

`options.json` is `true` by default. Set it to `false` if the server does not send JSON, for example when it is not your server. Then each message is plain text:

```tsx
const { data } = useSSE<string>("https://example.com/events", { json: false });
```

You do not need it with `sseResponse`, because `send` always sends JSON.

`options.onMessage` is a function that runs one time for each new message. Use it when you need every message, like in a chat:

```tsx
const [messages, setMessages] = useState<string[]>([]);

useSSE<string>("/api/chat", {
  onMessage: (message) => setMessages((old) => [...old, message]),
});
```

It gets only the messages that arrive while the component is connected. A new function on every render does not start a new connection.

`options.pause` closes the connection while it is `true`, and connects again when it is `false`. It is `false` by default:

```tsx
const [pause, setPause] = useState(false);
const { data } = useSSE<number>("/api/count", { pause });

return (
  <button onClick={() => setPause(!pause)}>
    {pause ? "Resume" : "Pause"}: {data}
  </button>
);
```

`data` keeps the last message during a pause. Messages sent during a pause are lost, unless you [send them again](#lost-messages). After a pause, the browser makes a new connection, so `subscribe` runs again on the server. If another component uses the same URL, the shared connection stays open instead.

After `"closed"` or `"failed"`, the browser does not connect again. Call `reconnect` to start a new connection:

```tsx
const { data, state, reconnect } = useSSE<number>("/api/count");
const stopped = state === "closed" || state === "failed";

return (
  <>
    <p>{data}</p>
    {stopped && <button onClick={reconnect}>Reconnect</button>}
  </>
);
```

`data` keeps the last message, and `subscribe` runs again on the server. If the connection is open, `reconnect` closes it first, unless another component is using it. During a pause, it does not connect.

### Named events

Give a message a name to send different kinds of messages on one connection:

```ts
send({ count: 5 }, { event: "like" });
send({ text: "Nice!" }, { event: "comment" });
```

`options.event` chooses which name the hook receives:

```tsx
const like = useSSE<{ count: number }>("/api/events", { event: "like" });
const comment = useSSE<{ text: string }>("/api/events", { event: "comment" });
```

Both calls share one connection, and each keeps its own newest message. Without `options.event`, the hook receives only messages without a name.

The names `close`, `sse-name`, `open` and `error` are reserved, and a name cannot contain a line break. `send` throws an error for these names.

If a component starts to use a name while the connection is already open, `data` is the newest message with that name. `onMessage` runs only for the messages sent after that. For this, `sseResponse` sends a small hidden `sse-name` event before the first message of each name. With other servers, or with `json: false`, the component may get only the messages sent after that.

## Login and private data

The browser cannot send custom headers (like `Authorization`) with SSE. Use cookies instead. Check the user before you call `sseResponse`:

```ts
export async function GET(request: Request) {
  const session = await getSession(); // your own function
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (request.signal.aborted) return new Response(null); // the user already left

  return sseResponse((send) => {
    // ...
  });
}
```

### Cookies on another origin

For a URL on the same origin, like `/api/events`, the browser sends cookies automatically. If your API is on another origin, turn on `withCredentials`:

```tsx
useSSE<number>("https://api.example.com/count", { withCredentials: true });
```

The server must allow it with two headers:

```ts
const response = sseResponse((send) => {
  // ...
});
response.headers.set("Access-Control-Allow-Origin", "https://app.example.com");
response.headers.set("Access-Control-Allow-Credentials", "true");
return response;
```

- Write the exact origin of your page. Browsers do not accept `*` with cookies.
- Do not allow every origin. If you do, other websites can read your users' private data.
- If the two sites are completely different (`myapp.com` and `other.com`), the cookie also needs `SameSite=None; Secure`. Some browsers still block these cookies.

## Limits

- **Check `request.signal.aborted` if you use `await` before `sseResponse`.** If the user leaves during the `await`, Next.js does not close the stream, so the cleanup function never runs. See the example in [Login and private data](#login-and-private-data).
- **Each hook keeps only the newest message.** If many messages come very fast, your component may not show all of them. Use `options.onMessage` to get every message.
- **Lost messages are not sent again automatically.** If the connection breaks, the browser connects again. Messages sent during that time are lost, unless you [send them again](#lost-messages).
- **Some hosts close long connections.** For example, Vercel closes the connection when your function reaches its time limit.
- **Servers do not share messages.** If your app runs on more than one server, use a tool like Redis pub/sub to send messages to all users.
- **Each URL opens its own connection.** `useSSE` calls with the same URL and `withCredentials` value share one connection inside a tab. On HTTP/1.1, browsers allow about 6 connections per site, shared by all tabs. After that, new requests wait. HTTP/2 allows many more.

## License

MIT
