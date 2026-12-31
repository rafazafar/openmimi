import { type RefObject, useEffect } from "react";
import { Icon } from "@iconify/react/offline";
import video from "@iconify-icons/solar/videocamera-linear";
import audio from "@iconify-icons/solar/soundwave-linear";
import text from "@iconify-icons/solar/document-text-linear";
import down from "@iconify-icons/solar/alt-arrow-down-linear";
import folder from "@iconify-icons/solar/folder-linear";
import { type Folder } from "../shared/library";
import { kind } from "./library/views";
import { noProject, T } from "./prefs";

export function RecordingIcon({ type }: { type: string }) {
  const media = kind(type);
  const title = { audio: T("Audio", "音声"), video: T("Video", "動画"), text: T("Text", "テキスト") }[media];
  return (
    <span className={`media-tile ${media}`} title={title}>
      <Icon icon={{ video, audio, text }[media]} width={19} />
      <span className="sr">{title}</span>
    </span>
  );
}

export function ProjectFilter({
  projects,
  value,
  change,
  allowUnassigned = false,
}: {
  projects: Folder[];
  value: string;
  change: (id: string) => void;
  allowUnassigned?: boolean;
}) {
  const all = T("All projects", "全プロジェクト");
  return (
    <label className={"project-filter" + (value ? " active" : "")}>
      <Icon icon={folder} width={18} />
      <span>{value === "none" ? noProject() : (projects.find((p) => p.id === value)?.name ?? all)}</span>
      <Icon icon={down} width={14} />
      <select
        aria-label={T("Filter by project", "プロジェクトで絞り込む")}
        value={value}
        onChange={(e) => change(e.currentTarget.value)}
      >
        <option value="">{all}</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.starred ? "★ " : ""}
            {p.name}
          </option>
        ))}
        {allowUnassigned && <option value="none">{noProject()}</option>}
      </select>
    </label>
  );
}

export const projectsFirst = (folders: Folder[]) =>
  folders.filter((f) => f.root).sort((a, b) => Number(b.starred) - Number(a.starred));

/** Limit smooth wheel scrolling to this list. Keep native touch, keyboard and reduced motion. */
export function useListWheel(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const wrapper = ref.current,
      content = wrapper?.firstElementChild;
    if (!wrapper || !content) return;
    const media = matchMedia(
      "(min-width: 821px) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
    );
    let active = true,
      destroy: (() => void) | undefined;
    const update = () => {
      destroy?.();
      destroy = undefined;
      if (!media.matches) return;
      void import("lenis")
        .then(({ default: Lenis }) => {
          if (!active || !media.matches || destroy) return;
          const wheel = new Lenis({ wrapper, content, autoRaf: true, lerp: 0.22 });
          destroy = () => wheel.destroy();
        })
        .catch(() => {
          /* Keep native scrolling if the optional chunk is not available. */
        });
    };
    update();
    media.addEventListener("change", update);
    return () => {
      active = false;
      media.removeEventListener("change", update);
      destroy?.();
    };
  }, [ref]);
}
