import { Runners, useMeetStatus } from "./Runners";
import { Row, Toggle, adminsOnly } from "./SettingsControls";
import { speechCapabilities } from "../shared/speech";
import { type ReactNode, useEffect, useId, useState } from "react";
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
import { Avatar, needsAccounts, squarePicture } from "./people";
import { MicrophoneSetup } from "./MicrophoneSetup";
import { length, message, type Prefs, setPref, size, T, usePrefs } from "./prefs";
import { AccountBar, NavigationDrawer, WorkspaceLogo } from "./Shell";
import { Logo } from "./Logo";
import { Resources } from "./Resources";
import { needsFirstAdmin, Security } from "./Security";
import { TemplateLibrary } from "./Templates";
import { Vocabulary } from "./Vocabulary";
import { useApp } from "./store";
import { Empty, Icon, IconButton, type IconName, Link, Off, Select, useWide } from "./ui";

const LOCKED = () => T("Set by OpenMimi", "OpenMimi の固定設定");
const needsElevenLabs = () =>
  T("Needs an ElevenLabs connection in AI models.", "「AI モデル」で ElevenLabs の接続を設定してください。");
const aiName = () => T("AI models", "AI モデル");
const aiAccess = (session: Session) => session.admin && (!session.accounts || session.firstAdmin);
const OffButton = ({ children }: { children: string }) => (
  <Off className="button" label={children}>
    {children}
  </Off>
);

/** A picture that is also the button for choosing another. */
export const PictureInput = ({
  label,
  onPick,
  children,
}: {
  label: string;
  onPick: (file: File) => void;
  children: ReactNode;
}) => (
  <label className="picture-input" title={label}>
    {children}
    <span aria-hidden="true">
      <Icon n="edit" />
    </span>
    <input
      type="file"
      accept="image/*"
      aria-label={label}
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) onPick(f);
      }}
    />
  </label>
);
function Account() {
  const { session, signOut, busy, refresh, attempt } = useApp(),
    me = session.accounts ? session.me : null,
    [name, setName] = useState<string | null>(null);
  const update = (job: () => Promise<unknown>, done: string) =>
      attempt(async () => {
        await job();
        await refresh();
      }, done),
    store = async () => {
      const n = name?.trim();
      if (n && n !== me!.name)
        await update(() => accountApi.changeMe({ name: n }), T("Name saved.", "名前を保存しました。"));
      setName(null);
    };
  if (me)
    return (
      <>
        <Row
          name={T("Profile picture", "プロフィール画像")}
          hint={T("Shown next to what you create.", "作成した記録の横に表示されます。")}
        >
          <span className="picture">
            {me.picture !== null && (
              <button
                type="button"
                className="button plain"
                onClick={() =>
                  void update(
                    () => accountApi.setPicture(null),
                    T("Picture removed.", "画像を削除しました。"),
                  )
                }
              >
                {T("Remove", "削除")}
              </button>
            )}
            <PictureInput
              label={T("Upload picture", "画像をアップロード")}
              onPick={(file) =>
                void update(
                  async () => accountApi.setPicture(await squarePicture(file)),
                  T("Picture saved.", "画像を保存しました。"),
                )
              }
            >
              <Avatar person={me} size={56} />
            </PictureInput>
          </span>
        </Row>
        <Row name={T("User Name", "ユーザー名")}>
          {name === null ? (
            <button
              type="button"
              className="edit-value"
              onClick={() => setName(me.name)}
              aria-label={T("Change user name", "ユーザー名を変更")}
            >
              <span>{me.name}</span>
              <Icon n="edit" />
            </button>
          ) : (
            <form
              className="inline"
              onSubmit={(e) => {
                e.preventDefault();
                void store();
              }}
            >
              <input
                autoFocus
                aria-label={T("User Name", "ユーザー名")}
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setName(null);
                }}
              />
              <button type="button" className="button" onClick={() => setName(null)}>
                {T("Cancel", "キャンセル")}
              </button>
              <button className="button primary" disabled={!name.trim()}>
                {T("Save", "保存")}
              </button>
            </form>
          )}
        </Row>
        <Row
          name={T("Email", "メールアドレス")}
          hint={T(
            "Comes from your sign-in with Cloudflare Access.",
            "Cloudflare Access のサインイン情報です。",
          )}
        >
          <span>{me.email}</span>
        </Row>
        <Row
          name={T("Password", "パスワード")}
          hint={T("Managed by your sign-in provider.", "サインインに使うサービスで管理されています。")}
        >
          <span>Cloudflare Access</span>
        </Row>
        <div className="row last">
          <span>
            {busy &&
              T(
                "Finish the recording or upload first.",
                "録音またはアップロードの完了後にサインアウトできます。",
              )}
          </span>
          <button type="button" className="button danger" disabled={busy} onClick={signOut}>
            <Icon n="out" />
            {T("Sign out", "サインアウト")}
          </button>
        </div>
      </>
    );
  return (
    <>
      <Row
        name={T("Sign-in method", "サインイン方法")}
        hint={
          session.access
            ? T("Your administrator controls who can sign in.", "サインインできる人は管理者が決めます。")
            : T(
                "Everyone who has the password can read, edit and delete every record.",
                "パスワードを知っている人は誰でも、すべての記録を閲覧・編集・削除できます。",
              )
        }
      >
        <span>{session.access ? "Cloudflare Access" : T("Shared password", "共有パスワード")}</span>
      </Row>
      <Row name={T("Profile picture", "プロフィール画像")} off why={needsAccounts()}>
        <OffButton>{T("Upload", "アップロード")}</OffButton>
      </Row>
      <Row name={T("User Name", "ユーザー名")} off why={needsAccounts()}>
        <OffButton>{T("Change", "変更")}</OffButton>
      </Row>
      <Row name={T("Email", "メールアドレス")} off why={needsAccounts()}>
        <OffButton>{T("Change email", "変更")}</OffButton>
      </Row>
      <Row
        name={T("Password", "パスワード")}
        hint={
          session.access
            ? undefined
            : T(
                "Change it on the server with npx wrangler secret put APP_PASSWORD.",
                "サーバーで npx wrangler secret put APP_PASSWORD を実行して変更します。",
              )
        }
        off
      >
        <OffButton>{T("Change", "変更")}</OffButton>
      </Row>
      <div className="row last">
        <span>
          {busy &&
            T(
              "Finish the recording or upload first.",
              "録音またはアップロードの完了後にサインアウトできます。",
            )}
        </span>
        <button type="button" className="button danger" disabled={busy} onClick={signOut}>
          <Icon n="out" />
          {T("Sign out", "サインアウト")}
        </button>
      </div>
    </>
  );
}

function Preferences() {
  const { session, attempt, refresh } = useApp(),
    prefs = usePrefs(),
    spoken = useId(),
    lang = useId(),
    theme = useId(),
    liveAvailable = session.liveSpeech ?? speechCapabilities[session.speech].live;
  return (
    <>
      <div className="panel">
        <label htmlFor={lang}>
          <b>{T("Display language", "表示言語")}</b>
          <small>
            {T(
              "Change the display language of OpenMimi in this browser.",
              "このブラウザでの OpenMimi の表示言語を変更します。",
            )}
          </small>
        </label>
        <Select<Prefs["lang"]>
          id={lang}
          value={prefs.lang}
          options={[
            ["en", "English"],
            ["ja", "日本語"],
          ]}
          onChange={(l) => setPref({ lang: l })}
        />
      </div>
      <Row name={T("Appearance", "外観")} hint={T("Saved in this browser.", "このブラウザに保存されます。")}>
        <Select<Prefs["theme"]>
          id={theme}
          aria-label={T("Appearance", "外観")}
          value={prefs.theme}
          options={[
            ["light", T("Light", "ライト")],
            ["dark", T("Dark", "ダーク")],
            ["device", T("Same as device", "端末の設定に合わせる")],
          ]}
          onChange={(t) => setPref({ theme: t })}
        />
      </Row>
      <h2>{T("Transcription & minutes settings", "文字起こしと議事録の設定")}</h2>
      <Row
        name={T("Transcription language", "文字起こし言語")}
        hint={T(
          "Default for new recordings and uploads. Saved in this browser.",
          "新しい録音とアップロードで最初に選ばれます。このブラウザに保存されます。",
        )}
      >
        <Select<Language>
          id={spoken}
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
          "Shows the words while you record. ElevenLabs bills this on top of the full transcript made afterwards.",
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
          "Keep the original and add English for Japanese recordings or Japanese for English recordings. Extra AI usage may apply.",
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
      <Row
        name={T("Minutes language", "議事録の言語")}
        hint={T(
          "Choose English + Japanese to save minutes in both languages for new English or Japanese recordings. Extra AI charges may apply.",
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
          "Applies to saved versions in this browser. A choice for one meeting takes priority.",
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
      <h2>{T("Email Settings", "メール設定")}</h2>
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
      <Row
        name={T("Time zone", "タイムゾーン")}
        hint={T("Uses this device’s time zone.", "この端末の設定を使います。")}
      >
        <span>{Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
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
      <p className="hint">{T(`Sent to ${session.me?.email}.`, `${session.me?.email} に送信されます。`)}</p>
      {row(
        "mailReady",
        T("Recording finished", "記録の完了"),
        T(
          "When your new recording is transcribed, or could not be.",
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
  const { version, session, attempt, refresh } = useApp(),
    space = session.workspace!,
    [name, setName] = useState<string | null>(null),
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
  const update = (job: () => Promise<unknown>, done: string) =>
      attempt(async () => {
        await job();
        await refresh();
      }, done),
    store = async () => {
      const n = name?.trim();
      if (n && n !== space.name)
        await update(() => accountApi.changeWorkspace({ name: n }), T("Name saved.", "名前を保存しました。"));
      setName(null);
    };
  return (
    <>
      <Row
        name={T("My workspace logo", "ワークスペースのロゴ")}
        hint={T("Everyone sees it at the top right.", "画面右上に表示され、全員に見えます。")}
      >
        {!session.admin ? (
          <span title={adminsOnly()}>
            <WorkspaceLogo size={56} />
          </span>
        ) : (
          <span className="picture">
            {space.logo !== null && (
              <button
                type="button"
                className="button plain"
                onClick={() =>
                  void update(() => accountApi.setLogo(null), T("Logo removed.", "ロゴを削除しました。"))
                }
              >
                {T("Remove", "削除")}
              </button>
            )}
            <PictureInput
              label={T("Upload logo", "ロゴをアップロード")}
              onPick={(file) =>
                void update(
                  async () => accountApi.setLogo(await squarePicture(file)),
                  T("Logo saved.", "ロゴを保存しました。"),
                )
              }
            >
              <WorkspaceLogo size={56} />
            </PictureInput>
          </span>
        )}
      </Row>
      <Row name={T("Workspace name", "ワークスペース名")}>
        {!session.admin ? (
          <span title={adminsOnly()}>{space.name}</span>
        ) : name === null ? (
          <button
            type="button"
            className="edit-value"
            onClick={() => setName(space.name)}
            aria-label={T("Change workspace name", "ワークスペース名を変更")}
          >
            <span>{space.name}</span>
            <Icon n="edit" />
          </button>
        ) : (
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault();
              void store();
            }}
          >
            <input
              autoFocus
              aria-label={T("Workspace name", "ワークスペース名")}
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setName(null);
              }}
            />
            <button type="button" className="button" onClick={() => setName(null)}>
              {T("Cancel", "キャンセル")}
            </button>
            <button className="button primary" disabled={!name.trim()}>
              {T("Save", "保存")}
            </button>
          </form>
        )}
      </Row>
      <h2>{T("Usage", "利用状況")}</h2>
      <div className="panel usage-panel">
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

type Page = {
  id: string;
  icon: IconName;
  name: string;
  body?: () => ReactNode;
  /** Why it is greyed out, when it does exist. */ why?: string;
};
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
                <th className="operate">{T("Operate", "操作")}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id}>
                  <td>
                    {editing?.id === p.id ? (
                      <div className="inline">
                        <input
                          autoFocus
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

const personal = (s: Session): Page[] => [
  { id: "", icon: "gear", name: T("Settings", "設定"), body: Account },
  { id: "preferences", icon: "sliders", name: T("Preferences", "環境設定"), body: Preferences },
  { id: "bot", icon: "bot", name: T("Meeting Bot", "会議ボット"), body: MeetingBot },
  { id: "scheduler", icon: "calendar", name: T("Scheduler", "スケジューラー") },
  {
    id: "notification",
    icon: "bell",
    name: T("Notification", "通知"),
    ...(s.mail ? { body: Notifications } : { why: noMail() }),
  },
];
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
const shared = (s: Session): Page[] => [
  {
    id: "runners",
    icon: "bot",
    name: T("Runners", "ランナー"),
    body: s.admin ? Runners : RunnerInfo,
  },
  { id: "workspace", icon: "gear", name: T("Workspace settings", "ワークスペース設定"), body: Workspace },
  {
    id: "workspace-preferences",
    icon: "sliders",
    name: T("Preferences", "環境設定"),
    body: WorkspacePreferences,
  },
  {
    id: "ai",
    icon: "spark",
    name: aiName(),
    ...(aiAccess(s)
      ? { body: AISettings }
      : { why: s.accounts && !s.firstAdmin ? needsFirstAdmin() : adminsOnly() }),
  },
  {
    id: "members",
    icon: "people",
    name: T("Members", "メンバー"),
    ...(!s.accounts
      ? { why: needsAccounts() }
      : !s.admin
        ? { why: T("Only an admin can open this.", "開けるのは管理者だけです。") }
        : { body: Members }),
  },
  { id: "automations", icon: "bolt", name: T("Automations", "自動化"), body: Automations },
  { id: "templates", icon: "template", name: T("Template library", "テンプレート"), body: TemplateLibrary },
  { id: "people", icon: "user", name: T("People", "話者リスト"), body: SpeakerPeople },
  { id: "vocabulary", icon: "list", name: T("My Vocabulary", "用語集"), body: Vocabulary },
  { id: "bookmarks", icon: "mark", name: T("Bookmarks", "ブックマーク"), body: BookmarkSettings },
  {
    id: "resources",
    icon: "folder",
    name: T("Resource Management", "リソース管理"),
    ...(!s.accounts
      ? { why: needsAccounts() }
      : !s.firstAdmin
        ? { why: needsFirstAdmin() }
        : !s.admin
          ? { why: T("Only an admin can open this.", "開けるのは管理者だけです。") }
          : { body: Resources }),
  },
  { id: "analytics", icon: "pie", name: T("Analytics", "分析"), body: Analytics },
  { id: "security", icon: "shield", name: T("Security", "セキュリティ"), body: Security },
];

export function Settings({ page }: { page: string }) {
  const { session } = useApp(),
    [open, setOpen] = useState(false),
    wide = useWide(),
    groups = [
      [T("Personal", "個人"), personal(session)],
      [T("Workspace settings", "ワークスペース設定"), shared(session)],
    ] as const;
  const now = groups.flatMap(([, l]) => l).find((p) => p.id === page && p.body),
    title = now?.name ?? T("Settings", "設定"),
    Body = now?.body;
  useEffect(() => {
    document.title = `${title} · OpenMimi`;
    setOpen(false);
  }, [title, page, wide]);
  const navigation = (
    <nav className="sidebar settings-nav" aria-label={T("Settings", "設定")}>
      {wide && (
        <Link to="/" className="brand" aria-label="OpenMimi">
          <Logo />
        </Link>
      )}
      <div className="nav-scroll">
        <div className="settings-links">
          <Link to="/" className="nav-item back">
            <Icon n="left" />
            <span>{T("Back", "戻る")}</span>
          </Link>
          {groups.map(([head, list]) => (
            <div key={head}>
              <p>{head}</p>
              {list.map((p) =>
                p.body ? (
                  <Link
                    key={p.id}
                    to={`/settings${p.id && `/${p.id}`}`}
                    className="nav-item"
                    aria-current={p === now || p.id === now?.id ? "page" : undefined}
                  >
                    <Icon n={p.icon} />
                    <span>{p.name}</span>
                  </Link>
                ) : (
                  <Off key={p.id} className="nav-item" label={p.name} why={p.why}>
                    <Icon n={p.icon} />
                    <span>{p.name}</span>
                  </Off>
                ),
              )}
            </div>
          ))}
          <Link to="/integrations" className="nav-item push">
            <Icon n="apps" />
            <span>{T("Integrations & Apps", "連携とアプリ")}</span>
          </Link>
        </div>
      </div>
    </nav>
  );
  return (
    <div className="settings">
      {wide
        ? navigation
        : open && <NavigationDrawer close={() => setOpen(false)}>{navigation}</NavigationDrawer>}
      <header>
        <IconButton
          className="hamburger"
          aria-expanded={open}
          aria-haspopup="dialog"
          icon="menu"
          label={T("Menu", "メニュー")}
          onClick={() => setOpen(true)}
        />
        <h1>{title}</h1>
        <AccountBar />
      </header>
      <MicrophoneSetup />
      <main>
        {Body ? (
          <Body key={page} />
        ) : (
          <Empty
            art="gear"
            title={
              page === "ai"
                ? T("AI settings are restricted", "AI 設定を開けません")
                : T("Page not found", "ページが見つかりません")
            }
            action={
              <Link className="button" to="/settings">
                {T("Open Settings", "設定を開く")}
              </Link>
            }
          >
            {page === "ai" && (session.accounts && !session.firstAdmin ? needsFirstAdmin() : adminsOnly())}
          </Empty>
        )}
      </main>
    </div>
  );
}
