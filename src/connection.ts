const connections = new Map<string, Connection>();

export const subscribe = <T>(
  url: string,
  withCredentials: boolean,
  event: string,
  listener: Listener<T>,
) => {
  const connection = getConnection(url, withCredentials);
  const { source, data, listeners } = connection;
  const notify = () =>
    listener({ state: connection.state, data: data.get(event) });

  if (!data.has(event)) {
    data.set(event, undefined);
    source.addEventListener(event, (message: MessageEvent) => {
      data.set(event, JSON.parse(message.data));
      listeners.forEach((notify) => notify());
    });
  }

  listeners.add(notify);
  notify();

  return () => {
    listeners.delete(notify);
    if (listeners.size === 0) source.close();
  };
};

const getConnection = (url: string, withCredentials: boolean) => {
  const key = `${withCredentials} ${url}`;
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
  source.addEventListener("close", () => {
    source.close();
    setState("closed");
  });

  return connection;
};

export type ConnectionState = "connecting" | "open" | "closed" | "failed";
type Listener<T> = (snapshot: { state: ConnectionState; data?: T }) => void;
type Connection = {
  source: EventSource;
  listeners: Set<() => void>;
  state: ConnectionState;
  data: Map<string, any>; // newest message of each event name
};
