import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { installCapture, join, meetSignals } from "./meet.ts";

test(
  "admission and notice precede capture, refusal and timeout never record",
  { skip: !process.env.CHROMIUM },
  async (t) => {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
    t.after(() => browser.close());
    const guest = await browser.newPage();
    await guest.setContent(
      `<dialog open><button onclick="this.parentNode.remove()">Continue without microphone and camera</button></dialog><h1>You can't join this video call</h1>`,
    );
    const steps: string[] = [];
    assert.equal(
      await join(
        guest,
        false,
        new AbortController().signal,
        () => assert.fail("must not request admission"),
        100,
        (step) => steps.push(step),
      ),
      "guest-blocked",
    );
    assert.deepEqual(steps, ["prejoin", "continue-without-devices"]);
    await guest.setContent('<input aria-label="Your name"><button>Join now</button>');
    assert.equal(
      await join(guest, false, new AbortController().signal, () => assert.fail(), 100, undefined, true),
      "signin-required",
    );
    await guest.setContent("<button>Join now</button><p>Access denied</p>");
    assert.equal(
      await join(guest, false, new AbortController().signal, () => {}, 100, undefined, true),
      "refused",
    );
    // The panel is already open. The editor has no label, and Enter would only add a newline.
    await guest.setContent(`<button>Join now</button><button>Leave call</button>
      <button aria-expanded="true" aria-controls="messages" onclick="this.remove()">Chat</button>
      <div id="messages"><div contenteditable="true"></div>
      <button onclick="document.querySelector('output').textContent=this.previousElementSibling.textContent">Send</button></div>
      <div contenteditable="true" aria-label="Ask Gemini"></div><output></output>
      <script>window.startCapture=async()=>{if(!document.querySelector("output").textContent.includes("OpenMimi"))throw Error("missing notice");document.body.innerHTML=""}</script>`);
    const phases: string[] = [];
    assert.equal(
      await join(guest, false, new AbortController().signal, (p) => phases.push(p), 100, undefined, true),
      undefined,
    );
    assert.deepEqual(phases, ["lobby", "announcing", "recording"]);
    await guest.close();
    for (const result of ["refused", "not-admitted", "accepted"]) {
      const page = await browser.newPage(),
        phases: string[] = [];
      await page.setContent(`<input aria-label="Your name"><button>Ask to join</button><section></section><script>
 const root=document.querySelector('section');
 document.querySelector('button').onclick=()=>{
 root.innerHTML=${JSON.stringify(result === "refused" ? "Access denied" : result === "accepted" ? "<button>Leave call</button><button>Chat with everyone</button><textarea aria-label='Send a message'></textarea><div contenteditable='true' aria-label='Ask Gemini'></div>" : "")};
 };
 document.addEventListener("keydown",e=>{if(e.key==="Enter" && e.target.tagName==="TEXTAREA"){const p=document.createElement('p');p.innerText=e.target.value;root.appendChild(p)}});
 window.startCapture=async()=>{if(!root.innerText.includes("録音中"))throw Error("no notice");root.innerHTML="";};
 </script>`);
      const failure = await join(page, true, new AbortController().signal, (p) => phases.push(p), 100);
      assert.equal(failure, result === "accepted" ? undefined : result);
      assert.deepEqual(phases, result === "accepted" ? ["lobby", "announcing", "recording"] : ["lobby"]);
      await page.setContent("<p>Private name: Sign in to join</p>");
      assert.deepEqual(await meetSignals(page), ["sign-in-required"]);
      await page.close();
    }
  },
);

test(
  "Chrome forwards incoming WebRTC frames only after the notice",
  { skip: !process.env.CHROMIUM },
  async (t) => {
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM,
      args: ["--autoplay-policy=no-user-gesture-required"],
    });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await installCapture(page);
    let received = 0;
    await page.exposeFunction("receivePCM", (data: string) => {
      received += Buffer.from(data, "base64").length;
    });
    // Use an allowed origin under the runner's browser policy. Serve the fixture locally.
    const fixture = "https://meet.google.com/";
    await page.route("**/*", (route) =>
      route.request().url() === fixture
        ? route.fulfill({ contentType: "text/html", body: "<title>Local WebRTC fixture</title>" })
        : route.abort(),
    );
    await page.goto(fixture);
    await page.evaluate(() => {
      const stream = new AudioContext().createMediaStreamDestination().stream;
      const peer = new RTCPeerConnection();
      peer.dispatchEvent(
        new RTCTrackEvent("track", {
          track: stream.getAudioTracks()[0]!,
          receiver: peer.addTransceiver("audio").receiver,
          transceiver: peer.getTransceivers()[0]!,
        }),
      );
    });
    assert.equal(received, 0);
    await page.evaluate(() => window.startCapture());
    await t.waitFor(() => received > 0, { timeout: 5000 });
    assert.equal(received % 8192, 0);
  },
);
