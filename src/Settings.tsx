import { Runners, useMeetStatus } from "./Runners";
import { Row, Toggle, adminsOnly } from "./SettingsControls";
import { speechCapabilities } from "../shared/speech";
import { useEffect, useState } from "react";
import profile from "@iconify-icons/solar/user-circle-linear";
import transcribe from "@iconify-icons/solar/soundwave-linear";
import bot from "@iconify-icons/solar/smile-square-linear";
import notifications from "@iconify-icons/solar/bell-linear";
import building from "@iconify-icons/solar/buildings-2-linear";
import defaults from "@iconify-icons/solar/tuning-square-2-linear";
import chip from "@iconify-icons/solar/cpu-linear";
import members from "@iconify-icons/solar/users-group-rounded-linear";
import shield from "@iconify-icons/solar/shield-check-linear";
import analytics from "@iconify-icons/solar/chart-2-linear";
import resources from "@iconify-icons/solar/folder-open-linear";
import templates from "@iconify-icons/solar/documents-linear";
import speakers from "@iconify-icons/solar/user-speak-linear";
import vocabulary from "@iconify-icons/solar/book-bookmark-linear";
import bookmark from "@iconify-icons/solar/bookmark-linear";
import automation from "@iconify-icons/solar/bolt-linear";
import runners from "@iconify-icons/solar/server-linear";
import type { Written } from "../shared/languages";
import { DEFAULT_KNOWLEDGE_AUTO, type Session, type SpeakerPerson } from "../shared/accounts";
import { type Language } from "../shared/meetings";
import { type Usage } from "../shared/library";
import { Analytics } from "./Analytics";
import { AISettings } from "./AISettings";
import { accountApi } from "./api/account";
import { reportsApi } from "./api/reports";
import { Automations } from "./Automations";
import { Confirm } from "./Confirm";
import { Members } from "./Members";
import { writtenChoices } from "./minutes";
import { BookmarkSettings } from "./Notes";
import { LinkDialog, languageChoices } from "./New";
import { needsAccounts } from "./people";
import { length, message, type Prefs, setPref, size, T, usePrefs } from "./prefs";
import { Account, Identity } from "./SettingsProfile";
import { SettingsFrame, type SettingsGroup } from "./SettingsFrame";
import { Resources } from "./Resources";
import { needsFirstAdmin, Security } from "./Security";
import { TemplateLibrary } from "./Templates";
import { Vocabulary } from "./Vocabulary";
import { useApp } from "./store";
import { Icon, IconButton, Link, Off, Select } from "./ui";

const LOCKED = () => T("Set by OpenMimi", "OpenMimi の固定設定");
const needsElevenLabs = () =>
  T("Needs an ElevenLabs connection in AI models.", "「AI モデル」で ElevenLabs の接続を設定してください。");
const aiName = () => T("AI models", "AI モデル");
const aiAccess = (session: Session) => session.admin && (!session.accounts || session.firstAdmin);
function Preferences() {
  const { session, attempt, refresh } = useApp(),
    prefs = usePrefs(),
    liveAvailable = session.liveSpeech ?? speechCapabilities[session.speech].live;
  return (
    <>
      <h2>{T("Transcription", "文字起こし")}</h2>
      <Row
        name={T("Transcription language", "文字起こし言語")}
        hint={T(
          "For new recordings and uploads in this browser.",
          "新しい録音とアップロードで最初に選ばれます。このブラウザに保存されます。",
        )}
      >
        <Select<Language>
          aria-label={T("Transcription language", "文字起こし言語")}
          value={prefs.spoken}
          options={languageChoices()}
          onChange={(l) => setPref({ spoken: l })}
        />
      </Row>
      <Row
        name={T("Real-time transcription", "リアルタイム文字起こし")}
        off={!liveAvailable}
        why={needsElevenLabs()}
        hint={T(
          "See words as you record. ElevenLabs charges separately for the live and final transcripts.",
          "録音中に文字を表示します。終了後の文字起こしとは別に、ElevenLabs の料金がかかります。",
        )}
      >
        <Toggle
          on={liveAvailable && (session.me?.settings.live ?? false)}
          why={needsElevenLabs()}
          label={T("Real-time transcription", "リアルタイム文字起こし")}
          onChange={
            !liveAvailable
              ? undefined
              : (live) =>
                  void attempt(async () => {
                    await accountApi.changeMe({ live });
                    await refresh();
                  })
          }
        />
      </Row>
      <Row
        name={T("Translate transcripts automatically", "文字起こしの自動翻訳")}
        hint={T(
          "Translate new English transcripts into Japanese and Japanese transcripts into English. Extra AI charges may apply.",
          "新しい録音の原文を残し、日本語には英訳、英語には和訳を追加します。AI の追加料金が発生する場合があります。",
        )}
      >
        <Toggle
          label={T("Translate transcripts automatically", "文字起こしの自動翻訳")}
          on={session.me?.settings.autoTranslate ?? false}
          onChange={(autoTranslate) =>
            void attempt(async () => {
              await accountApi.changeMe({ autoTranslate });
              await refresh();
            })
          }
        />
      </Row>
      <h2>{T("Minutes", "議事録")}</h2>
      <Row
        name={T("Minutes language", "議事録の言語")}
        hint={T(
          "Select English + Japanese for bilingual minutes from English or Japanese recordings. Extra AI charges may apply.",
          "新しい録音に適用します。「英語＋日本語」では、英語または日本語の会議の議事録を両言語で作成します。AI の使用量が増えます。",
        )}
      >
        <Select
          aria-label={T("Minutes language", "議事録の言語")}
          value={
            session.me?.settings.bilingualMinutes ? "pair" : (session.me?.settings.minutesLanguage ?? "")
          }
          options={[
            ...writtenChoices().slice(0, 1),
            ["pair", T("English + Japanese", "英語＋日本語")],
            ...writtenChoices().slice(1),
          ]}
          onChange={(l) =>
            void attempt(
              async () => {
                await accountApi.changeMe({
                  bilingualMinutes: l === "pair",
                  minutesLanguage: l === "pair" ? null : ((l || null) as Written | null),
                });
                await refresh();
              },
              T("Saved.", "保存しました。"),
            )
          }
        />
      </Row>
      <Row
        name={T("Preferred minutes language", "議事録の優先表示言語")}
        hint={T(
          "Choose which version opens first. A meeting’s own setting takes priority.",
          "このブラウザで保存済みの議事録を開くときに適用します。会議ごとの選択を優先します。",
        )}
      >
        <Select<Prefs["minutesFirst"]>
          aria-label={T("Preferred minutes language", "議事録の優先表示言語")}
          value={prefs.minutesFirst}
          options={[
            ["display", T("Display language", "表示言語")],
            ["en", "English"],
            ["ja", "日本語"],
            ["default", T("Meeting default", "会議の既定言語")],
          ]}
          onChange={(minutesFirst) => setPref({ minutesFirst })}
        />
      </Row>
    </>
  );
}

const noMail = () => T("Email is not set up on this server.", "このサーバーではメールが設定されていません。");
function Notifications() {
  const { session, attempt, refresh } = useApp(),
    s = session.me?.settings ?? {};
  const row = (k: "mailReady" | "mailShared" | "mailComments", name: string, hint: string) => (
    <Row name={name} hint={hint}>
      <Toggle
        on={s[k] !== false}
        label={name}
        onChange={(on) =>
          void attempt(async () => {
            await accountApi.changeMe({ [k]: on });
            await refresh();
          })
        }
      />
    </Row>
  );
  return (
    <>
      <Row name={T("Email language", "メールの言語")} off={!session.mail} why={noMail()}>
        <Select<"en" | "ja">
          aria-label={T("Email language", "メールの言語")}
          disabled={!session.mail}
          value={session.me?.settings.mailLanguage ?? "en"}
          options={[
            ["en", "English"],
            ["ja", "日本語"],
          ]}
          onChange={(mailLanguage) =>
            void attempt(
              async () => {
                await accountApi.changeMe({ mailLanguage });
                await refresh();
              },
              T("Saved.", "保存しました。"),
            )
          }
        />
      </Row>
      <h2>{T("Email notifications", "メール通知")}</h2>
      {session.me?.email && (
        <p className="hint">{T(`Sent to ${session.me.email}.`, `${session.me.email} に送信されます。`)}</p>
      )}
      {row(
        "mailReady",
        T("Recording finished", "記録の完了"),
        T(
          "Get an email when transcription finishes or fails.",
          "新しい記録の文字起こしが完了したとき、または失敗したとき。",
        ),
      )}
      {row(
        "mailShared",
        T("Shared with you", "共有"),
        T(
          "When someone gives you access to a record, project or folder.",
          "記録、プロジェクト、フォルダへのアクセス権が付与されたとき。",
        ),
      )}
      {row(
        "mailComments",
        T("Comments", "コメント"),
        T(
          "New comments on your records, and replies in threads you are part of.",
          "自分の記録への新しいコメントと、参加しているスレッドへの返信。",
        ),
      )}
    </>
  );
}

function Workspace() {
  const { version } = useApp(),
    [usage, setUsage] = useState<Usage | null>(null),
    [problem, setProblem] = useState("");
  useEffect(() => {
    let stale = false;
    reportsApi.usage().then(
      (u) => {
        if (!stale) {
          setUsage(u);
          setProblem("");
        }
      },
      (e) => {
        if (!stale) setProblem(message(e));
      },
    );
    return () => {
      stale = true;
    };
  }, [version]);
  return (
    <>
      <Identity space />
      <h2>{T("Usage", "利用状況")}</h2>
      <div className="usage-panel">
        {problem ? (
          <p role="alert" className="problem">
            {problem}
          </p>
        ) : (
          <dl>
            <div>
              <dt>{T("Transcribed", "文字起こし")}</dt>
              <dd>{usage ? length(usage.seconds) : "--"}</dd>
            </div>
            <div>
              <dt>{T("Records", "記録")}</dt>
              <dd>{usage?.meetings ?? "--"}</dd>
            </div>
            <div>
              <dt>{T("Storage used", "録音の使用容量")}</dt>
              <dd>{usage ? size(usage.bytes) : "--"}</dd>
            </div>
          </dl>
        )}
      </div>
    </>
  );
}

function WorkspacePreferences() {
  const knowledgeLabel = T(
    "Automatic knowledge updates for new projects",
    "新規プロジェクトのナレッジの自動更新",
  );
  const { session, attempt, refresh } = useApp();
  return (
    <>
      <Row
        name={aiName()}
        hint={T(
          "Choose providers and models for AI features and transcription.",
          "AI 機能と文字起こしで使うプロバイダーやモデルを設定します。",
        )}
      >
        {aiAccess(session) ? (
          <Link className="button" to="/settings/ai">
            {T("Open AI models", "AI モデルを開く")}
          </Link>
        ) : (
          <Off
            className="button"
            label={T("Open AI models", "AI モデルを開く")}
            why={session.accounts && !session.firstAdmin ? needsFirstAdmin() : adminsOnly()}
          >
            {T("Open AI models", "AI モデルを開く")}
          </Off>
        )}
      </Row>
      <Row
        name={knowledgeLabel}
        hint={T(
          "Update knowledge automatically when records change. Editors can change this in each project. Existing projects keep their settings.",
          "記録が変わると、ナレッジを自動で更新します。編集者はプロジェクトごとに設定を変更できます。既存のプロジェクトの設定は変わりません。",
        )}
      >
        <Toggle
          on={session.workspace?.knowledgeAuto ?? DEFAULT_KNOWLEDGE_AUTO}
          label={knowledgeLabel}
          why={adminsOnly()}
          onChange={
            session.admin
              ? (knowledgeAuto) =>
                  void attempt(async () => {
                    await accountApi.changeWorkspace({ knowledgeAuto });
                    await refresh();
                  })
              : undefined
          }
        />
      </Row>
      <Row name={T("Speaker identification", "話者の識別")} hint={T("Always on.", "常にオンです。")}>
        <Toggle on label={T("Speaker identification", "話者の識別")} why={LOCKED()} />
      </Row>
      <Row
        name={T("Video recording for online meetings", "オンライン会議の録画")}
        hint={T(
          "Films the shared tab as well as its sound. It can be switched for each recording. Takes about 700 MB an hour.",
          "共有したタブの映像も保存します。録音ごとに変更できます。1時間あたり約700 MBです。",
        )}
      >
        <Toggle
          on={session.workspace?.recordVideo ?? false}
          label={T("Video recording for online meetings", "オンライン会議の録画")}
          why={adminsOnly()}
          onChange={
            session.admin
              ? (recordVideo) =>
                  void attempt(async () => {
                    await accountApi.changeWorkspace({ recordVideo });
                    await refresh();
                  })
              : undefined
          }
        />
      </Row>
      <Row
        name={T("Project and folder permissions", "プロジェクトとフォルダの権限")}
        off={!session.accounts}
        why={needsAccounts()}
        hint={T(
          "Set for each project, folder and record. Open its menu and choose Members or Share.",
          "プロジェクト、フォルダ、記録ごとに設定します。メニューから「メンバー」または「共有」を選んでください。",
        )}
      />
    </>
  );
}

function MeetingBot() {
  const runner = useMeetStatus();
  const { show, session } = useApp();
  return (
    <>
      <Row
        name="Google Meet"
        hint={T(
          "Paste a meeting link or send the recorder from a calendar event. The host must admit the recorder.",
          "会議のリンクを貼り付けるか、カレンダーの予定から送信します。主催者の参加承認が必要です。",
        )}
      >
        {runner.available ? (
          <button className="button" onClick={() => show(<LinkDialog bot />)}>
            {T("Send meeting bot", "会議にボットを送る")}
          </button>
        ) : (
          <Link className="link" to="/settings/runners">
            {runner.hint}
          </Link>
        )}
      </Row>
      <Row
        name="Discord"
        hint={T(
          "Use /record and /stop in a linked voice channel.",
          "連携した音声チャンネルで /record と /stop を使用します。",
        )}
      >
        {session.admin && (
          <Link className="button" to="/integrations">
            {T("Manage channels", "チャンネルを管理")}
          </Link>
        )}
      </Row>
      {session.admin && (
        <Link className="link" to="/settings/runners">
          {T("Manage runners", "ランナーを管理")}
        </Link>
      )}
    </>
  );
}
function SpeakerPeople() {
  const { version, attempt, show } = useApp(),
    [list, setList] = useState<SpeakerPerson[] | null>(null),
    [draft, setDraft] = useState(""),
    [editing, setEditing] = useState<{ id: string; name: string } | null>(null),
    [problem, setProblem] = useState("");
  useEffect(() => {
    let stale = false;
    accountApi.speakerPeople().then(
      (rows) => {
        if (!stale) {
          setList(rows);
          setProblem("");
        }
      },
      (e) => {
        if (!stale) setProblem(message(e));
      },
    );
    return () => {
      stale = true;
    };
  }, [version]);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = draft.trim();
    if (!name) return;
    if (await attempt(() => accountApi.addSpeakerPerson(name), T("Person added.", "話者を追加しました。")))
      setDraft("");
  };
  const saveEdit = async () => {
    if (!editing) return;
    const name = editing.name.trim();
    if (!name) return;
    if (
      await attempt(
        () => accountApi.renameSpeakerPerson(editing.id, name),
        T("Renamed across linked meetings.", "紐づいたすべての記録で名前を更新しました。"),
      )
    )
      setEditing(null);
  };
  return (
    <div className="vocabulary">
      <p className="hint">
        {T(
          "People appear as suggestions when renaming speakers in transcripts. Renaming someone here updates every meeting they are linked to.",
          "文字起こしで話者名を変更するときに候補として表示されます。ここで名前を変更すると、紐づいたすべての記録に反映されます。",
        )}
      </p>
      <form className="inline" onSubmit={(e) => void add(e)}>
        <input
          value={draft}
          maxLength={80}
          aria-label={T("Add person", "話者を追加")}
          placeholder={T("Add a person's name", "話者の名前を追加")}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button className="button primary" disabled={!draft.trim()}>
          <Icon n="plus" size={14} />
          {T("Add", "追加")}
        </button>
      </form>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      {list &&
        (list.length ? (
          <table>
            <thead>
              <tr>
                <th>{T("Name", "名前")}</th>
                <th>{T("Linked meetings", "紐づいた記録")}</th>
                <th className="operate">{T("Actions", "操作")}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id}>
                  <td colSpan={editing?.id === p.id ? 3 : 1}>
                    {editing?.id === p.id ? (
                      <div className="inline">
                        <input
                          autoFocus
                          aria-label={T("Speaker name", "話者名")}
                          maxLength={80}
                          value={editing.name}
                          onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.nativeEvent.isComposing) return;
                            if (e.key === "Enter") void saveEdit();
                            if (e.key === "Escape") setEditing(null);
                          }}
                        />
                        <button
                          type="button"
                          className="button primary small"
                          disabled={!editing.name.trim()}
                          onClick={() => void saveEdit()}
                        >
                          {T("Save", "保存")}
                        </button>
                        <button type="button" className="button small" onClick={() => setEditing(null)}>
                          {T("Cancel", "キャンセル")}
                        </button>
                      </div>
                    ) : (
                      <b>{p.name}</b>
                    )}
                  </td>
                  {editing?.id !== p.id && (
                    <>
                      <td>{p.meetings}</td>
                      <td className="operate">
                        <span>
                          <IconButton
                            icon="edit"
                            size={16}
                            label={T(`Rename ${p.name}`, `「${p.name}」の名前を変更`)}
                            onClick={() => setEditing({ id: p.id, name: p.name })}
                          />
                          <IconButton
                            icon="trash"
                            size={16}
                            label={T(`Remove ${p.name}`, `「${p.name}」を削除`)}
                            onClick={() =>
                              show(
                                <Confirm
                                  title={T(
                                    `Remove “${p.name}” from People?`,
                                    `「${p.name}」を話者リストから削除しますか？`,
                                  )}
                                  action={T("Remove", "削除")}
                                  onYes={() =>
                                    void attempt(
                                      () => accountApi.removeSpeakerPerson(p.id),
                                      T("Removed.", "削除しました。"),
                                    )
                                  }
                                >
                                  {T(
                                    "Existing speaker names on past meetings stay as they are.",
                                    "過去の記録に付いている話者名はそのまま残ります。",
                                  )}
                                </Confirm>,
                              )
                            }
                          />
                        </span>
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="hint">
            {T(
              "No people yet. Add someone here, or rename a speaker in any transcript.",
              "まだ登録されていません。ここで追加するか、文字起こしで話者名を変更してください。",
            )}
          </p>
        ))}
    </div>
  );
}

function RunnerInfo() {
  const runner = useMeetStatus();
  return (
    <Row name="Google Meet" hint={runner.hint ?? T("Runner available", "ランナーを使用できます")}>
      {T(
        "Only a workspace admin can manage runners.",
        "ランナーを管理できるのはワークスペース管理者だけです。",
      )}
    </Row>
  );
}
export function Settings({ page }: { page: string }) {
  const { session: s } = useApp();
  const firstAdmin = s.accounts && !s.firstAdmin ? needsFirstAdmin() : adminsOnly();
  const groups: SettingsGroup[] = [
    {
      title: T("Personal", "個人"),
      pages: [
        {
          id: "",
          icon: profile,
          name: T("Profile", "プロフィール"),
          keywords: T(
            "account name password photo picture appearance theme dark light system display language time zone sign out",
            "アカウント 名前 パスワード 写真 画像 外観 テーマ ダーク ライト 自動 表示言語 タイムゾーン サインアウト",
          ),
          body: Account,
        },
        {
          id: "preferences",
          icon: transcribe,
          name: T("Transcription & minutes", "文字起こしと議事録"),
          keywords: T(
            "preferences recording language translate translation live transcript",
            "環境設定 録音 文字起こし言語 議事録の言語 自動翻訳 リアルタイム",
          ),
          body: Preferences,
        },
        {
          id: "bot",
          icon: bot,
          name: T("Meeting bot", "会議ボット"),
          keywords: "Google Meet Discord",
          body: MeetingBot,
        },
        {
          id: "notification",
          icon: notifications,
          name: T("Notifications", "通知"),
          keywords: T("email language", "メール 言語"),
          ...(s.mail ? { body: Notifications } : { why: noMail() }),
        },
      ],
    },
    {
      title: T("Workspace", "ワークスペース"),
      pages: [
        {
          id: "workspace",
          icon: building,
          name: T("Workspace details", "ワークスペース情報"),
          keywords: T("name logo usage storage", "名前 ロゴ 利用状況 容量"),
          body: Workspace,
        },
        {
          id: "workspace-preferences",
          icon: defaults,
          name: T("Meeting defaults", "会議の既定値"),
          keywords: T("preferences video speakers knowledge", "環境設定 録画 話者 ナレッジ"),
          body: WorkspacePreferences,
        },
        {
          id: "ai",
          icon: chip,
          name: aiName(),
          keywords: "OpenAI ElevenLabs Cloudflare API",
          ...(aiAccess(s) ? { body: AISettings } : { why: firstAdmin }),
        },
        {
          id: "members",
          icon: members,
          name: T("Members", "メンバー"),
          ...(!s.accounts ? { why: needsAccounts() } : !s.admin ? { why: adminsOnly() } : { body: Members }),
        },
        {
          id: "security",
          icon: shield,
          name: T("Security", "セキュリティ"),
          keywords: T(
            "privacy activity log permissions sign-in public links",
            "プライバシー 操作ログ 権限 サインイン 公開リンク",
          ),
          body: Security,
        },
        {
          id: "analytics",
          icon: analytics,
          name: T("Analytics", "分析"),
          keywords: T("usage reports", "利用状況 レポート"),
          body: Analytics,
        },
        {
          id: "resources",
          icon: resources,
          name: T("Resources", "リソース管理"),
          ...(!s.accounts
            ? { why: needsAccounts() }
            : !s.firstAdmin
              ? { why: needsFirstAdmin() }
              : !s.admin
                ? { why: adminsOnly() }
                : { body: Resources }),
        },
      ],
    },
    {
      title: T("Meeting tools", "会議ツール"),
      pages: [
        {
          id: "templates",
          icon: templates,
          name: T("Templates", "テンプレート"),
          keywords: T("minutes library", "議事録"),
          body: TemplateLibrary,
        },
        {
          id: "people",
          icon: speakers,
          name: T("Speakers", "話者リスト"),
          keywords: T("people names", "名前"),
          body: SpeakerPeople,
        },
        { id: "vocabulary", icon: vocabulary, name: T("Vocabulary", "用語集"), body: Vocabulary },
        { id: "bookmarks", icon: bookmark, name: T("Bookmarks", "ブックマーク"), body: BookmarkSettings },
        { id: "automations", icon: automation, name: T("Automations", "自動化"), body: Automations },
        {
          id: "runners",
          icon: runners,
          name: T("Runners", "ランナー"),
          keywords: "Google Meet",
          body: s.admin ? Runners : RunnerInfo,
        },
      ],
    },
  ];
  return <SettingsFrame page={page} groups={groups} />;
}
