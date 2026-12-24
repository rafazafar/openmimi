import { useEffect, useState } from "react";
import { useApp } from "../store";
import { recorderRequest } from "../api/recorders";
import { catalogResult, loadCatalog, type CatalogState } from "./catalog";
import type { Catalog } from "./families";
export function useCatalog(enabled = true, retain = false) {
  const { session, version } = useApp(),
    [got, setGot] = useState<CatalogState>();
  useEffect(() => {
    if (!enabled || !session.signedIn) {
      setGot(undefined);
      return;
    }
    let serial = 0;
    function load() {
      const ticket = ++serial;
      if (!retain) setGot(undefined);
      loadCatalog(session, version, () => recorderRequest<Catalog>("")).then((data) => {
        if (serial === ticket)
          setGot((previous) => catalogResult(session, version, data, retain ? previous : undefined));
      });
    }
    load();
    addEventListener("focus", load);
    return () => {
      serial++;
      removeEventListener("focus", load);
    };
  }, [enabled, session, version, retain]);
  return enabled && session.signedIn && got?.session === session && (retain || got.version === version)
    ? got
    : undefined;
}
