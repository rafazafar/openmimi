import { kindLabel } from "./kinds";
import { useId, useState } from "react";
import { kinds, type Entry, type Fact } from "../../shared/knowledge";
import { isWork } from "../knowledgeOrder";
import { message, T, TT } from "../prefs";
import { ReferenceFields } from "../ReferenceFields";
import { Dialog, Select } from "../ui";
import { isReference, WORK_STYLE } from "./entries";
import { InlineError } from "../AsyncState";

const EMPTY_FACT: Fact = { kind: "action", title: "", detail: "", owner: "", due: "", status: "open" };

export function EditFact({
  entry,
  onClose,
  onSave,
}: {
  entry?: Entry;
  onClose: () => void;
  onSave: (fact: Fact) => Promise<void>;
}) {
  const [fact, setFact] = useState<Fact>(entry ?? EMPTY_FACT),
    [saving, setSaving] = useState(false),
    [problem, setProblem] = useState(""),
    statusId = useId(),
    progressId = useId(),
    kindId = useId();
  const edit = (next: Partial<Fact>) => setFact((prev) => ({ ...prev, ...next }));
  const save = async () => {
    if (saving || !fact.title.trim()) return;
    const { kind, title, detail, owner, due, status, progress, aliases, pronunciation } = fact;
    setSaving(true);
    setProblem("");
    try {
      await onSave({
        kind,
        title: title.trim(),
        detail: detail.trim(),
        owner: owner.trim(),
        due,
        status,
        ...(isWork(kind) && progress ? { progress } : {}),
        ...(isReference(kind) && aliases?.length ? { aliases } : {}),
        ...(isReference(kind) && pronunciation?.trim() ? { pronunciation: pronunciation.trim() } : {}),
      });
      onClose();
    } catch (e) {
      setProblem(message(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      title={entry ? T("Edit entry", "項目を編集") : T("Add entry", "項目を追加")}
      onClose={onClose}
      dismissible={!saving}
      submit={{
        label: saving ? T("Saving…", "保存中…") : T("Save", "保存"),
        disabled: saving || !fact.title.trim(),
      }}
      onSubmit={() => void save()}
    >
      <label className="field">
        <span>{T("Title", "タイトル")}</span>
        <input
          value={fact.title}
          maxLength={200}
          onChange={(e) => edit({ title: e.target.value })}
          required
          disabled={saving}
        />
      </label>
      <div className="knowledge-form-grid">
        <label className="field" htmlFor={kindId}>
          <span>{T("Type", "種類")}</span>
          <Select
            id={kindId}
            value={fact.kind}
            options={kinds.map((k) => [k, kindLabel(k)])}
            onChange={(kind) => edit({ kind })}
            disabled={saving}
          />
        </label>
        {!isReference(fact.kind) && (
          <label className="field" htmlFor={statusId}>
            <span>{T("Status", "状態")}</span>
            <Select
              id={statusId}
              value={fact.status}
              options={[
                ["open", T("Open", "未完了")],
                ["proposed", T("Tentative", "未確定")],
                ["resolved", T("Resolved", "解決済み")],
              ]}
              onChange={(status) => edit({ status })}
              disabled={saving}
            />
          </label>
        )}
        {isWork(fact.kind) && fact.status === "open" && (
          <label className="field" htmlFor={progressId}>
            <span>{T("Progress", "進行状況")}</span>
            <Select
              id={progressId}
              value={fact.progress ?? "active"}
              options={[
                ["active", TT(WORK_STYLE.active.label)],
                ["waiting", TT(WORK_STYLE.waiting.label)],
                ["blocked", TT(WORK_STYLE.blocked.label)],
              ]}
              onChange={(progress) => edit({ progress: progress === "active" ? undefined : progress })}
              disabled={saving}
            />
          </label>
        )}
        {!isReference(fact.kind) && (
          <label className="field">
            <span>{T("Owner", "担当者")}</span>
            <input
              value={fact.owner}
              maxLength={120}
              onChange={(e) => edit({ owner: e.target.value })}
              disabled={saving}
            />
          </label>
        )}
        {!isReference(fact.kind) && (
          <label className="field">
            <span>{T("Due date", "期限")}</span>
            <input
              type="date"
              value={fact.due}
              onChange={(e) => edit({ due: e.target.value })}
              disabled={saving}
            />
          </label>
        )}
      </div>
      {isReference(fact.kind) && <ReferenceFields fact={fact} edit={edit} disabled={saving} />}
      <label className="field">
        <span>{T("Details", "詳細")}</span>
        <textarea
          value={fact.detail}
          rows={3}
          maxLength={1500}
          onChange={(e) => edit({ detail: e.target.value })}
          disabled={saving}
        />
      </label>
      <InlineError text={problem} />
    </Dialog>
  );
}
