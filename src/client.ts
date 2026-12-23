"use client";

import { useCallback, useEffect, useState } from "react";

export const useSSE = <T>(
  url: string,
  { withCredentials = false, pause = false }: Options = {},
): Output<T> => {
  const [data, setData] = useState<T | null>(null);
  const [state, setState] = useState<ConnectionState>("connecting");
  const [attempt, setAttempt] = useState(0);
  const reconnect = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    if (pause) return;

    const eventSource = new EventSource(url, { withCredentials });

    eventSource.onopen = () => setState("open");
    eventSource.onmessage = (event) => setData(JSON.parse(event.data));
    eventSource.onerror = () =>
      setState(
        eventSource.readyState === EventSource.CLOSED ? "failed" : "connecting",
      );

    eventSource.addEventListener("close", () => {
      setState("closed");
      eventSource.close();
    });

    return () => {
      setState("connecting");
      eventSource.close();
    };
  }, [url, withCredentials, pause, attempt]);

  useEffect(() => setData(null), [withCredentials, url]);

  return { data, state: pause ? "paused" : state, reconnect };
};

type ConnectionState = "connecting" | "open" | "closed" | "failed" | "paused";
type Options = { withCredentials?: boolean; pause?: boolean };
type Output<T> = {
  data: T | null;
  state: ConnectionState;
  reconnect: () => void;
};
