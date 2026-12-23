"use client";

import { useEffect, useState } from "react";

export const useSSE = <T extends object>(url: string) => {
  const [data, setData] = useState<T | null>(null);
  const [state, setState] = useState<ConnectionState>("connecting");

  useEffect(() => {
    const eventSource = new EventSource(url);

    eventSource.onopen = () => setState("open");
    eventSource.onmessage = (event) => setData(JSON.parse(event.data));
    eventSource.onerror = () =>
      setState(
        eventSource.readyState === EventSource.CLOSED ? "closed" : "connecting",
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
  }, [url]);

  return { data, state };
};

type ConnectionState = "connecting" | "open" | "closed";
