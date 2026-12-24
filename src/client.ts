"use client";

import { useCallback, useEffect, useState } from "react";
import { subscribe, type ConnectionState } from "./connection.js";

export const useSSE = <T>(
  url: string,
  { withCredentials = false, pause = false, event = "message" }: Options = {},
): Output<T> => {
  const [data, setData] = useState<T | null>(null);
  const [dataKey, setDataKey] = useState("");
  const [state, setState] = useState<ConnectionState>("connecting");
  const [attempt, setAttempt] = useState(0);
  const reconnect = useCallback(() => setAttempt((n) => n + 1), []);

  // data from another url or event must never show, not even for one render
  const key = `${withCredentials} ${event} ${url}`;

  useEffect(() => {
    if (pause) return;

    const unsubscribe = subscribe<T>(
      url,
      withCredentials,
      event,
      ({ state, data }) => {
        setState(state);
        if (data === undefined) return;
        setData(data);
        setDataKey(key);
      },
    );

    return () => {
      setState("connecting");
      unsubscribe();
    };
  }, [url, withCredentials, event, pause, attempt]);

  return {
    data: dataKey === key ? data : null,
    state: pause ? "paused" : state,
    reconnect,
  };
};

type Options = { withCredentials?: boolean; pause?: boolean; event?: string };
type Output<T> = {
  data: T | null;
  state: ConnectionState | "paused";
  reconnect: () => void;
};
