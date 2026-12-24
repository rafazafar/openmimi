import type { ReactNode } from "react";
import { useApp } from "./store";
import { T } from "./prefs";
import { Dialog } from "./ui";
export function Confirm({
  title,
  action,
  plain,
  onYes,
  children,
}: {
  title: string;
  action: string;
  /** Nothing is lost by it. */ plain?: boolean;
  onYes: () => void;
  children: ReactNode;
}) {
  const { show } = useApp();
  return (
    <Dialog
      title={title}
      onClose={() => show(null)}
      onSubmit={() => {
        show(null);
        onYes();
      }}
      actions={
        <>
          <button type="button" className="button" onClick={() => show(null)}>
            {T("Cancel", "キャンセル")}
          </button>
          <button className={`button ${plain ? "primary" : "destructive"}`}>{action}</button>
        </>
      }
    >
      <p>{children}</p>
    </Dialog>
  );
}
