import { useMeetStatus } from "./Runners";
import { finishFirst, T } from "./prefs";
import { canShareSound, mobile } from "./recorder";
import type { RecordingAction } from "../shared/accounts";
import { useApp } from "./store";
import { go, type IconName } from "./ui";
import { RecordDialog } from "./recording/RecordDialog";
import { UploadDialog } from "./recording/UploadDialog";
import { botLabel, LinkDialog } from "./recording/LinkDialog";
import { ScreenDialog } from "./recording/ScreenDialog";

type Way = {
  hint?: string;
  label: string;
  icon: IconName;
  id: Exclude<RecordingAction, "recorder">;
  run?: () => void;
  why?: string;
};

/** Home and the New Recording menu share the same actions. */
export function useWays(folder: string | null = null) {
  const runner = useMeetStatus(),
    { show, busy } = useApp(),
    run = (dialog: React.ReactNode) => (busy ? undefined : () => show(dialog)),
    why = busy ? finishFirst() : undefined;
  // Keep the browser support hints on desktop, and keep temporary busy states on all devices.
  const showSharing = canShareSound || !mobile;
  const ways: Way[] = [
    {
      id: "mic",
      icon: "mic",
      label: T("Instant record", "すぐに録音"),
      why,
      run: run(<RecordDialog folder={folder} />),
    },
    {
      id: "upload",
      icon: "fileUp",
      label: mobile
        ? T("Upload file", "アップロード")
        : T("Upload & transcribe", "アップロードして文字起こし"),
      why,
      run: run(<UploadDialog folder={folder} />),
    },
    {
      id: "bot",
      icon: "bot",
      label: botLabel(),
      hint: runner.hint,
      run: async () =>
        (await runner.canSend()) ? show(<LinkDialog folder={folder} bot />) : go("/settings/runners"),
    },
  ];
  if (showSharing)
    ways.push({
      id: "tab",
      icon: "wave",
      label: T("Record tab audio", "タブの音声を録音"),
      why: canShareSound
        ? why
        : T("This browser cannot record a tab", "このブラウザではタブの音声を録音できません"),
      run: canShareSound ? run(<RecordDialog folder={folder} sound="both" />) : undefined,
    });
  ways.push({
    id: "url",
    icon: "play2",
    label: mobile ? T("Transcribe URL", "URLを指定") : T("Transcribe from URL", "URLから文字起こし"),
    run: () => show(<LinkDialog folder={folder} />),
  });
  if (showSharing)
    ways.push({
      id: "screen",
      icon: "screen",
      label: T("Record screen", "画面を録画"),
      why: canShareSound
        ? why
        : T("This browser cannot record the screen", "このブラウザでは画面を録画できません"),
      run: canShareSound ? run(<ScreenDialog folder={folder} />) : undefined,
    });
  return ways;
}
