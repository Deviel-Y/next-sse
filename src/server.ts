// "close" ends the stream, "sse-name" tells useSSE about a new event name,
// the browser itself fires "open" and "error"
const invalidEvent = /^(close|sse-name|open|error)$|[\r\n]/;
const invalidId = /[\r\n\0]/;

/**
 * Creates a `Response` that stays open and sends live messages to the browser.
 * Return it from a route handler.
 *
 * @param subscribe Runs one time for each connection. Call `send` to send a
 * message and `close` to end the connection. Return a cleanup function, or a
 * promise of one. It runs when the connection closes.
 * @param options Optional settings, like `maxUnsentBytes`.
 *
 * @example
 * sseResponse((send) => {
 *   const timer = setInterval(() => send({ time: Date.now() }), 1000);
 *   return () => clearInterval(timer);
 * });
 */
export const sseResponse = (
  subscribe: (send: Send, close: Close) => CleanUp | Promise<CleanUp>,
  options: Options = {},
): Response => {
  const { maxUnsentBytes = 1024 * 1024 } = options;
  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval>;
  let cleanup: CleanUp | undefined;
  let isClosed: boolean = false;
  const usedNames = new Set<string>();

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

            // useSSE can save the newest message only for names it knows
            const usedName = event || "message";
            const newName = usedNames.has(usedName)
              ? ""
              : `event: sse-name\ndata: ${JSON.stringify(usedName)}\n\n`;
            usedNames.add(usedName);

            const name = event && `event: ${event}\n`;
            const idLine = id === "" ? "" : `id: ${id}\n`;
            const text = JSON.stringify(data) ?? null;
            write(`${newName}${name}${idLine}data: ${text}\n\n`);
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

export type Options = {
  /**
   * How many bytes can wait in memory for a slow client before the connection
   * breaks. Must be more than 0. The default is 1 MB.
   */
  maxUnsentBytes?: number;
};
export type Send = (
  data: unknown,
  options?: { event?: string; id?: string | number },
) => void;
export type CleanUp = () => void;
export type Close = () => void;
