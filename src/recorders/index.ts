import { lazy } from "react";

export { useRecorderShortcut } from "./useDowayDevice";

// Home only needs the remembered recorder. Load the import tools when the user opens them.
export const RecordersPage = lazy(() =>
  import("./Recorders").then(({ RecordersPage }) => ({ default: RecordersPage })),
);
