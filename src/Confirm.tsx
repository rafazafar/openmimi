import type { ReactNode } from "react";
import { useApp } from "./store";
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
      submit={{ label: action, destructive: !plain }}
    >
      <p>{children}</p>
    </Dialog>
  );
}
