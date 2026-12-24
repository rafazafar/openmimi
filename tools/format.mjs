import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const [, , mode, ...paths] = process.argv;
const defaults = [
  "*.ts",
  "{runner,bridge,extension,shared,site,src,test,tools,worker}/**/*.{ts,tsx,mjs,cjs}",
];
const cli = fileURLToPath(new URL("./node_modules/prettier/bin/prettier.cjs", import.meta.url));
const result = spawnSync(process.execPath, [cli, mode, ...(paths.length ? paths : defaults)], {
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
