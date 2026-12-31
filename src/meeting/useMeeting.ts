import { useTitle } from "../useTitle";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { selectVersion } from "../../shared/summaryVersions";
import { folderPath } from "../../shared/library";
import { isWorking, type Meeting } from "../../shared/meetings";
import { meetingsApi } from "../api/meetings";
import { message, usePrefs } from "../prefs";
import { useApp } from "../store";
import { useTranslation } from "../Translate";

export function useMeeting(id: string) {
  const { version, changed, say, folders, views } = useApp();
  const { lang, minutesFirst } = usePrefs();
  const [record, setM] = useState<Meeting | null>(null),
    [problem, setProblem] = useState(""),
    [tab, setTab] = useState<"transcript" | "minutes">("transcript");
  const preference = "openmimi.minutes." + id;
  const [language, setLanguage] = useState(() => {
    try {
      return localStorage.getItem(preference);
    } catch {
      return null;
    }
  });
  const choose = (key: string) => {
    setLanguage(key);
    try {
      localStorage.setItem(preference, key);
    } catch {
      /* Storage is optional. */
    }
  };
  const m = useMemo(() => {
    if (!record) return null;
    const preferred = minutesFirst === "display" ? lang : minutesFirst;
    const initial = preferred === "default" ? record : selectVersion(record, preferred);
    return language === null ? initial : selectVersion(initial, language);
  }, [record, language, lang, minutesFirst]);
  const name = m?.name ?? views.seenName(id);
  useTitle(name ?? "");
  const asked = useRef(0);
  const load = useCallback(() => {
    const mine = ++asked.current;
    return meetingsApi.get(id).then(
      (x) => {
        if (mine !== asked.current) return;
        setM(x);
        if (!x.segments.length && x.summary) setTab("minutes");
        setProblem("");
      },
      (e) => {
        if (mine === asked.current) setProblem(message(e));
      },
    );
  }, [id]);
  useEffect(() => {
    void load();
  }, [load, version]);
  const working = m !== null && (isWorking(m.status) || !!m.bot);
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => void load(), 2500);
    return () => {
      clearInterval(t);
      changed();
    };
  }, [working, load, changed]);

  /** Runs a change, then shows what the server now holds. */
  const change = useCallback(
    async (job: Promise<unknown>) => {
      try {
        await job;
        await load();
        changed();
        return true;
      } catch (e) {
        say(message(e), true);
        return false;
      }
    },
    [load, changed, say],
  );

  const path = folders && m ? folderPath(folders, m.folderId) : [],
    rootProjectId = path[0]?.root ? path[0].id : null,
    hasText = Boolean(m?.segments.length),
    kept = m !== null && m.stored && m.status !== "uploading",
    edits = m?.level === 2,
    settled = m !== null && edits && !working && m.status !== "uploading",
    canTranscribe = settled && (kept || !!m.link);
  const translation = useTranslation(m, settled || (edits && m?.status === "summarizing" && !m.bot), load);
  const retry = () => {
    setProblem("");
    void load();
  };
  return {
    id,
    name,
    m,
    setM,
    load,
    problem,
    retry,
    change,
    tab,
    setTab,
    working,
    choose,
    path,
    rootProjectId,
    edits,
    settled,
    hasText,
    kept,
    canTranscribe,
    translation,
  };
}

export type MeetingState = ReturnType<typeof useMeeting>;
