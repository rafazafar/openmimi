/** The part of a media element the player uses, so that a video on another site can stand in for one. */
export type Media = Pick<HTMLMediaElement, "currentTime" | "paused" | "playbackRate" | "pause"> & {
  play(): Promise<void>;
};
export type Heard = {
  onTime: (t: number) => void;
  onPlaying: (on: boolean) => void;
  onLength: (seconds: number) => void;
};

type Site = {
  src: (video: string) => string;
  origin: string;
  hello?: unknown;
  seek: (t: number) => unknown;
  play: unknown;
  pause: unknown;
  speed?: (x: number) => unknown;
  hear: (data: unknown, on: (x: { time?: number; playing?: boolean; length?: number }) => void) => void;
};
const command = (func: string, ...args: unknown[]) => JSON.stringify({ event: "command", func, args }),
  tik = (type: string, value?: unknown) => ({ type, value, "x-tiktok-player": true });
/** Both sites let a page steer their player with messages, which spares loading their scripts into this one. */
const SITES: Record<"youtube" | "tiktok", Site> = {
  youtube: {
    origin: "https://www.youtube-nocookie.com",
    src: (v) =>
      `https://www.youtube-nocookie.com/embed/${v}?enablejsapi=1&playsinline=1&rel=0&origin=${encodeURIComponent(location.origin)}`,
    hello: JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
    seek: (t) => command("seekTo", t, true),
    play: command("playVideo"),
    pause: command("pauseVideo"),
    speed: (x) => command("setPlaybackRate", x),
    hear: (data, on) => {
      if (typeof data !== "string") return;
      const { info } = JSON.parse(data) as {
        info?: { currentTime?: number; duration?: number; playerState?: number } | null;
      };
      if (info && typeof info === "object")
        on({
          time: info.currentTime,
          length: info.duration || undefined,
          playing:
            info.playerState === undefined ? undefined : info.playerState === 1 || info.playerState === 3,
        });
    },
  },
  tiktok: {
    origin: "https://www.tiktok.com",
    src: (v) => `https://www.tiktok.com/player/v1/${v}?rel=0&description=0&music_info=0`,
    seek: (t) => tik("seekTo", t),
    play: tik("play"),
    pause: tik("pause"),
    hear: (data, on) => {
      const m = data as { type?: string; value?: { currentTime?: number; duration?: number } | number };
      if (m.type === "onCurrentTime" && typeof m.value === "object")
        on({ time: m.value.currentTime, length: m.value.duration });
      if (m.type === "onStateChange" && typeof m.value === "number")
        on({ playing: m.value === 1 || m.value === 3 });
    },
  },
};
export const embedAddress = (site: keyof typeof SITES, video: string) => SITES[site].src(video);
/** Steers the player inside a frame. Returns the stand-in and how to let go of it. */
export function steer(
  site: keyof typeof SITES,
  frame: HTMLIFrameElement,
  heard: Heard,
  start: number,
): { media: Media; release: () => void } {
  const s = SITES[site],
    send = (m: unknown) => frame.contentWindow?.postMessage(m, s.origin);
  let time = start,
    playing = false,
    rate = 1,
    begun = false;
  const listen = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow || e.origin !== s.origin) return;
    try {
      s.hear(e.data, (x) => {
        if (x.length) heard.onLength(x.length);
        if (x.playing !== undefined && x.playing !== playing) {
          playing = x.playing;
          heard.onPlaying(playing);
        }
        if (x.time !== undefined && (begun || x.time > 0)) {
          time = x.time;
          heard.onTime(time);
        }
      });
    } catch {
      /* not meant for us */
    }
  };
  // YouTube starts reporting once it has been greeted, which only works when it is ready.
  const greet = s.hello ? setInterval(() => send(s.hello), 500) : 0,
    enough = setTimeout(() => clearInterval(greet), 10_000);
  addEventListener("message", listen);
  return {
    media: {
      get currentTime() {
        return time;
      },
      set currentTime(t) {
        time = t;
        begun = true;
        send(s.seek(t));
        heard.onTime(t);
      },
      get paused() {
        return !playing;
      },
      get playbackRate() {
        return rate;
      },
      set playbackRate(x) {
        rate = x;
        if (s.speed) send(s.speed(x));
      },
      play: async () => {
        if (!begun && start) send(s.seek(start));
        begun = true;
        send(s.play);
      },
      pause: () => send(s.pause),
    },
    release: () => {
      removeEventListener("message", listen);
      clearInterval(greet);
      clearTimeout(enough);
    },
  };
}
