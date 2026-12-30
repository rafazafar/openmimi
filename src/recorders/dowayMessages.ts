import { DowayError } from "../../shared/recorders/protocols/doway";
import { ApiError } from "../api/transport";
import { size, T } from "../prefs";

export function browserHint() {
  return window.isSecureContext
    ? T(
        "For Bluetooth import, open this page in Chrome on a Mac, Windows PC, Chromebook, or Android device.",
        "Bluetooth で取り込むには、Mac、Windows パソコン、Chromebook、または Android 端末の Chrome でこのページを開いてください。",
      )
    : T(
        "To use Bluetooth, open this page with HTTPS.",
        "Bluetooth を使用するには、このページを HTTPS で開いてください。",
      );
}

export function explanation(error: unknown) {
  if (error instanceof DOMException && error.name === "NotSupportedError") return browserHint();
  if (error instanceof DOMException && error.name === "SecurityError")
    return T(
      "Check Bluetooth access in your browser settings.",
      "ブラウザの設定で Bluetooth の使用許可を確認してください。",
    );
  if (error instanceof DowayError) {
    switch (error.code) {
      case "busy":
        return T(
          "Another tab is using this recorder. Wait for it to finish.",
          "別のタブでこのレコーダーを使用しています。操作が終わるまでお待ちください。",
        );
      case "unsupported":
        return T(
          "This recorder can’t import over Bluetooth. Try another device or import an audio file.",
          "このレコーダーでは Bluetooth で取り込めません。別の機器を選択するか、音声ファイルを取り込んでください。",
        );
      case "changed":
        return T(
          "The recorder or file changed. Choose the recorder again.",
          "レコーダーまたはファイルが変わりました。レコーダーを選び直してください。",
        );
      case "invalid":
        return T(
          "This recording is incomplete. Check the file on your recorder.",
          "録音データが不完全です。レコーダーのファイルを確認してください。",
        );
      case "active":
        return T(
          "Stop recording on the device before importing a saved file.",
          "録音を取り込む前にレコーダーで録音を停止してください。",
        );
      case "unavailable":
        return T(
          "This recording is not ready. Check the recorder and try again.",
          "録音の準備ができていません。レコーダーを確認し、再試行してください。",
        );
    }
  }
  return T(
    "Could not read the recorder. Wake the recorder. Disconnect the Doway app and try again.",
    "レコーダーを読み取れません。電源を入れ、Doway との接続を解除し、再試行してください。",
  );
}

export function bytesLabel(bytes: number) {
  return bytes < 1e6 ? Math.ceil(bytes / 1000) + " kB" : size(bytes);
}

export function reconnectHint(error: unknown) {
  if (error instanceof DowayError && error.code === "changed")
    return T("Choose the same recorder to continue.", "同じレコーダーを選択してください。");
  if (error instanceof DOMException && error.name === "SecurityError") return explanation(error);
  return T("Wake your recorder and select it again.", "レコーダーの電源を入れ、もう一度選択してください。");
}

export function uploadError(error: unknown) {
  return error instanceof ApiError &&
    ["configuration_changed", "stale_connection", "destination_forbidden"].includes(error.code ?? "")
    ? T("Check the project and try again.", "プロジェクトを確認して再試行してください。")
    : T(
        "Bluetooth transfer complete. Retry to save this recording.",
        "Bluetooth での受信は完了しました。録音の保存を再試行してください。",
      );
}
