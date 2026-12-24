// "close" ends the stream, the browser itself fires "open" and "error"
const invalidEvent = /^(close|open|error)$|[\r\n]/;

export const sseResponse = (
  subscribe: (send: Send, close: Close) => CleanUp,
): Response => {
  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval>;
  let cleanup: CleanUp | undefined;
  let isClosed: boolean = false;

  const stop = () => {
    if (isClosed) return;
    isClosed = true;
    clearInterval(heartbeat);
    cleanup?.();
  };

  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      const write = (text: string) => {
        if (!isClosed) controller.enqueue(encoder.encode(text));
      };

      const close = () => {
        if (isClosed) return;
        write("event: close\ndata: null\n\n");
        controller.close();
        stop();
      };

      cleanup = subscribe((data, event = "") => {
        if (invalidEvent.test(event))
          throw new Error(`Invalid event name: ${event}`);

        const name = event && `event: ${event}\n`;
        write(`${name}data: ${JSON.stringify(data) ?? null}\n\n`);
      }, close);

      if (isClosed) return cleanup();

      heartbeat = setInterval(() => write(": ping\n\n"), 15_000);
    },

    cancel: stop,
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
    },
  });
};

export type Send = (data: unknown, event?: string) => void;
export type CleanUp = () => void;
export type Close = () => void;
