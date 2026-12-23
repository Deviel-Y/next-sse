"use client";

import { useEffect, useState } from "react";

export const useSSE = <T>(
  url: string,
  { withCredentials = false }: Options = {},
) => {
  const [data, setData] = useState<T | null>(null);
  const [state, setState] = useState<ConnectionState>("connecting");

  useEffect(() => {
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
      setData(null);
      setState("connecting");
      eventSource.close();
    };
  }, [url, withCredentials]);

  return { data, state };
};

type ConnectionState = "connecting" | "open" | "closed" | "failed";
type Options = { withCredentials?: boolean };
