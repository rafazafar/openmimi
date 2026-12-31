import type { Written } from "../../shared/languages";
import { type Flow, MAX_WEBHOOK_URL, safeWebhook } from "../../shared/rules";
import { BUILT_IN } from "../../shared/templates";
import { writtenChoices } from "../languageChoices";
import { T, TT } from "../prefs";
import { useTemplates } from "../useTemplates";
import { Select } from "../ui";
import { RulePlace } from "./RulePlace";
import { type Act, withLost } from "./rules";

type Fields = { b: Flow; set: (patch: Partial<Flow>) => void };
function MinutesFields({ b, set }: Fields) {
  const { custom } = useTemplates();
  const templates = withLost(
    [
      ["", T("Auto", "自動")],
      ...custom.map((t) => [t.id, t.name] as const),
      ...BUILT_IN.map((t) => [t.id, TT(t.name)] as const),
    ],
    b.template,
    T("Deleted template", "削除済みのテンプレート"),
  );
  return (
    <>
      <label className="field">
        <span>{T("Template", "テンプレート")}</span>
        <Select value={b.template ?? ""} options={templates} onChange={(v) => set({ template: v || null })} />
      </label>
      <label className="field">
        <span>{T("Language", "言語")}</span>
        <Select
          value={b.minutesLanguage ?? ""}
          options={writtenChoices({ empty: T("As in my preferences", "環境設定に従う") })}
          onChange={(v) => set({ minutesLanguage: (v || null) as Written | null })}
        />
      </label>
    </>
  );
}

export function ActionFields({ a, b, set, inside }: Fields & { a: Act; inside: boolean }) {
  return (
    <div className="config">
      {a === "minutes" && <MinutesFields b={b} set={set} />}
      {a === "folder" && <RulePlace value={b.folder} onChange={(folder) => set({ folder })} />}
      {a === "translate" && (
        <label className="field">
          <span>{T("Translate to", "翻訳先の言語")}</span>
          <Select
            value={b.translate ?? ""}
            options={writtenChoices({ empty: b.translate ? null : T("Choose a language", "言語を選択") })}
            onChange={(v) => set({ translate: (v || null) as Written | null })}
          />
        </label>
      )}
      {a === "webhook" && (
        <label className="field">
          <span>{T("Webhook URL", "Webhook URL")}</span>
          <input
            type="url"
            value={b.webhook ?? ""}
            maxLength={MAX_WEBHOOK_URL}
            placeholder="https://hooks.slack.com/services/…"
            onChange={(e) => set({ webhook: e.target.value })}
          />
          {b.webhook && !safeWebhook(b.webhook) ? (
            <small className="problem">
              {T(
                "Enter a public https:// webhook URL.",
                "公開されている https:// の Webhook URL を入力してください。",
              )}
            </small>
          ) : (
            <small>
              {T(
                "Works with Slack, Discord, or any HTTPS endpoint. Sends the title, minutes and link.",
                "Slack・Discord・任意の HTTPS エンドポイントに対応。タイトル・議事録・リンクを送信します。",
              )}
            </small>
          )}
        </label>
      )}
      {(a === "folder" || (a === "minutes" && inside)) && (
        <p className="hint">
          {a === "folder"
            ? T(
                "A record that was saved to a project or folder by hand stays there.",
                "保存先を自分で選んだ記録は移動されません。",
              )
            : T("Minutes that were edited by hand are kept.", "手動で編集された議事録は変更されません。")}
        </p>
      )}
    </div>
  );
}
