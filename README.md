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
- `send(data)` sends a message to the browser. `data` can be any value that works with `JSON.stringify`. `undefined` is sent as `null`. After the connection closes, `send` does nothing.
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

### `useSSE<T>(url)`

Use it in a client component. It opens the connection when the component appears on the page, and closes it when the component is removed. If `url` changes, it clears `data` and connects to the new URL.

| Returns | Type                                               | Description                                           |
| ------- | -------------------------------------------------- | ----------------------------------------------------- |
| `data`  | `T \| null`                                        | The newest message. It is `null` before the first one |
| `state` | `"connecting" \| "open" \| "closed" \| "failed"` | The status of the connection                          |

- `"connecting"`: the browser is connecting, or connecting again after a lost connection.
- `"open"`: the connection works.
- `"closed"`: the server called `close()`.
- `"failed"`: the browser could not connect and stopped trying, for example after a 401 or 500 response. The browser does not tell the hook the reason.

`T` is the TypeScript type of your message. The package does not check that the message really has this type.

`T` can also be a plain value, like a number or a string:

```tsx
const { data } = useSSE<number>("/api/count");

return <p>{data === null ? "Loading..." : data}</p>;
```

Compare with `null`, because `0`, `""` and `false` are real messages. If the server sends `null`, it looks the same as no message yet.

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

## Limits

- **The hook keeps only the newest message.** If many messages come very fast, your component may not show all of them.
- **Lost messages are not sent again.** If the connection breaks, the browser connects again. Messages sent during that time are lost.
- **Some hosts close long connections.** For example, Vercel closes the connection when your function reaches its time limit.
- **Servers do not share messages.** If your app runs on more than one server, use a tool like Redis pub/sub to send messages to all users.

## License

MIT
