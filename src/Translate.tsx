import { useEffect, useState } from "react";
import { WRITTEN, type Written } from "../shared/languages";
import type { Meeting } from "../shared/meetings";
import type { Translation } from "../shared/words";
import { translationApi } from "./api/translation";
import { Confirm } from "./Confirm";
import { message, said, setPref, T, usePrefs, when } from "./prefs";
import { useApp } from "./store";
import { Dialog, Icon, IconButton, Menu, type MenuItem, Select } from "./ui";

export type Shown = { lines: Record<number, string>; only: boolean };
const nameOf = (l: string) => WRITTEN[l as Written]?.[1] ?? l;

/** The translation on screen: which language, how it is shown, and everything that can be done with it. */
export function useTranslation(m: Meeting | null, edits: boolean, reload: () => Promise<unknown>) {
  const { show, say, session } = useApp(),
    { bilingual } = usePrefs(),
    [language, setLanguage] = useState<string | null>(null),
    [got, setGot] = useState<Translation | null>(null),
    state = m?.translations.find((t) => t.language === language) ?? null,
    only = !bilingual;
  const id = m?.id;
  const working = state?.status === "working";
  useEffect(() => {
    if (!id || !language) return;
    if (!state) {
      setLanguage(null);
      setGot(null);
      return;
    }
    // Ignore a late response after a change of language. Only poll while this view is open.
    let stale = false;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      try {
        const result = await translationApi.translation(id, language);
        if (stale) return;
        setGot(result);
        if (working && result.status !== "working") {
          void reload();
          if (result.error)
            say(
              T(
                `The translation stopped. ${said(result.error)}`,
                `翻訳が中断されました。${said(result.error)}`,
              ),
              true,
            );
          return;
        }
      } catch (error) {
        if (stale) return;
        say(message(error), true);
      }
      if (working) timer = setTimeout(read, 2000);
    };
    void read();
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [id, language, state?.at, state?.status, state?.missing, working, reload, say]);
  const run = async (l: string, again = false) => {
    try {
      await translationApi.translate(m!.id, l, again);
      await reload();
      setLanguage(l);
    } catch (e) {
      say(message(e), true);
    }
  };
  const available = (Object.keys(WRITTEN) as Written[]).filter(
    (l) => !m?.translations.some((t) => t.language === l),
  );
  const canAdd = available.length > 0;
  const ask = () =>
    show(<TranslateDialog spoken={m!.language} available={available} onRun={(l) => void run(l)} />);
  const may = edits && (session.aiFeatures?.translate ?? session.summaries) && Boolean(m?.segments.length),
    shown: Shown | null = language && got?.language === language ? { lines: got.lines, only } : null;
  const remove = () =>
    show(
      <Confirm
        title={T(
          `Delete the ${nameOf(language!)} translation?`,
          `${nameOf(language!)}の翻訳を削除しますか？`,
        )}
        action={T("Delete", "削除")}
        onYes={() =>
          void translationApi.removeTranslation(m!.id, language!).then(
            async () => {
              setLanguage(null);
              await reload();
            },
            (e) => say(message(e), true),
          )
        }
      >
        {T("The transcript itself stays as it is.", "文字起こし自体はそのまま残ります。")}
      </Confirm>,
    );
  const again = () =>
    show(
      <Confirm
        plain
        title={T("Translate transcript again?", "文字起こしをもう一度翻訳しますか？")}
        action={T("Translate", "翻訳")}
        onYes={() => void run(near!, true)}
      >
        {T(
          `This translates every line again and replaces the current ${nameOf(near!)} translation.`,
          `すべての行を翻訳し直し、現在の${nameOf(near!)}の翻訳を置き換えます。`,
        )}
      </Confirm>,
    );
  // Before a translation is opened, the menu talks about the first one.
  const near = language ?? m?.translations[0]?.language ?? null,
    about = m?.translations.find((t) => t.language === near),
    look = (bilingual: boolean) => () => {
      setPref({ bilingual });
      setLanguage(near);
    };
  const why = !(session.aiFeatures?.translate ?? session.summaries)
    ? T(
        "An admin can set up translation in Settings → AI models.",
        "管理者は「設定」→「AI モデル」で翻訳を設定できます。",
      )
    : !edits
      ? T("You can view this record but not change it.", "この記録は閲覧のみ可能で、変更はできません。")
      : T("You can translate once the transcript is ready.", "文字起こしが完了すると翻訳できます。");
  const items: MenuItem[] = [
    ...(about
      ? ([
          {
            head: T(
              `${nameOf(about.language)}, translated on ${when(about.at).slice(0, 10)}`,
              `${nameOf(about.language)}（${when(about.at).slice(0, 10)}に翻訳）`,
            ),
          },
          { label: T("Original text only", "原文のみ"), on: !language, run: () => setLanguage(null) },
          { label: T("Translated text only", "翻訳のみ"), on: Boolean(language) && only, run: look(false) },
          {
            label: T("Original & translated", "原文と翻訳"),
            on: Boolean(language) && !only,
            run: look(true),
          },
        ] satisfies MenuItem[])
      : []),
    ...((m?.translations.length ?? 0) > 1
      ? [
          null,
          { head: T("Language", "言語") },
          ...m!.translations.map((t): MenuItem => ({
            label: nameOf(t.language),
            on: t.language === language,
            run: () => setLanguage(t.language),
          })),
        ]
      : []),
    about && edits ? null : false,
    canAdd &&
      edits && {
        label: about
          ? T("Translate to another language…", "ほかの言語に翻訳…")
          : T("Translate to…", "翻訳する言語を選択…"),
        icon: "translate",
        run: may ? ask : undefined,
        hint: may ? undefined : why,
        why,
      },
    !!about &&
      edits && {
        label: T("Translate again", "もう一度翻訳"),
        icon: "redo",
        run: may && about.status !== "working" ? again : undefined,
        why: about.status === "working" ? T("Translating…", "翻訳しています…") : why,
      },
    Boolean(language) &&
      edits &&
      !working && { label: T("Delete translation", "翻訳を削除"), icon: "trash", danger: true, run: remove },
  ];
  /** Opens the language picker at once when there is nothing else to choose from. */
  const button = m?.translations.length ? (
    <Menu label={T("Translate", "翻訳")} items={items}>
      <IconButton icon="translate" label={T("Translate", "翻訳")} />
    </Menu>
  ) : (
    <IconButton icon="translate" label={T("Translate", "翻訳")} disabled={!may} onClick={ask} />
  );
  const bar = state && language && (
    <div className="translation-bar">
      <Icon n="translate" size={14} />
      <Menu label={T("Translation", "翻訳")} align="start" items={items}>
        <button type="button" className="link">
          {nameOf(language)}
          <Icon n="down" size={12} />
        </button>
      </Menu>
      {working ? (
        <small role="status">
          <span className="spin" aria-hidden="true" />
          {T("Translating…", "翻訳しています…")}
        </small>
      ) : (
        state.missing > 0 && (
          <small>
            {T(
              `${state.missing} ${state.missing === 1 ? "line is" : "lines are"} not translated.`,
              `${state.missing}行が未翻訳です。`,
            )}
            {may && (
              <button type="button" className="link" onClick={() => void run(language)}>
                {T("Translate", "翻訳する")}
              </button>
            )}
          </small>
        )
      )}
      <span className="grow" />
      <IconButton
        icon="x"
        size={14}
        label={T("Hide translation", "翻訳を隠す")}
        onClick={() => setLanguage(null)}
      />
    </div>
  );
  const displayName = !language ? T("Original", "原文") : only ? nameOf(language) : T("Bilingual", "対訳");
  const display = near && (
    <Menu label={T("Transcript display", "文字起こしの表示")} items={items}>
      <button
        type="button"
        className="display-mode"
        aria-label={displayName}
        title={T("Transcript display", "文字起こしの表示")}
      >
        <Icon n="translate" size={14} />
        <span>{displayName}</span>
        <Icon n="down" size={12} />
      </button>
    </Menu>
  );
  // The same space opens the picker for a first translation and the view menu for saved ones.
  const label = T("Translate", "翻訳");
  const mobileLabel = language
    ? [label, nameOf(language), ...(!only ? [displayName] : [])].join(", ")
    : label;
  const mobileButton = (
    <button
      type="button"
      className="display-mode"
      data-active={!!language}
      aria-label={mobileLabel}
      aria-haspopup="dialog"
      onClick={may && !near ? ask : undefined}
    >
      <Icon n="translate" size={18} />
      <span>{language ? nameOf(language) : label}</span>
      {near && <Icon n="down" size={12} />}
    </button>
  );
  const mobile =
    near || (edits && m?.segments.length && !may) ? (
      <Menu label={T("Translation", "翻訳")} items={items}>
        {mobileButton}
      </Menu>
    ) : may ? (
      mobileButton
    ) : null;
  const menu: MenuItem =
    near && !language
      ? {
          label: T("Show translation", "翻訳を表示"),
          icon: "translate",
          run: () => setLanguage(near),
        }
      : {
          label,
          icon: "translate",
          run: may && canAdd ? ask : undefined,
          why: canAdd ? why : T("All languages are available.", "すべての言語に翻訳済みです。"),
        };
  return { shown, display, mobile, button, bar, menu };
}
/** The record as it is on screen, for downloading and copying. */
export const withTranslation = (m: Meeting, t: Shown | null): Meeting =>
  t
    ? {
        ...m,
        segments: m.segments.map((s) => {
          const x = t.lines[s.idx];
          return x ? { ...s, text: t.only ? x : `${s.text}\n${x}` } : s;
        }),
      }
    : m;

function TranslateDialog({
  spoken,
  available,
  onRun,
}: {
  spoken: string;
  available: Written[];
  onRun: (l: string) => void;
}) {
  const { show } = useApp(),
    { lang } = usePrefs(),
    [choice, setChoice] = useState<Written>(
      ([lang, "ja", "en"] as Written[]).find((l) => l !== spoken && available.includes(l)) ?? available[0]!,
    );
  return (
    <Dialog
      title={T("Translate transcript", "文字起こしを翻訳")}
      onClose={() => show(null)}
      onSubmit={() => {
        show(null);
        onRun(choice);
      }}
      actions={
        <>
          <button type="button" className="button" onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className="button primary">{T("Translate", "翻訳")}</button>
        </>
      }
    >
      <label className="field transcript-language">
        <span>{T("Translate to", "翻訳先の言語")}</span>
        <Select
          value={choice}
          options={available.map((l) => [l, WRITTEN[l][1]] as const)}
          onChange={setChoice}
        />
      </label>
      <p className="hint">
        {T("You can switch back to the original at any time.", "いつでも原文に戻せます。")}
      </p>
    </Dialog>
  );
}
