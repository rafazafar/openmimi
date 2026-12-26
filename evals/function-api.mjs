import { setTimeout as delay } from "node:timers/promises";
import { effectiveRoute } from "../shared/aiSettings.ts";

export async function connect(origin, password) {
  const base = new URL(origin);
  if (!["127.0.0.1", "[::1]", "localhost"].includes(base.hostname))
    throw Error("Use a disposable local OpenMimi instance.");
  let cookie;
  async function call(path, method = "GET", body, rawType) {
    const response = await fetch(new URL("/api" + path, base), {
      method,
      headers: {
        "x-requested-with": "XMLHttpRequest",
        ...(cookie ? { cookie } : {}),
        ...(body === undefined ? {} : { "content-type": rawType ?? "application/json" }),
      },
      body: rawType ? body : body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(240_000),
    });
    if (!response.ok)
      throw Error(`API ${method} ${path.replace(/\/[\da-f-]{36}/g, "/:id")} returned ${response.status}`);
    return response;
  }
  cookie = (await call("/login", "POST", { password })).headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw Error("Could not sign in to the eval instance.");
  const get = async (path) => (await call(path)).json();
  return { call, get };
}

export async function identity(api, feature) {
  const settings = await api.get("/ai-settings");
  const key = { translation: "translate", transcription: "speech" }[feature] ?? feature;
  const route = effectiveRoute(settings, key);
  if (!route) throw Error(`Configure ${feature} on the eval instance first.`);
  return {
    model: route.model,
    effort: route.effort ?? null,
    revision: settings.rev,
    protocol: settings.connections.find(({ id }) => id === route.connection)?.protocol,
  };
}

async function until(read, done) {
  const end = performance.now() + 240_000;
  while (performance.now() < end) {
    const value = await read();
    if (done(value)) return value;
    await delay(250);
  }
  throw Error("The feature did not complete within four minutes.");
}

async function ask(api, body) {
  const start = performance.now();
  const response = await api.call("/ask", "POST", body);
  let chatId;
  let buffer = "",
    transcript = "",
    firstMs,
    done = false;
  try {
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const event = JSON.parse(line.slice(5));
        if (event.type === "chat") chatId = event.id;
        if (event.type === "error") throw Error("Ask AI reported a generation failure.");
        if (event.type === "text" && event.text) {
          firstMs ??= performance.now() - start;
          transcript += event.text;
        }
        if (event.type === "done") done = true;
      }
    }
    if (!done || !transcript.trim()) throw Error("Ask AI did not return a complete answer.");
    return { output: { text: transcript }, firstMs, ms: performance.now() - start };
  } finally {
    if (chatId) await api.call("/chats/" + chatId, "DELETE");
  }
}

export async function recordCase(api, feature, fixture, audio) {
  // This silent header satisfies the upload contract for imported text fixtures.
  const blank = Buffer.from(
    "524946462400000057415645666d74201000000001000100803e0000007d0000020010006461746100000000",
    "hex",
  );
  const bytes = audio ?? blank;
  const { id } = await (
    await api.call("/meetings", "POST", {
      filename: "eval-" + fixture.id + ".wav",
      contentType: "audio/wav",
      size: bytes.length,
      language: fixture.language,
    })
  ).json();
  const path = "/meetings/" + id;
  try {
    const part = await (await api.call(path + "/parts/1", "PUT", bytes, "application/octet-stream")).json();
    await api.call(path + "/import", "POST", {
      parts: [part],
      title: "Eval " + fixture.id,
      duration: fixture.duration ?? fixture.lines?.length * 10,
      createdAt: Date.UTC(2026, 0, 1),
      summary: null,
      speakers: {},
      segments: (fixture.lines ?? ["Audio eval reference withheld."]).map((text, i) => ({
        speaker: "speaker_" + (i % 2),
        start: i * 10,
        end: i * 10 + 5,
        text,
      })),
    });
    const start = performance.now();
    let output, firstTranscriptMs;
    if (feature === "ask") return await ask(api, { question: fixture.question, meeting: id });
    if (feature === "insights") {
      output = await (await api.call(path + "/insights", "POST")).json();
    }
    if (feature === "translation") {
      const target = path + "/translations/" + fixture.target;
      await api.call(target, "POST");
      const result = await until(
        () => api.get(target),
        (value) => value.status !== "working",
      );
      if (result.status !== "ready" || result.missing) throw Error("Translation did not complete.");
      output = result.lines;
    }
    if (feature === "minutes" || feature === "transcription") {
      await api.call(path + (feature === "minutes" ? "/summarize" : "/transcribe"), "POST", {
        language: fixture.output ?? fixture.language,
      });
      const result = await until(
        async () => {
          const meeting = await api.get(path);
          if (
            feature === "transcription" &&
            meeting.segments.some(({ text }) => text !== "Audio eval reference withheld.")
          )
            firstTranscriptMs ??= performance.now() - start;
          return meeting;
        },
        (value) => value.status === "ready" || value.status === "failed",
      );
      if (result.error || result.status !== "ready") throw Error("Meeting processing failed.");
      output = feature === "minutes" ? result.summary : result.segments;
      if (feature === "minutes" && !output) throw Error("Minutes are missing.");
    }
    return { output, ms: performance.now() - start, firstTranscriptMs };
  } finally {
    await api.call(path, "DELETE");
    await api.call("/trash/" + id, "DELETE");
  }
}

export async function liveCase(api, fixture, pcm, openSocket = (url) => new WebSocket(url)) {
  const started = performance.now();
  const { url } = await (await api.call("/live", "POST", { language: fixture.language })).json();
  if (new URL(url).protocol !== "wss:") throw Error("Expected a secure live transcription endpoint.");
  const socket = openSocket(url);
  let partialMs, finalMs;
  const segments = [];
  let settled = false;
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(
        () => reject(Error("No final live transcript before timeout.")),
        fixture.duration * 1000 + 30_000,
      );
      socket.addEventListener("error", () => reject(Error("Live transcription socket failed.")));
      socket.addEventListener("close", () => {
        settled = true;
        reject(Error("Live transcription socket closed early."));
      });
      socket.addEventListener("message", ({ data }) => {
        try {
          const message = JSON.parse(data);
          if (message.message_type === "partial_transcript" && message.text?.trim())
            partialMs ??= performance.now() - started;
          if (message.message_type === "committed_transcript" && message.text?.trim()) {
            segments.push(message.text);
            finalMs = performance.now() - started;
          }
          if (message.error || message.message_type?.endsWith("_error"))
            reject(Error("Live provider returned an error."));
        } catch {
          reject(Error("Invalid live provider response."));
        }
      });
      socket.addEventListener(
        "open",
        () =>
          void (async () => {
            for (let i = 0; i < pcm.length && !settled; i += 3200) {
              socket.send(
                JSON.stringify({
                  message_type: "input_audio_chunk",
                  sample_rate: 16000,
                  audio_base_64: pcm.subarray(i, i + 3200).toString("base64"),
                  commit: false,
                }),
              );
              await delay(100);
            }
            if (settled) return;
            const endOfAudio = performance.now() - started;
            socket.send(
              JSON.stringify({
                message_type: "input_audio_chunk",
                sample_rate: 16000,
                audio_base_64: Buffer.alloc(3200).toString("base64"),
                commit: true,
              }),
            );
            // Allow final VAD or manual commit events to arrive after the last audio chunk.
            const deadline = performance.now() + 12_000;
            while (!settled && performance.now() < deadline) {
              if (finalMs >= endOfAudio && performance.now() - started - finalMs >= 1500) break;
              await delay(100);
            }
            if (!segments.length) throw Error("Live transcription returned no committed text.");
            resolve({
              output: segments.join(" "),
              ms: finalMs,
              partialMs,
              finalLagMs: Math.max(0, finalMs - endOfAudio),
            });
          })().catch(reject),
      );
    });
  } finally {
    settled = true;
    clearTimeout(timer);
    socket.close();
  }
}
