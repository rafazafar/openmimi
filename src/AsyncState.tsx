import type { ReactNode } from "react";
import { T } from "./prefs";
import { Icon } from "./ui";

type LoadingProps = { label?: string } & (
  { spinner: true; lines?: never } | { spinner?: false; lines?: number }
);

export function Loading({ label = T("Loading", "読み込み中"), lines, spinner }: LoadingProps) {
  if (spinner)
    return (
      <p className="hint" role="status">
        <span className="spin" aria-hidden="true" /> {label}
      </p>
    );
  return (
    <div className={lines ? "skeleton lines" : "skeleton"} role="status" aria-label={label}>
      {Array.from({ length: lines ?? 6 }, (_, i) => (
        <i key={i} />
      ))}
    </div>
  );
}

function RetryButton({ onRetry, inline = false }: { onRetry: () => void; inline?: boolean }) {
  return (
    <button type="button" className={inline ? "link" : "button"} onClick={onRetry}>
      {inline ? T("Retry", "再試行") : T("Try again", "再試行")}
    </button>
  );
}

export function InlineError({ text, onRetry }: { text: string | null | undefined; onRetry?: () => void }) {
  if (!text) return null;
  return (
    <p className="problem" role="alert">
      {text}
      {onRetry && (
        <>
          {" "}
          <RetryButton inline onRetry={onRetry} />
        </>
      )}
    </p>
  );
}

export function ErrorNotice({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div className="notice bad" role="alert">
      <Icon n="alert" />
      <p>{text}</p>
      {children}
    </div>
  );
}

export const Failed = ({ text, retry }: { text: string; retry: () => void }) => (
  <ErrorNotice text={text}>
    <RetryButton onRetry={retry} />
  </ErrorNotice>
);

type Props = {
  loading: boolean;
  error: string;
  onRetry: () => void;
  label?: string;
  errorClassName?: string;
  children?: ReactNode;
};

export function AsyncState({ loading, error, onRetry, label, errorClassName, children }: Props) {
  if (error)
    return (
      <div className={errorClassName}>
        <InlineError text={error} />
        <RetryButton onRetry={onRetry} />
      </div>
    );
  return loading ? <Loading label={label} lines={3} /> : children;
}
