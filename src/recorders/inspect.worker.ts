import { inspect } from "./inspect";

self.onmessage = async ({ data }: MessageEvent<File>) => self.postMessage(await inspect(data));
