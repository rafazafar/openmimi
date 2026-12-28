import type { ReactNode } from "react";
import { T } from "./prefs";
import { later } from "./ui";
export function Row({
  name,
  hint,
  off,
  why,
  children,
}: {
  name: ReactNode;
  hint?: ReactNode;
  off?: boolean;
  why?: string;
  children?: ReactNode;
}) {
  return (
    <div className={`row ${off ? "off" : ""}`} title={off ? (why ?? later()) : undefined}>
      <div>
        <b>{name}</b>
        {hint && <small>{hint}</small>}
      </div>
      {children}
    </div>
  );
}
/** A switch. Without `onChange` it only shows how things are, and says why. */
export const Toggle = ({
  on,
  label,
  why,
  onChange,
}: {
  on: boolean;
  label: string;
  why?: string;
  onChange?: (on: boolean) => void;
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-disabled={!onChange || undefined}
    aria-label={label}
    title={onChange ? undefined : (why ?? later())}
    className={`toggle ${onChange ? "live-switch" : ""}`}
    onClick={onChange && (() => onChange(!on))}
  />
);
export const adminsOnly = () => T("Only an admin can change this.", "変更できるのは管理者だけです。");
