import { openAsBlob } from "node:fs";
import { lstat } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { clipFile } from "../shared/recorders/files";
import { check, field } from "../shared/recorders/normalize";
import { oneMira } from "../shared/recorders/providers/onemira/adapter";
import { plaud } from "../shared/recorders/providers/plaud/adapter";
import { okf, parseOkf } from "../shared/recorders/protocols/okf";
import { authentication, client } from "./client";
import { pullPlaud } from "./plaud";
import { stdio } from "./stdio";

const setting = (name: string) => field(process.env[name], 16384);
async function main() {
  const [source, mode, arg, wav] = process.argv.slice(2);
  check(source && arg && /^[\w-]+$/.test(source));
  const listing = (mode === "plaud" || mode === "onemira") && arg === "--list";
  const send = listing
    ? undefined
    : await client(setting("OPENMIMI_URL"), authentication(source, process.env));
  if (!send) {
    const adapter = mode === "plaud" ? plaud(stdio(mode)) : oneMira(stdio("onemira"), parseOkf);
    try {
      return await adapter.list!({ limit: 10 });
    } finally {
      await adapter.close?.();
    }
  }
  if (mode === "plaud-audio") return pullPlaud(arg, setting("PLAUD_AUDIO_HOST"), (r) => send(source, r));
  if (mode === "clip" || mode === "okf") {
    const selected = [arg, ...(wav ? [wav] : [])].map((p) => resolve(p));
    for (const file of selected)
      check(dirname(file) === dirname(selected[0]!) && (await lstat(file)).isFile());
    const file = selected[0]!;
    if (mode === "clip")
      return send(
        source,
        await clipFile(await openAsBlob(file), basename(file), Math.floor((await lstat(file)).mtimeMs)),
      );
    const adapter = okf({
      async list() {
        return selected.map((p) => basename(p));
      },
      async open(name) {
        const file = selected.find((p) => basename(p) === name);
        check(file);
        return openAsBlob(file);
      },
    });
    const item = await adapter.read!({ kind: "sessions", externalId: basename(file) }, { audio: !!wav });
    check(item && (!wav || item.audio));
    return send(source, item);
  }
  check(mode === "plaud" || mode === "onemira");
  const adapter = mode === "plaud" ? plaud(stdio(mode)) : oneMira(stdio(mode), parseOkf);
  try {
    const record = await adapter.read!({ kind: mode === "plaud" ? "files" : "sessions", externalId: arg });
    check(record);
    return await send(source, record);
  } finally {
    await adapter.close?.();
  }
}
main().then(
  (v) => console.log(JSON.stringify(v)),
  () => {
    console.error("Import failed. Check the selected source, account, credentials, file or tool schema.");
    process.exitCode = 1;
  },
);
