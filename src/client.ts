"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { subscribe, type ConnectionState } from "./connection.js";

/**
 * Receives live messages from the server. Calls with the same `url` and
 * `withCredentials` share one connection inside a browser tab.
 *
 * @param url The address of the route that returns `sseResponse`.
 * @param options Optional settings: `event`, `json`, `onMessage`, `pause`
 * and `withCredentials`.
 * @returns The newest message (`data`), the connection status (`state`) and a
 * function that starts a new connection (`reconnect`).
 *
 * @example
 * const { data, state } = useSSE<{ time: number }>("/api/events");
 */
export const useSSE = <T>(
  url: string,
  {
    withCredentials = false,
    pause = false,
    event = "message",
    json = true,
    onMessage,
  }: Options<T> = {},
): Output<T> => {
  const [data, setData] = useState<T | null>(null);
  const [dataKey, setDataKey] = useState("");
  const [state, setState] = useState<ConnectionState>("connecting");
  const [attempt, setAttempt] = useState(0);
  const reconnect = useCallback(() => setAttempt((n) => n + 1), []);

  // data from another url or event must never show, not even for one render
  const key = `${withCredentials} ${json} ${event} ${url}`;

  // sent after a pause or reconnect, so the server knows what was missed
  const last = useRef({ key, id: "" });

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
      json,
      last.current.key === key ? last.current.id : "",
      ({ state, data, isNew, lastId }) => {
        last.current = { key, id: lastId };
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
  }, [url, withCredentials, event, json, pause, attempt]);

  return {
    data: dataKey === key ? data : null,
    state: pause ? "paused" : state,
    reconnect,
  };
};

type Options<T> = {
  /** Sends cookies to a URL on another origin. The default is `false`. */
  withCredentials?: boolean;
  /** Closes the connection while it is `true`. The default is `false`. */
  pause?: boolean;
  /** Receives only messages with this name. The default is messages without a name. */
  event?: string;
  /** Set it to `false` to get messages as plain text. The default is `true`. */
  json?: boolean;
  /** Runs one time for each new message. */
  onMessage?: (data: T) => void;
};
type Output<T> = {
  data: T | null;
  state: ConnectionState | "paused";
  reconnect: () => void;
};
