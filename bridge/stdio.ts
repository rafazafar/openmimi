import { spawn } from "node:child_process";
import { check, JSON_LIMIT, object } from "../shared/recorders/normalize";
import type { Fields, McpTransport } from "../shared/recorders/ports";

export const childEnv = () => ({
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  USERPROFILE: process.env.USERPROFILE,
  SystemRoot: process.env.SystemRoot,
});

export async function* messages(stream: AsyncIterable<Uint8Array>) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "",
    total = 0;
  for await (const bytes of stream) {
    check((total += bytes.length) <= JSON_LIMIT * 8);
    const lines = (pending + decoder.decode(bytes, { stream: true })).split("\n");
    pending = lines.pop()!;
    check(pending.length <= JSON_LIMIT);
    for (const line of lines) {
      if (!line.trim()) continue;
      check(line.length <= JSON_LIMIT);
      const value = object(JSON.parse(line));
      if (value.id === undefined && typeof value.method === "string") continue;
      yield value;
    }
  }
  check(!pending.trim() && !decoder.decode());
}

export function stdio(provider: "plaud" | "onemira"): McpTransport {
  const child = spawn(
    provider === "plaud" ? "plaud-mcp" : "mira",
    provider === "plaud" ? [] : ["mcp", "serve"],
    { shell: false, env: childEnv(), stdio: ["pipe", "pipe", "ignore"] },
  );
  child.on("error", () => child.stdout.destroy());
  child.stdin.on("error", () => child.stdout.destroy());
  const input = messages(child.stdout);
  async function write(message: Fields) {
    check(!child.killed && child.exitCode === null);
    await new Promise<void>((resolve, reject) =>
      child.stdin.write(JSON.stringify(message) + "\n", (err) => (err ? reject(err) : resolve())),
    );
  }
  return {
    async request(message, signal) {
      const timeout = AbortSignal.any([AbortSignal.timeout(30000), ...(signal ? [signal] : [])]);
      const cancel = () => {
        child.kill();
        child.stdout.destroy();
      };
      timeout.throwIfAborted();
      timeout.addEventListener("abort", cancel);
      try {
        await write(message);
        const response = await input.next();
        check(!response.done, "MCP disconnected.");
        return response.value;
      } finally {
        timeout.removeEventListener("abort", cancel);
      }
    },
    notify: write,
    async close() {
      child.stdin.end();
      child.kill();
    },
  };
}
