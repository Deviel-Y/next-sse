# next-server-events

Send live updates from your server to the browser in Next.js (App Router). The user does not need to refresh the page.

It uses Server-Sent Events (SSE). With SSE, the browser opens one connection, and the server sends messages through it.

The package has two parts:

- `sseResponse` sends messages from the server.
- `useSSE` is a React hook. It receives the messages in the browser.

## Install

```bash
npm install next-server-events
```

You need React 18 or newer. Use `import`, not `require`.

See [what's new](https://github.com/Deviel-Y/next-server-events/releases) in each version.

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

## Server: `sseResponse(subscribe, options?)`

Use it in a route handler. It returns a `Response` that stays open.

`subscribe` is your function. It runs one time for each connection. It gets two functions:

| Function               | What it does                       |
| ---------------------- | ---------------------------------- |
| `send(data, options?)` | Sends a message to the browser     |
| `close()`              | Ends the connection                |

Your function must return a cleanup function. The cleanup function runs when the connection closes. Use it to stop timers and listeners.

### `send`

`data` can be any value that works with `JSON.stringify`. If you send `undefined`, the browser gets `null`. After the connection closes, `send` does nothing.

`send` has two options:

- `event`: a name for the message. See [Named events](#named-events).
- `id`: an id for the message. See [Lost messages](#lost-messages).

### `close`

Use `close` when you have no more messages:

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

After `close`:

- The cleanup function runs.
- In `useSSE`, `state` is `"closed"`, and `data` keeps the last message.
- The browser does not connect again.

### Async setup

Your function can be `async`. For example, you can connect to a database or Redis first:

```ts
return sseResponse(async (send) => {
  const subscription = await listenToNews((news) => send(news)); // your own function
  return () => subscription.stop();
});
```

- You can call `send` before the setup ends.
- If the user leaves during the setup, the cleanup function runs after the setup ends.
- If the setup fails, the connection breaks, and the browser connects again.

Do you want to send an error like 500 when something fails? Then use `await` before `sseResponse`, not inside it. See [Login and private data](#login-and-private-data) for an example.

### Slow clients

Some users have slow internet. Their messages wait in the memory of your server.

If 1 MB is waiting and you send one more message, the connection breaks. Then:

- The waiting messages are deleted.
- The cleanup function runs.
- The browser connects again.

You can change this limit with `maxUnsentBytes`. It must be more than 0:

```ts
return sseResponse(subscribe, { maxUnsentBytes: 5 * 1024 * 1024 }); // 5 MB
```

- The limit is for each connection. With 5 MB, 100 slow users can use about 500 MB.
- Do not send more than the limit at one time. If you do, the connection can break again and again.

## Browser: `useSSE<T>(url, options?)`

Use it in a client component. It connects when the component appears on the page. It disconnects when the component is removed.

`T` is the TypeScript type of your message. The package does not check that the message really has this type.

### What it returns

| Name        | Type                                                         | Description                                           |
| ----------- | ------------------------------------------------------------ | ----------------------------------------------------- |
| `data`      | `T \| null`                                                  | The newest message. It is `null` before the first one |
| `state`     | `"connecting" \| "open" \| "closed" \| "failed" \| "paused"` | The status of the connection                          |
| `reconnect` | `() => void`                                                 | Starts a new connection                               |

What each `state` means:

- `"connecting"`: the browser is trying to connect. You also see it after the internet connection is lost.
- `"open"`: the connection works.
- `"closed"`: the server called `close()`.
- `"failed"`: the browser could not connect, and it stopped trying. For example, the server sent a 401 or 500 error. The browser does not tell us the reason.
- `"paused"`: you set `pause` to `true`.

A message can also be a number, a string or a boolean:

```tsx
const { data } = useSSE<number>("/api/count");

return <p>{data === null ? "Loading..." : data}</p>;
```

Always compare with `null`, because `0`, `""` and `false` are real messages. If the server sends `null`, it looks the same as "no message yet".

### Options

| Option            | Default                 | What it does                                        |
| ----------------- | ----------------------- | --------------------------------------------------- |
| `onMessage`       | none                    | A function that runs one time for each new message  |
| `pause`           | `false`                 | Stops the connection while it is `true`             |
| `event`           | messages without a name | Receives only messages with this name               |
| `json`            | `true`                  | Set it to `false` to receive plain text             |
| `withCredentials` | `false`                 | Sends cookies to a URL on another origin            |

If you change `url` or `event`, `data` becomes `null`, and the hook connects again.

### Get every message

`data` keeps only the newest message. If you need all messages, use `onMessage`. For example, in a chat:

```tsx
const [messages, setMessages] = useState<string[]>([]);

useSSE<string>("/api/chat", {
  onMessage: (message) => setMessages((old) => [...old, message]),
});
```

It gets only the messages that arrive while the component is connected. It does not get older messages.

### Pause

```tsx
const [pause, setPause] = useState(false);
const { data } = useSSE<number>("/api/count", { pause });

return (
  <button onClick={() => setPause(!pause)}>
    {pause ? "Resume" : "Pause"}: {data}
  </button>
);
```

- During a pause, `data` keeps the last message.
- New messages are lost during a pause. Your server can [send them again](#lost-messages).
- After a pause, the browser opens a new connection, and `subscribe` runs again on the server.

If another component uses the same connection, the connection stays open during the pause.

### Reconnect

After `"closed"` or `"failed"`, the browser does not connect again. Call `reconnect` to try again:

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

- `data` keeps the last message.
- `subscribe` runs again on the server.
- If the connection is open, `reconnect` closes it first. But if another component uses it, it stays open.
- During a pause, `reconnect` does not connect.

### Plain text

`sseResponse` always sends JSON, so you do not need this option with it. Use `json: false` for other servers that send plain text:

```tsx
const { data } = useSSE<string>("https://example.com/events", { json: false });
```

## Named events

You can send different kinds of messages on one connection. Give each kind a name:

```ts
// server
send({ count: 5 }, { event: "like" });
send({ text: "Nice!" }, { event: "comment" });
```

In the browser, choose the name you want:

```tsx
const like = useSSE<{ count: number }>("/api/events", { event: "like" });
const comment = useSSE<{ text: string }>("/api/events", { event: "comment" });
```

Both hooks share one connection. Each hook keeps its own newest message. Without `event`, a hook receives only messages without a name.

**Names you cannot use:** `close`, `open`, `error` and `sse-name`. A name also cannot have a line break. `send` throws an error for these names.

**Components that appear later:** the connection may already be open when a component appears. Then `data` is the newest message with that name. `onMessage` runs only for the next messages.

To make this work, `sseResponse` sends a small hidden `sse-name` event before the first message of each name. It may not work with other servers or with `json: false`. Then the component gets only the next messages.

## Lost messages

When the connection breaks, the browser connects again. But the messages sent during that time are lost. Your server can send them again:

1. Give each message an `id`.
2. Save the messages, for example in a database. The package does not save them.
3. When the browser connects again, it sends the last `id` it received. Send all messages after that `id`.

```ts
export async function GET(request: Request) {
  // Check the header first, because it is newer
  const lastId =
    request.headers.get("Last-Event-ID") ??
    new URL(request.url).searchParams.get("lastEventId");

  // loadNewsAfter and onNews are your own functions
  const missed = lastId ? await loadNewsAfter(lastId) : [];
  if (request.signal.aborted) return new Response(null); // the user already left

  return sseResponse((send) => {
    for (const news of missed) send(news, { id: news.id });
    return onNews((news) => send(news, { id: news.id }));
  });
}
```

The last `id` can be in two places:

- In the `Last-Event-ID` header, when the browser connects again by itself.
- In the URL as `lastEventId`, after `pause` or `reconnect`.

Good to know:

- An `id` can be a string or a number. It cannot have a line break or a null character (`\0`). `send` throws an error for these ids.
- Users can change the `id` that the browser sends. Check it like any other user input.
- A message can still be lost if it arrives between `loadNewsAfter` and `onNews`.
- After a pause, the `id` is sent only if a new connection opens. If another component kept the connection open, the messages are lost.
- To show every message you send again, use `onMessage`. `data` keeps only the newest one.

## Login and private data

With SSE, the browser cannot send your own headers, like `Authorization`. Use cookies. Check the user before you call `sseResponse`:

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

**Do not forget the `request.signal.aborted` line** when you use `await` before `sseResponse`. The user can leave during the `await`. Without this line, the cleanup function never runs, and your timers and listeners do not stop.

### Cookies on another origin

If your API has the same origin as your page, like `/api/events`, the browser sends cookies automatically.

If your API is on another origin, use `withCredentials`:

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

- Write the exact origin of your page. `*` does not work with cookies.
- Do not allow every origin. If you do, other websites can read the private data of your users.
- If the two sites are completely different (`myapp.com` and `other.com`), the cookie also needs `SameSite=None; Secure`. Some browsers still block these cookies.

## Limits

- **Browsers limit the number of connections.** With HTTP/1.1, you can have about 6 connections to one site, for all tabs together. After that, new requests wait. HTTP/2 allows many more.
- **Components share a connection only inside one tab.** They must use the same URL and the same `withCredentials` value.
- **Some hosts close long connections.** For example, Vercel closes the connection when your function reaches its time limit. Then the browser connects again.
- **Servers do not share messages.** If your app runs on more than one server, use a tool like Redis pub/sub to send messages to all users.

## Using `EventSource` without `useSSE`

You can also read the messages with the browser's own `EventSource`. Listen for the `close` event and call `eventSource.close()`. If you do not, the browser connects again.

`sseResponse` also sends a small hidden message every 15 seconds. It keeps the connection open when there is no new data.

## License

MIT
