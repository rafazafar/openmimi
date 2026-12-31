import type { Kind } from "../../shared/knowledge";
import { T, TT } from "../prefs";

const KIND_NAMES: Record<Kind, [string, string]> = {
  action: ["Action", "対応事項"],
  deadline: ["Deadline", "期限"],
  decision: ["Decision", "決定事項"],
  question: ["Question", "確認事項"],
  person: ["Person", "関係者"],
  term: ["Term", "用語"],
  risk: ["Risk", "リスク"],
  scope: ["Scope", "対象範囲"],
  overview: ["Project update", "プロジェクトの状況"],
};

export function kindLabel(kind: Kind, compact = false) {
  return compact && kind === "overview" ? T("Update", "状況") : TT(KIND_NAMES[kind]);
}
