"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { subscribe, type ConnectionState } from "./connection.js";

export const useSSE = <T>(
  url: string,
  {
    withCredentials = false,
    pause = false,
    event = "message",
    onMessage,
  }: Options<T> = {},
): Output<T> => {
  const [data, setData] = useState<T | null>(null);
  const [dataKey, setDataKey] = useState("");
  const [state, setState] = useState<ConnectionState>("connecting");
  const [attempt, setAttempt] = useState(0);
  const reconnect = useCallback(() => setAttempt((n) => n + 1), []);

  // data from another url or event must never show, not even for one render
  const key = `${withCredentials} ${event} ${url}`;

  // a new function on every render must not reconnect
  const latestOnMessage = useRef(onMessage);
  useEffect(() => {
    latestOnMessage.current = onMessage;
  });

  useEffect(() => {
    if (pause) return;

    const unsubscribe = subscribe<T>(
      url,
      withCredentials,
      event,
      ({ state, data, isNew }) => {
        setState(state);
        if (data === undefined) return;
        setData(data);
        setDataKey(key);
        if (isNew) latestOnMessage.current?.(data);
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

type Options<T> = {
  withCredentials?: boolean;
  pause?: boolean;
  event?: string;
  onMessage?: (data: T) => void;
};
type Output<T> = {
  data: T | null;
  state: ConnectionState | "paused";
  reconnect: () => void;
};
