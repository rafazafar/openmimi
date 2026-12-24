import type { Catalog } from "../../shared/recorders/connections";
import type { Session } from "../../shared/accounts";

// Share only concurrent reads for the same session and version. A completed read
// must never outlive a save, disconnect or account change.
const requests = new WeakMap<Session, { version: number; result: Promise<Catalog | null> }>();
export function loadCatalog(session: Session, version: number, read: () => Promise<Catalog>) {
  const current = requests.get(session);
  if (current?.version === version) return current.result;
  const result = read().then(
    (v) => (Array.isArray(v?.sources) && Array.isArray(v.adapters) ? v : null),
    () => null,
  );
  requests.set(session, { version, result });
  result.then(() => {
    if (requests.get(session)?.result === result) requests.delete(session);
  });
  return result;
}

export type CatalogState = { session: Session; version: number; data: Catalog | null; stale: boolean };
export function catalogResult(
  session: Session,
  version: number,
  data: Catalog | null,
  previous?: CatalogState,
): CatalogState {
  if (!data && session.signedIn && previous?.session === session && previous.data)
    return { session, version, data: previous.data, stale: true };
  return { session, version, data, stale: false };
}
