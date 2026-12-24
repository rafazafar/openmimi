import { useEffect, useMemo, useRef, useState } from "react";
import type { Summary } from "../shared/minutes";
import { T, usePrefs } from "./prefs";
import { IconButton } from "./ui";

type Look = "root" | "title" | "section" | "leaf";
type Node = { text: string; look: Look; segment: number | null; kids: Node[] };
type Placed = {
  lines: string[];
  look: Look;
  segment: number | null;
  x: number;
  y: number;
  w: number;
  h: number;
  from: { x: number; y: number } | null;
  text: string;
};

const FONT = '-apple-system, system-ui, "Segoe UI", Roboto, "Hiragino Sans", "Noto Sans JP", sans-serif',
  LINE = 18,
  GAP_X = 52;
const WIDEST: Record<Look, number> = { root: 200, title: 220, section: 180, leaf: 300 };
let pen: CanvasRenderingContext2D | null = null;
const width = (t: string, bold: boolean) => {
  pen ??= document.createElement("canvas").getContext("2d")!;
  pen.font = `${bold ? 500 : 400} 12px ${FONT}`;
  return pen.measureText(t).width;
};
const pieces = new Intl.Segmenter(undefined, { granularity: "word" });
/** Breaks text into lines no wider than `max`, between words where the language has them. */
function wrap(text: string, max: number, bold: boolean): string[] {
  const out: string[] = [];
  let line = "";
  const put = (s: string) => {
    if (line && width(line + s, bold) > max) {
      out.push(line.trimEnd());
      line = s.trimStart();
    } else line += s;
  };
  for (const { segment } of pieces.segment(text))
    if (width(segment, bold) > max) [...segment].forEach(put);
    else put(segment);
  if (line.trim() || !out.length) out.push(line.trimEnd());
  return out;
}

function layout(root: Node): { nodes: Placed[]; w: number; h: number } {
  const nodes: Placed[] = [];
  type Sized = { n: Node; lines: string[]; w: number; h: number; tall: number; kids: Sized[]; gap: number };
  const measure = (n: Node): Sized => {
    const bold = n.look !== "leaf",
      lines = wrap(n.text, WIDEST[n.look], bold),
      pad = n.look === "leaf" ? 0 : 20,
      kids = n.kids.map(measure),
      gap = n.kids[0]?.look === "leaf" ? 16 : 28;
    const w = Math.ceil(Math.max(...lines.map((l) => width(l, bold)))) + pad,
      h = lines.length * LINE + (n.look === "leaf" ? 6 : 12);
    return {
      n,
      lines,
      w,
      h,
      kids,
      gap,
      tall: Math.max(h, kids.reduce((s, k) => s + k.tall, 0) + gap * Math.max(0, kids.length - 1)),
    };
  };
  let right = 0;
  const place = (s: Sized, x: number, top: number, from: Placed["from"]) => {
    const y = top + (s.tall - s.h) / 2,
      mid = s.n.look === "leaf" ? y + s.h : y + s.h / 2;
    nodes.push({
      lines: s.lines,
      look: s.n.look,
      segment: s.n.segment,
      text: s.n.text,
      x,
      y,
      w: s.w,
      h: s.h,
      from,
    });
    right = Math.max(right, x + s.w);
    let at =
      top + (s.tall - s.kids.reduce((q, k) => q + k.tall, 0) - s.gap * Math.max(0, s.kids.length - 1)) / 2;
    for (const k of s.kids) {
      place(k, x + s.w + GAP_X, at, { x: x + s.w, y: mid });
      at += k.tall + s.gap;
    }
  };
  const sized = measure(root);
  place(sized, 0, 0, null);
  return { nodes, w: right, h: sized.tall };
}

function outline(s: Summary, name: string): Node {
  const sections = s.sections.map((x): Node => ({
    text: x.heading || T("Summary", "要約"),
    look: "section",
    segment: null,
    kids: x.blocks.map((b) => ({ text: b.text, look: "leaf", segment: b.segment, kids: [] })),
  }));
  // The record is usually named after its minutes, and saying it twice helps nobody.
  return s.title === name
    ? { text: name, look: "root", segment: null, kids: sections }
    : {
        text: name,
        look: "root",
        segment: null,
        kids: [{ text: s.title, look: "title", segment: null, kids: sections }],
      };
}

const FIT = 24;
export function MindMap({
  summary,
  name,
  onPick,
  onSaved,
}: {
  summary: Summary;
  name: string;
  onPick: (segment: number) => void;
  onSaved?: () => void;
}) {
  const prefs = usePrefs(),
    frame = useRef<HTMLDivElement>(null),
    svg = useRef<SVGSVGElement>(null),
    [view, setView] = useState({ x: 0, y: 0, k: 1 }),
    touched = useRef(false),
    drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const map = useMemo(() => layout(outline(summary, name)), [summary, name, prefs.lang]);
  // Drawn with plain colours, not variables, so that the same drawing can be saved as a picture.
  const [ink, setInk] = useState<Record<string, string>>({});
  useEffect(() => {
    const read = () => {
      const probe = document.createElement("i");
      document.body.appendChild(probe);
      const of = (v: string) => {
        probe.style.color = `var(${v})`;
        return getComputedStyle(probe).color;
      };
      setInk({
        ink: of("--ink"),
        body: of("--body"),
        card: of("--card"),
        blue: of("--blue-fill"),
        line: of("--blue"),
        pale: of("--blue-pale"),
      });
      probe.remove();
    };
    read();
    const m = matchMedia("(prefers-color-scheme: dark)");
    m.addEventListener("change", read);
    return () => m.removeEventListener("change", read);
  }, [prefs.theme]);
  const fit = () => {
    const f = frame.current;
    if (!f) return;
    const k = Math.min(1.1, (f.clientWidth - FIT * 2) / map.w, (f.clientHeight - FIT * 2 - 40) / map.h),
      s = Math.max(0.25, k);
    touched.current = false;
    setView({
      k: s,
      x: Math.max(FIT, (f.clientWidth - map.w * s) / 2),
      y: Math.max(FIT + 44, (f.clientHeight - map.h * s) / 2 + 20),
    });
  };
  useEffect(() => {
    fit();
    const o = new ResizeObserver(() => {
      if (!touched.current) fit();
    });
    o.observe(frame.current!);
    return () => o.disconnect();
  }, [map]);
  const zoom = (by: number, at?: { x: number; y: number }) => {
    touched.current = true;
    setView((v) => {
      const f = frame.current!,
        p = at ?? { x: f.clientWidth / 2, y: f.clientHeight / 2 },
        k = Math.min(3, Math.max(0.2, v.k * by));
      return { k, x: p.x - ((p.x - v.x) * k) / v.k, y: p.y - ((p.y - v.y) * k) / v.k };
    });
  };
  useEffect(() => {
    // Added by hand because React listens passively, which cannot stop the page from scrolling.
    const f = frame.current!,
      wheel = (e: WheelEvent) => {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          const b = f.getBoundingClientRect();
          zoom(Math.exp(-e.deltaY / 200), { x: e.clientX - b.left, y: e.clientY - b.top });
        } else {
          touched.current = true;
          setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
        }
      };
    f.addEventListener("wheel", wheel, { passive: false });
    return () => f.removeEventListener("wheel", wheel);
  }, []);
  const download = async () => {
    const pad = 32,
      w = map.w + pad * 2,
      h = map.h + pad * 2,
      copy = svg.current!.cloneNode(true) as SVGSVGElement;
    copy.setAttribute("viewBox", `0 0 ${w} ${h}`);
    copy.setAttribute("width", String(w));
    copy.setAttribute("height", String(h));
    copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    copy.querySelector("g")!.setAttribute("transform", `translate(${pad} ${pad})`);
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
    await image.decode();
    const scale = Math.min(2, 8000 / Math.max(w, h)),
      canvas = document.createElement("canvas");
    canvas.width = w * scale;
    canvas.height = h * scale;
    const g = canvas.getContext("2d")!;
    g.fillStyle = ink.card!;
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(image, 0, 0, canvas.width, canvas.height);
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `${name.replace(/[/\\:*?"<>|]/g, "-")}.png`;
    a.click();
    onSaved?.();
  };
  const fill: Record<Look, [string | undefined, string | undefined]> = {
    root: [ink.ink, ink.card],
    title: [ink.blue, "#fff"],
    section: [ink.pale, ink.ink],
    leaf: ["none", ink.ink],
  };
  return (
    <div
      className="mind-map"
      ref={frame}
      role="figure"
      aria-label={T("Mind map of the minutes", "議事録のマインドマップ")}
      onPointerDown={(e) => {
        if (e.button || (e.target as Element).closest(".map-tools")) return;
        drag.current = { x: e.clientX, y: e.clientY, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x,
          dy = e.clientY - d.y;
        if (!d.moved && Math.hypot(dx, dy) < 4) return;
        if (!d.moved) {
          d.moved = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        d.x = e.clientX;
        d.y = e.clientY;
        touched.current = true;
        setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
    >
      <div className="map-tools" role="toolbar" aria-label={T("Mind map", "マインドマップ")}>
        <IconButton icon="zoomOut" label={T("Zoom out", "縮小")} onClick={() => zoom(1 / 1.2)} />
        <span>{Math.round(view.k * 100)}%</span>
        <IconButton icon="zoomIn" label={T("Zoom in", "拡大")} onClick={() => zoom(1.2)} />
        <IconButton icon="fit" label={T("Fit to view", "全体を表示")} onClick={fit} />
        <IconButton
          icon="full"
          label={T("Full screen", "全画面")}
          onClick={() =>
            void (document.fullscreenElement
              ? document.exitFullscreen()
              : frame.current?.requestFullscreen?.())
          }
        />
        <IconButton
          icon="download"
          label={T("Download as PNG", "PNGでダウンロード")}
          onClick={() => void download()}
        />
      </div>
      <svg ref={svg} width="100%" height="100%" fontFamily={FONT} fontSize="12">
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {map.nodes.map((n, i) => {
            const y = n.look === "leaf" ? n.y + n.h : n.y + n.h / 2;
            return (
              n.from && (
                <path
                  key={i}
                  d={`M${n.from.x} ${n.from.y}C${n.from.x + GAP_X / 2} ${n.from.y} ${n.x - GAP_X / 2} ${y} ${n.x} ${y}`}
                  fill="none"
                  stroke={ink.line}
                  strokeWidth="1.200"
                />
              )
            );
          })}
          {map.nodes.map((n, i) => {
            const play = n.segment !== null,
              [back, text] = fill[n.look];
            return (
              <g
                key={i}
                className={play ? "play-node" : ""}
                onClick={play ? () => onPick(n.segment!) : undefined}
              >
                {play && <title>{T("Play this part", "この部分を再生")}</title>}
                {n.look === "leaf" ? (
                  <>
                    <rect x={n.x} y={n.y} width={n.w} height={n.h} fill="transparent" />
                    <path d={`M${n.x} ${n.y + n.h}H${n.x + n.w}`} stroke={ink.line} strokeWidth="1.200" />
                  </>
                ) : (
                  <rect
                    x={n.x}
                    y={n.y}
                    width={n.w}
                    height={n.h}
                    rx="4"
                    fill={back}
                    stroke={n.look === "section" ? ink.line : "none"}
                  />
                )}
                {n.lines.map((l, j) => (
                  <text
                    key={j}
                    x={n.x + (n.look === "leaf" ? 0 : 10)}
                    y={n.y + (n.look === "leaf" ? 0 : 6) + j * LINE + 13}
                    fill={text}
                    fontWeight={n.look === "leaf" ? 400 : 500}
                  >
                    {l}
                  </text>
                ))}
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
