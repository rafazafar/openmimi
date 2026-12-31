import { useKnowledge } from "../useKnowledge";
import { useEffect, useRef, useState } from "react";
import type { Command } from "../../shared/knowledge";
import { knowledgeApi } from "../api/knowledge";
import { ApiError } from "../api/transport";
import { T } from "../prefs";

export function useKnowledgeUpdates(id: string) {
  const { data, setData, loading, error, reload } = useKnowledge(id),
    [updateProblem, setUpdateProblem] = useState(""),
    [busy, setBusy] = useState(false),
    mutating = useRef(false);
  const running = data?.running ?? false;
  const auto = data?.auto ?? false;
  useEffect(() => {
    if ((!running && !auto) || busy) return;
    let stale = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (document.visibilityState === "hidden") {
        timer = setTimeout(poll, 15_000);
        return;
      }
      try {
        const result = await knowledgeApi.get(id);
        if (stale || mutating.current) return;
        setUpdateProblem("");
        setData(result);
        if (!result.running && !result.auto) return;
      } catch {
        if (stale || mutating.current) return;
        setUpdateProblem(
          T(
            "Could not refresh the update status. OpenMimi will try again.",
            "更新状況を取得できませんでした。自動で再試行します。",
          ),
        );
      }
      timer = setTimeout(poll, running ? 2500 : 15_000);
    };
    timer = setTimeout(poll, running ? 1500 : 15_000);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [running, auto, id, busy, setData]);

  async function save(command: Command, rev: number) {
    if (mutating.current)
      throw new Error(T("Please wait for the current change.", "変更が完了するまでお待ちください。"));
    mutating.current = true;
    setBusy(true);
    setUpdateProblem("");
    try {
      setData(await knowledgeApi.change(id, command, rev));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const latest = await knowledgeApi.get(id).catch(() => null);
        if (latest) setData(latest);
        throw new Error(
          T(
            "Knowledge changed while you were working. Check the current entry and try again.",
            "操作中にナレッジが更新されました。現在の内容を確認して再試行してください。",
          ),
        );
      }
      throw e;
    } finally {
      mutating.current = false;
      setBusy(false);
    }
  }
  return { data, loading, error, reload, busy, updateProblem, setUpdateProblem, save };
}
