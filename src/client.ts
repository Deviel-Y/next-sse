"use client";

import { useCallback, useEffect, useState } from "react";
import { subscribe, type ConnectionState } from "./connection.js";

export const useSSE = <T>(
  url: string,
  { withCredentials = false, pause = false, event = "message" }: Options = {},
): Output<T> => {
  const [data, setData] = useState<T | null>(null);
  const [state, setState] = useState<ConnectionState>("connecting");
  const [attempt, setAttempt] = useState(0);
  const reconnect = useCallback(() => setAttempt((n) => n + 1), []);

  // must run before the next effect, which may restore the newest message
  useEffect(() => setData(null), [withCredentials, url, event]);

  useEffect(() => {
    if (pause) return;

    const unsubscribe = subscribe<T>(
      url,
      withCredentials,
      event,
      ({ state, data }) => {
        setState(state);
        if (data !== undefined) setData(data);
      },
    );

    return () => {
      setState("connecting");
      unsubscribe();
    };
  }, [url, withCredentials, event, pause, attempt]);

  return { data, state: pause ? "paused" : state, reconnect };
};

type Options = { withCredentials?: boolean; pause?: boolean; event?: string };
type Output<T> = {
  data: T | null;
  state: ConnectionState | "paused";
  reconnect: () => void;
};
