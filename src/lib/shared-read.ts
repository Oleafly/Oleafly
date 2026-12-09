export type SharedRead<T> = (key: string, read: () => Promise<T>) => Promise<T>;

export function sharedReads<T>(): SharedRead<T> {
  const flights = new Map<string, Promise<T>>();
  return (key, read) => {
    const shared = flights.get(key);
    if (shared) return shared;
    const flight = read();
    flights.set(key, flight);
    const release = () => {
      if (flights.get(key) === flight) flights.delete(key);
    };
    flight.then(release, release);
    setTimeout(release, 0);
    return flight;
  };
}
