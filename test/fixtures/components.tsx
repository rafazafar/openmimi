import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { AsyncState } from "../../src/AsyncState";
import { LiveTranscript } from "../../src/LiveTranscript";
import { SearchInput } from "../../src/SearchInput";
import type { Live } from "../../src/live";
import { Checkbox, Dialog } from "../../src/ui";
import { useSelection } from "../../src/useSelection";
import { useResource, useCachedResource } from "../../src/useResource";

const requests: PromiseWithResolvers<string>[] = [];
function load() {
  const request = Promise.withResolvers<string>();
  requests.push(request);
  return request.promise;
}

function Resource({ version, enabled }: { version: number; enabled: boolean }) {
  const { data, loading, error, reload, setData } = useResource(load, { version, enabled });
  return (
    <>
      <AsyncState loading={loading} error={error} label="Loading item" onRetry={reload}>
        <p>{data}</p>
      </AsyncState>
      <button onClick={() => setData((item) => item + "!")}>Edit</button>
    </>
  );
}

function Cached({ scope, enabled, user }: { scope: string; enabled: boolean; user: string }) {
  const cache = useMemo(() => new Map<string, string>(), [user]);
  const { data } = useCachedResource(load, { key: scope, cache, enabled });
  return <p>{data ?? "Empty"}</p>;
}

function Selection({ ids, keepHidden }: { ids: string[]; keepHidden: boolean }) {
  const { picked, chosen, clear, pick, selectAll } = useSelection(
    ids.map((id) => ({ id })),
    { keepHidden },
  );
  return (
    <>
      <Checkbox {...selectAll} />
      {ids.map((id) => (
        <Checkbox key={id} label={id} on={picked.has(id)} onChange={(on) => pick(id, on)} />
      ))}
      <p>{chosen.length} selected</p>
      <button onClick={clear}>Clear</button>
    </>
  );
}

function Search() {
  const [value, setValue] = useState("");
  return (
    <>
      <SearchInput label="Find members" placeholder="Name" value={value} onChange={setValue} />
      <SearchInput plain label="Filter" value={value} onChange={setValue} />
    </>
  );
}

const root = createRoot(document.body);
Object.assign(window, {
  requests,
  resource: (version: number, enabled = true) =>
    root.render(<Resource version={version} enabled={enabled} />),
  cached: (scope: string, enabled = true, user = "A") =>
    root.render(<Cached scope={scope} enabled={enabled} user={user} />),
  selection: (ids: string[], keepHidden: boolean) =>
    root.render(<Selection ids={ids} keepHidden={keepHidden} />),
  search: () => root.render(<Search />),
  dialog: (disabled: boolean) =>
    root.render(
      <Dialog
        title="Confirm change"
        onClose={() => root.render("Closed")}
        submit={{ label: "Delete", disabled, destructive: true }}
        onSubmit={() => root.render("Submitted")}
      >
        <input aria-label="Name" />
      </Dialog>,
    ),
  transcript: (live: Live, spinner = false) =>
    root.render(<LiveTranscript live={live} seconds={64} showSpinner={spinner} />),
});
