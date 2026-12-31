import { useCallback, useState } from "react";
import { T } from "./prefs";

/** Only visible rows count toward bulk actions. A filtered list can keep other selections. */
export function useSelection<Row extends { id: string }>(rows: readonly Row[], { keepHidden = false } = {}) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const chosen = rows.filter(({ id }) => picked.has(id));
  const clear = useCallback(() => setPicked(new Set()), []);
  const pick = useCallback((id: string, on?: boolean) => {
    setPicked((current) => {
      const next = new Set(current);
      if (on ?? !current.has(id)) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const selectAll = {
    label: T("Select all", "すべて選択"),
    disabled: rows.length === 0,
    on: rows.length > 0 && chosen.length === rows.length,
    some: chosen.length > 0 && chosen.length < rows.length,
    onChange(on: boolean) {
      setPicked((current) => {
        const next = new Set(keepHidden ? current : []);
        for (const { id } of rows) {
          if (on) next.add(id);
          else next.delete(id);
        }
        return next;
      });
    },
  };
  return { picked, chosen, pick, clear, selectAll };
}
