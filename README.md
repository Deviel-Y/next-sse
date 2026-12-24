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

### `sseResponse(subscribe)`

Use it in a route handler. It returns a `Response` that stays open.

- `subscribe(send, close)` is your function. It runs one time for each connection. It must return a cleanup function. The cleanup function runs when the connection closes. Use it to stop timers and listeners.
- `send(data, event?)` sends a message to the browser. `data` can be any value that works with `JSON.stringify`. `undefined` is sent as `null`. After the connection closes, `send` does nothing. `event` is an optional name for the message. See [Named events](#named-events).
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

`data` keeps the last message during a pause. Messages sent during a pause are lost. After a pause, the browser makes a new connection, so `subscribe` runs again on the server. If another component uses the same URL, the shared connection stays open instead.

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
send({ count: 5 }, "like");
send({ text: "Nice!" }, "comment");
```

`options.event` chooses which name the hook receives:

```tsx
const like = useSSE<{ count: number }>("/api/events", { event: "like" });
const comment = useSSE<{ text: string }>("/api/events", { event: "comment" });
```

Both calls share one connection, and each keeps its own newest message. Without `options.event`, the hook receives only messages without a name.

The names `close`, `open` and `error` are reserved, and a name cannot contain a line break. `send` throws an error for these names.

If a component starts to use a new name while the connection is already open, it gets only the messages sent after that.

## Login and private data

The browser cannot send custom headers (like `Authorization`) with SSE. Use cookies instead. Check the user before you call `sseResponse`:

```ts
export async function GET() {
  const session = await getSession(); // your own function
  if (!session) return new Response("Unauthorized", { status: 401 });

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

- **Each hook keeps only the newest message.** If many messages come very fast, your component may not show all of them.
- **Lost messages are not sent again.** If the connection breaks, the browser connects again. Messages sent during that time are lost.
- **Some hosts close long connections.** For example, Vercel closes the connection when your function reaches its time limit.
- **Servers do not share messages.** If your app runs on more than one server, use a tool like Redis pub/sub to send messages to all users.
- **Each URL opens its own connection.** `useSSE` calls with the same URL and `withCredentials` value share one connection inside a tab. On HTTP/1.1, browsers allow about 6 connections per site, shared by all tabs. After that, new requests wait. HTTP/2 allows many more.
- **`subscribe` cannot be `async`.** It must return the cleanup function, not a promise. If you need to load something first, use `await` before you call `sseResponse`.

## License

MIT
