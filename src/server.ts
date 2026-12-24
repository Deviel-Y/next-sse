// "close" ends the stream, the browser itself fires "open" and "error"
const invalidEvent = /^(close|open|error)$|[\r\n]/;
const invalidId = /[\r\n\0]/;

export const sseResponse = (
  subscribe: (send: Send, close: Close) => CleanUp | Promise<CleanUp>,
  options: Options = {},
): Response => {
  const { maxUnsentBytes = 1024 * 1024 } = options;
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

  const stream = new ReadableStream<Uint8Array>(
    {
      start: (controller) => {
        const write = (text: string) => {
          if (isClosed) return;
          if (controller.desiredSize! <= 0) {
            // also frees the unsent messages, and the browser connects again
            controller.error(new Error("The client reads too slowly"));
            return stop();
          }
          controller.enqueue(encoder.encode(text));
        };

        const close = () => {
          if (isClosed) return;
          controller.enqueue(encoder.encode("event: close\ndata: null\n\n"));
          controller.close();
          stop();
        };

        const cleanupOrPromise = subscribe(
          (data, { event = "", id = "" } = {}) => {
            if (invalidEvent.test(event))
              throw new Error(`Invalid event name: ${event}`);
            if (invalidId.test(`${id}`)) throw new Error(`Invalid id: ${id}`);

            const name = event && `event: ${event}\n`;
            const idLine = id === "" ? "" : `id: ${id}\n`;
            write(`${name}${idLine}data: ${JSON.stringify(data) ?? null}\n\n`);
          },
          close,
        );

        if (!isClosed)
          heartbeat = setInterval(() => write(": ping\n\n"), 15_000);

        // the connection may close before the setup ends
        const finishSetup = (returnedCleanup?: CleanUp) => {
          if (isClosed) returnedCleanup?.();
          else cleanup = returnedCleanup;
        };

        // JavaScript users may return nothing
        if (!cleanupOrPromise || typeof cleanupOrPromise === "function")
          return finishSetup(cleanupOrPromise);

        return cleanupOrPromise.then(finishSetup).catch((error) => {
          stop();
          throw error; // breaks the stream, so the browser connects again
        });
      },

      cancel: stop,
    },
    new ByteLengthQueuingStrategy({ highWaterMark: maxUnsentBytes }),
  );

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no", // nginx must not hold messages back
    },
  });
};

export type Options = { maxUnsentBytes?: number };
export type Send = (
  data: unknown,
  options?: { event?: string; id?: string | number },
) => void;
export type CleanUp = () => void;
export type Close = () => void;
