export const sseResponse = (subscribe: (send: Send) => CleanUp): Response => {
  const encoder = new TextEncoder();
  let heartbeat: ReturnType<typeof setInterval>;
  let cleanup: CleanUp;
  let isClosed: boolean = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (text: string) => {
        if (!isClosed) controller.enqueue(encoder.encode(text));
      };

      cleanup = subscribe((data) =>
        write(`data: ${JSON.stringify(data) ?? null}\n\n`),
      );

      heartbeat = setInterval(() => write(": ping\n\n"), 15_000);
    },

    cancel() {
      isClosed = true;
      clearInterval(heartbeat);
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
    },
  });
};

export type Send = (data: unknown) => void;
export type CleanUp = () => void;
