const connections = new Map<string, Connection<any>>();

export const subscribe = <T>(
  url: string,
  withCredentials: boolean,
  listener: Listener<T>,
) => {
  const connection = getConnection<T>(url, withCredentials);
  connection.listeners.add(listener);
  listener(connection);

  return () => {
    connection.listeners.delete(listener);
    if (connection.listeners.size === 0) connection.source.close();
  };
};

const getConnection = <T>(
  url: string,
  withCredentials: boolean,
): Connection<T> => {
  const key = `${withCredentials} ${url}`;
  const existing = connections.get(key);
  if (existing && existing.source.readyState !== EventSource.CLOSED)
    return existing;

  const connection = openConnection<T>(url, withCredentials);
  connections.set(key, connection);
  return connection;
};

const openConnection = <T>(url: string, withCredentials: boolean) => {
  const source = new EventSource(url, { withCredentials });
  const connection: Connection<T> = {
    source,
    listeners: new Set(),
    state: "connecting",
  };
  const update = (change: Partial<Snapshot<T>>) => {
    Object.assign(connection, change);
    connection.listeners.forEach((listener) => listener(connection));
  };

  source.onopen = () => update({ state: "open" });
  source.onmessage = (event) => update({ data: JSON.parse(event.data) });
  source.onerror = () =>
    update({
      state: source.readyState === EventSource.CLOSED ? "failed" : "connecting",
    });
  source.addEventListener("close", () => {
    source.close();
    update({ state: "closed" });
  });

  return connection;
};

export type ConnectionState = "connecting" | "open" | "closed" | "failed";
type Snapshot<T> = { state: ConnectionState; data?: T };
type Listener<T> = (snapshot: Snapshot<T>) => void;
type Connection<T> = Snapshot<T> & {
  source: EventSource;
  listeners: Set<Listener<T>>;
};
