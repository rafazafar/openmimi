import { useEffect, useState } from "react";
import { dayStart } from "../knowledgeOrder";
import { useApp } from "../store";

export const entryElementId = (id: string) => `knowledge-entry-${encodeURIComponent(id)}`;
export function focusEntry(id: string) {
  const target = document.getElementById(entryElementId(id));
  if (!target) return false;
  const archive = target.closest<HTMLDetailsElement>(".knowledge-archive");
  const conflict = target.querySelector<HTMLDetailsElement>(".knowledge-conflict");
  if (archive) archive.open = true;
  if (conflict) conflict.open = true;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "nearest" });
  return true;
}

export function useToday() {
  const [today, setToday] = useState(() => dayStart(new Date()));
  useEffect(() => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const timer = setTimeout(() => setToday(dayStart(new Date())), midnight.getTime() - Date.now() + 50);
    return () => clearTimeout(timer);
  }, [today]);
  return today;
}

export function useKnowledgeVisit(id: string, loaded: boolean) {
  const { session } = useApp(),
    visitKey = `openmimi.knowledge.visit.${session.me?.id ?? "workspace"}.${id}`,
    [detailId, setDetailId] = useState<string>(),
    [lastVisit] = useState(() => {
      try {
        const saved = history.state?.knowledgeLastVisit;
        return typeof saved === "number" ? saved : Number(localStorage.getItem(visitKey)) || 0;
      } catch {
        return 0;
      }
    });
  useEffect(() => {
    if (!loaded) return;
    const returnTo = new URLSearchParams(location.hash.slice(1)).get("entry");
    const reveal = () => {
      const target = new URLSearchParams(location.hash.slice(1)).get("entry");
      setDetailId(target && !focusEntry(target) ? target : undefined);
    };
    reveal();
    addEventListener("moved", reveal);
    addEventListener("popstate", reveal);
    try {
      if (!returnTo) localStorage.setItem(visitKey, String(Date.now()));
      if (history.state?.knowledgeLastVisit === undefined)
        history.replaceState({ ...history.state, knowledgeLastVisit: lastVisit }, "");
    } catch {
      /* Knowledge remains usable when browser storage is unavailable. */
    }
    return () => {
      removeEventListener("moved", reveal);
      removeEventListener("popstate", reveal);
    };
  }, [loaded, lastVisit, visitKey]);
  return { lastVisit, detailId, setDetailId };
}
