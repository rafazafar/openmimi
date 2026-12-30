import { manifests } from "../../shared/recorders/catalog";
import { UploadDialog } from "../New";
import { useApp } from "../store";
import type { Provider } from "../../shared/recorders/types";
import { T } from "../prefs";
import { Icon } from "../ui";
import { names } from "./families";
import { Device } from "./icons";

export function methods() {
  return {
    "comu-rest": [
      T("Import notes from Comu", "Comu のノートを取り込む"),
      T(
        "In Comu, go to Me → Developers → API Keys. Create a key and paste it here.",
        "Comu で「Me」→「Developers」→「API Keys」を開きます。キーを作成して、ここに貼り付けてください。",
      ),
    ],
    "doway-gatt": [
      T("Import over Bluetooth", "Bluetooth で取り込む"),
      T(
        "Disconnect the recorder from the DOWAY app. Save these settings, then choose your recorder in the browser.",
        "DOWAY アプリとレコーダーの接続を解除します。設定を保存し、ブラウザでレコーダーを選択します。",
      ),
    ],
    "omi-gatt": [
      T("Record over Bluetooth", "Bluetooth で録音"),
      T(
        "Turn on your Omi and keep it nearby. Select it in the Bluetooth list to start recording.",
        "Omi の電源を入れて近くに置きます。端末を選ぶと録音が始まります。停止して取り込むと保存されます。",
      ),
    ],
    "omi-rest": [
      T("Import conversations", "会話を取り込む"),
      T(
        "Create an API key in Omi’s developer settings. Paste it here to import saved conversations.",
        "Omi の開発者設定で API キーを作成し、ここに貼り付けてください。",
      ),
    ],
    "pocket-rest": [
      T("Import from Pocket", "Pocket から取り込む"),
      T(
        "In Pocket, open Settings → Developer → API keys. Create a key and paste it here.",
        "Pocket の「設定」→「開発者」→「API キー」でキーを作成し、ここに貼り付けてください。",
      ),
    ],
    "plaud-mcp": [
      T("Connect Plaud Cloud", "Plaud Cloud と連携"),
      T(
        "Sign in with your Plaud Personal account to automatically sync recordings, audio, transcripts, and notes.",
        "Plaud の個人アカウントでサインインし、録音・音声・文字起こし・ノートを自動同期します。",
      ),
    ],
    "clip-usb": [
      T("Import from a USB drive", "USB ドライブから取り込む"),
      T(
        "Plug the Clip into your computer. Save these settings, then select an audio file on the Clip drive.",
        "Clip をパソコンに接続します。設定を保存し、Clip のドライブから音声ファイルを選択します。",
      ),
    ],
    "onemira-okf": [
      T("Import files from your C1", "C1 のファイルを取り込む"),
      T(
        "After saving, choose one Markdown file. Include the WAV file with the same name if you want the audio.",
        "設定を保存したら、Markdown ファイルを 1 つ選びます。音声も取り込む場合は同名の WAV ファイルも選びます。",
      ),
    ],
    "essential-mcp": [
      T("Import Essential notes", "Essential のノートを取り込む"),
      T(
        "Open the Essential MCP settings. Copy the server address, token and names of the list and detail tools.",
        "Essential の MCP 設定からサーバーの URL、トークン、一覧と詳細のツール名をコピーします。",
      ),
    ],
    "hidock-jensen": [
      T("Import over USB", "USB で取り込む"),
      T(
        "This is an experimental method. Close the HiDock app. Check your model and firmware before you connect.",
        "試験運用中の機能です。HiDock アプリを閉じ、機種とファームウェアを確認してください。",
      ),
    ],
    "pocket-libre": [
      T("Use Bluetooth (unofficial)", "Bluetooth を使う（非公式）"),
      T(
        "You need a PKT01 with firmware 1.7 or 1.8 and a session key file.",
        "PKT01 のバージョン 1.7 または 1.8 とセッションキーファイルが必要です。",
      ),
    ],
    "plaud-cli": [
      T("Use the Plaud command line", "Plaud CLI を使う"),
      T(
        "The bridge runs on your computer. Install the Plaud CLI and the OpenMimi bridge. After saving, open Settings → Advanced to generate a token. If you use Cloudflare Access, ask your administrator to allow bridge uploads.",
        "パソコンに Plaud CLI と OpenMimi ブリッジをインストールしてください。保存後、「設定」→「詳細設定」でトークンを発行します。Cloudflare Access を使用する場合は、管理者にアップロードの許可を依頼してください。",
      ),
    ],
    "onemira-mcp": [
      T("Sync with a OneMira server", "OneMira サーバーと同期"),
      T(
        "Copy the URL and access token from your OneMira MCP server settings.",
        "OneMira MCP サーバーの設定から URL とアクセストークンをコピーしてください。",
      ),
    ],
    "omi-push": [
      T("Receive new conversations", "新しい会話を受信"),
      T(
        "Enter your Omi integration user ID. After saving, copy the webhook URL and secret to your integration.",
        "Omi 連携のユーザー ID を入力します。保存後、ウェブフックの URL とシークレットを連携先にコピーします。",
      ),
    ],
    "pocket-push": [
      T("Receive new notes", "新しいノートを受信"),
      T(
        "Enter your Pocket user ID. After saving, copy the webhook URL and secret to your integration.",
        "Pocket のユーザー ID を入力します。保存後、ウェブフックの URL とシークレットを連携先にコピーします。",
      ),
    ],
  } satisfies Record<string, [string, string]>;
}

export function available(id: string) {
  if (id === "omi-gatt" || id === "pocket-libre" || id === "doway-gatt")
    return !!navigator.bluetooth?.requestDevice;
  if (id === "hidock-jensen") return !!navigator.usb?.requestDevice;
  return true;
}

export type Method = keyof ReturnType<typeof methods>;

export function AudioUpload({ primary = false }: { primary?: boolean } = {}) {
  const { busy, show } = useApp();
  return (
    <button
      className={"button audio-upload" + (primary ? " primary" : "")}
      disabled={busy}
      onClick={() => show(<UploadDialog />)}
    >
      <Icon n="fileUp" size={18} />
      {T("Import audio file", "音声ファイルを取り込む")}
    </button>
  );
}

export function MethodPicker({
  provider,
  choose,
  disabled,
}: {
  provider: Exclude<Provider, "storage">;
  choose(id: Method): void;
  disabled: boolean;
}) {
  const preview = import.meta.env.VITE_COMU_PREVIEW === "1";
  const bluetooth = available("omi-gatt");
  const descriptions = {
    comu: !preview
      ? T(
          "Export the audio from your Comu app. Then select the file here to transcribe it.",
          "Comu アプリから音声を出力します。ここでファイルを選択して文字起こしを開始します。",
        )
      : T(
          "Choose transcripts and summaries from your Comu account, or import an audio file you exported.",
          "Comu アカウントから文字起こしと要約を選択するか、出力した音声ファイルを取り込みます。",
        ),
    plaud: T(
      "Sign in with Plaud to automatically sync recordings, audio, transcripts, and summaries from Plaud Cloud.",
      "Plaud でサインインし、Plaud Cloud から録音・音声・文字起こし・要約を自動同期します。",
    ),
    omi: bluetooth
      ? T(
          "Record with a nearby Omi, or import past conversations from your account.",
          "近くの Omi で録音するか、アカウントから過去の会話を取り込みます。",
        )
      : T("Import past conversations from your Omi account.", "Omi アカウントから過去の会話を取り込みます。"),
    pocket: T(
      "Import notes and transcripts from your Pocket account.",
      "Pocket アカウントからノートと文字起こしを取り込みます。",
    ),
    clip: T(
      "Plug your Clip into your computer. Choose a save location, then select a recording on the USB drive.",
      "Clip をパソコンに接続します。保存先を指定し、USB ドライブから録音を選択します。",
    ),
    essential: T(
      "Import notes, transcripts and tasks. You’ll need the server details from Essential settings.",
      "ノート、文字起こし、タスクを取り込みます。Essential の設定でサーバー情報を確認してください。",
    ),
    onemira: T(
      "Import a Markdown note from your C1. You can include the matching WAV file.",
      "C1 から Markdown ノートを取り込みます。同名の WAV ファイルも追加できます。",
    ),
    doway: bluetooth
      ? T(
          "Import recordings directly from a compatible recorder. Tested with X Note firmware 228344. Other DOWAY models may use a different protocol.",
          "対応するレコーダーから録音を直接取り込みます。X Note のファームウェア 228344 で動作を確認しました。他の機種では通信方式が異なる場合があります。",
        )
      : T(
          "Use Chrome on a Mac for Bluetooth import, or select an audio file from your recorder.",
          "Bluetooth で取り込むには Mac の Chrome を使用します。録音ファイルを直接選択することもできます。",
        ),
    hidock: available("hidock-jensen")
      ? T(
          "USB import is experimental. Close the HiDock app and connect your dock by USB.",
          "USB 取り込みは試験運用中です。HiDock アプリを終了し、USB で接続してください。",
        )
      : T(
          "To import over USB, open this page in Chrome or Edge on your computer.",
          "USB で取り込むには、パソコンの Chrome または Edge でこのページを開いてください。",
        ),
  };
  const primary: Record<typeof provider, [Method, string]> = {
    comu: ["comu-rest", T("Set up Comu (preview)", "Comu を設定（プレビュー）")],
    plaud: ["plaud-mcp", T("Set up Plaud Cloud", "Plaud Cloud を設定")],
    omi: bluetooth
      ? ["omi-gatt", T("Record with Bluetooth", "Bluetooth で録音")]
      : ["omi-rest", T("Import past conversations", "過去の会話を取り込む")],
    pocket: ["pocket-rest", T("Set up Pocket", "Pocket を設定")],
    clip: ["clip-usb", T("Set up USB import", "USB 取り込みを設定")],
    essential: ["essential-mcp", T("Set up Essential", "Essential を設定")],
    onemira: ["onemira-okf", T("Set up file import", "ファイル取り込みを設定")],
    doway: ["doway-gatt", T("Set up Bluetooth import", "Bluetooth 取り込みを設定")],
    hidock: ["hidock-jensen", T("Set up USB import", "USB 取り込みを設定")],
  };
  const extra: Partial<Record<Provider, Method[]>> = {
    plaud: ["plaud-cli"],
    omi: ["omi-push"],
    pocket: ["pocket-push", "pocket-libre"],
    onemira: ["onemira-mcp"],
  };
  const [id, title] = primary[provider],
    advanced = extra[provider]?.filter(available);
  const labels = methods();
  return (
    <div className="method-picker">
      <div className="recorder-hero">
        <Device provider={provider} />
      </div>
      <h2>{names[provider]}</h2>
      <p>{descriptions[provider]}</p>
      {available(id) && (!manifests[provider].preview || preview) && (
        <button className="button primary" data-method={id} disabled={disabled} onClick={() => choose(id)}>
          <Icon
            n={
              id.endsWith("-gatt")
                ? "wave"
                : id.endsWith("usb") || id === "onemira-okf" || id === "hidock-jensen"
                  ? "fileUp"
                  : "cloud"
            }
            size={19}
          />
          {title}
        </button>
      )}
      {manifests[provider].audioUpload && <AudioUpload primary={!!manifests[provider].preview && !preview} />}
      {id === "omi-gatt" && bluetooth && (
        <button
          className="button"
          disabled={disabled}
          data-method="omi-rest"
          onClick={() => choose("omi-rest")}
        >
          {T("Import past conversations", "過去の会話を取り込む")}
        </button>
      )}
      {!!advanced?.length && (
        <details>
          <summary>{T("Advanced options", "詳細設定")}</summary>
          {advanced.map((path) => (
            <button
              className="button"
              key={path}
              data-method={path}
              disabled={disabled}
              onClick={() => choose(path)}
            >
              {labels[path][0]}
            </button>
          ))}
        </details>
      )}
    </div>
  );
}
