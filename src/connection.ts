const connections = new Map<string, Connection>();

export const subscribe = <T>(
  url: string,
  withCredentials: boolean,
  event: string,
  json: boolean,
  listener: Listener<T>,
) => {
  const key = `${withCredentials} ${url}`;
  const connection = getConnection(key, url, withCredentials);
  const { source, data, listeners } = connection;
  const dataKey = saveNewest(connection, event, json);
  const notify = (newKey?: string) =>
    listener({
      state: connection.state,
      data: data.get(dataKey),
      isNew: newKey === dataKey,
    });

  listeners.add(notify);
  notify();

  return () => {
    listeners.delete(notify);
    if (listeners.size > 0) return;
    source.close();
    // a newer connection may already use this key
    if (connections.get(key) === connection) connections.delete(key);
  };
};

const saveNewest = (
  { source, data, listeners }: Connection,
  event: string,
  json: boolean,
) => {
  // the same event can be read both as JSON and as text
  const dataKey = `${json} ${event}`;
  if (data.has(dataKey)) return dataKey;

  data.set(dataKey, undefined);
  source.addEventListener(event, (message: MessageEvent) => {
    data.set(dataKey, json ? JSON.parse(message.data) : message.data);
    listeners.forEach((notify) => notify(dataKey));
  });
  return dataKey;
};

const getConnection = (key: string, url: string, withCredentials: boolean) => {
  const existing = connections.get(key);
  if (existing && existing.source.readyState !== EventSource.CLOSED)
    return existing;

  const connection = openConnection(url, withCredentials);
  connections.set(key, connection);
  return connection;
};

const openConnection = (url: string, withCredentials: boolean) => {
  const source = new EventSource(url, { withCredentials });
  const connection: Connection = {
    source,
    listeners: new Set(),
    state: "connecting",
    data: new Map(),
  };
  const setState = (state: ConnectionState) => {
    connection.state = state;
    connection.listeners.forEach((notify) => notify());
  };

  source.onopen = () => setState("open");
  source.onerror = () =>
    setState(
      source.readyState === EventSource.CLOSED ? "failed" : "connecting",
    );
  // sseResponse sends each new name, so a late component gets its newest message
  source.addEventListener("sse-name", ({ data }: MessageEvent) =>
    saveNewest(connection, JSON.parse(data), true),
  );
  source.addEventListener("close", () => {
    source.close();
    setState("closed");
  });

  return connection;
};

export type ConnectionState = "connecting" | "open" | "closed" | "failed";
type Snapshot<T> = { state: ConnectionState; data?: T; isNew: boolean };
type Listener<T> = (snapshot: Snapshot<T>) => void;
type Connection = {
  source: EventSource;
  listeners: Set<(newKey?: string) => void>; // no key: only the state changed
  state: ConnectionState;
  data: Map<string, any>; // newest message of each event name
};
