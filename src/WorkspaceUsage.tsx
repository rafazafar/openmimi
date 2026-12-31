import { reportsApi } from "./api/reports";
import { InlineError } from "./AsyncState";
import { length, size, T } from "./prefs";
import { useApp } from "./store";
import { useResource } from "./useResource";

export function WorkspaceUsage({ storageLabel = T("Storage used", "使用容量") }: { storageLabel?: string }) {
  const { version } = useApp();
  const { data: usage, error, reload } = useResource(reportsApi.usage, { version });
  if (error) return <InlineError text={error} onRetry={reload} />;
  return (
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
        <dt>{storageLabel}</dt>
        <dd>{usage ? size(usage.bytes) : "--"}</dd>
      </div>
    </dl>
  );
}
