import { type ReactNode, useLayoutEffect, useState } from "react";
import { Icon } from "@iconify/react/offline";
import home from "@iconify-icons/solar/home-angle-linear";
import project from "@iconify-icons/solar/case-round-linear";
import ask from "@iconify-icons/solar/stars-linear";
import calendar from "@iconify-icons/solar/calendar-date-linear";
import star from "@iconify-icons/solar/star-linear";
import wave from "@iconify-icons/solar/soundwave-linear";
import apps from "@iconify-icons/solar/widget-linear";
import gear from "@iconify-icons/solar/settings-linear";
import search from "@iconify-icons/solar/magnifier-linear";
import down from "@iconify-icons/solar/alt-arrow-down-linear";
import right from "@iconify-icons/solar/alt-arrow-right-linear";
import fold from "@iconify-icons/solar/panel-left-close-linear";
import expand from "@iconify-icons/solar/panel-left-open-linear";
import { folderPath } from "../shared/library";
import { length, T, when } from "./prefs";
import { useApp, useMeetings } from "./store";
import { FileIcon, Link, PlaceIcon, useMedia, usePath, useWide } from "./ui";

function useFold(key: string) {
  const [closed, setClosed] = useState(() => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  return [
    closed,
    () => {
      setClosed(!closed);
      try {
        localStorage.setItem(key, closed ? "0" : "1");
      } catch {
        /* This choice lasts until the next reload. */
      }
    },
  ] as const;
}

/** A narrow window temporarily uses the icon rail. Keep the user's desktop choice. */
export function useSidebar() {
  const path = usePath();
  const wide = useWide();
  const compact = useMedia("(max-width: 1164px)");
  const [closed, toggle] = useFold("openmimi-sidebar");
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => setOpen(false), [path, wide, compact]);
  return {
    wide,
    folded: wide && (closed || compact),
    open,
    setOpen,
    onFold: compact ? () => setOpen(true) : toggle,
  };
}

export function FoldButton({ folded, onFold }: { folded: boolean; onFold: () => void }) {
  const label = folded ? T("Expand", "開く") : T("Collapse", "折りたたむ");
  return (
    <button
      type="button"
      className="nav-item fold"
      onClick={onFold}
      aria-expanded={!folded}
      title={label}
      aria-label={label}
    >
      <Icon icon={folded ? expand : fold} width={20} />
      <span>{label}</span>
    </button>
  );
}

type ItemProps = { to: string; icon: typeof home; children: string; on?: boolean };
function Item({ to, icon, children, on }: ItemProps) {
  return (
    <Link to={to} className="nav-item" aria-current={on ? "page" : undefined} title={children}>
      <Icon icon={icon} width={20} />
      <span>{children}</span>
    </Link>
  );
}

type Shortcut = { name: string; to: string; icon: ReactNode; current: boolean };
function Group({ links, preference, ...item }: ItemProps & { links: Shortcut[]; preference: string }) {
  const [closed, toggle] = useFold(preference);
  if (!links.length) return <Item {...item} />;
  const within = links.some((link) => link.current);
  return (
    <div className="nav-list">
      <div className="nav-row">
        <Item {...item} on={within ? closed : item.on} />
        <button
          type="button"
          className="icon-button"
          aria-expanded={!closed}
          aria-label={
            closed
              ? T("Show " + item.children, item.children + "を表示")
              : T("Hide " + item.children, item.children + "を隠す")
          }
          onClick={toggle}
        >
          <Icon icon={down} width={16} />
        </button>
      </div>
      {!closed && (
        <div className="nav-children">
          {links.map((link) => (
            <Link
              key={link.to}
              to={link.to}
              className="nav-item sub"
              title={link.name}
              aria-current={link.current ? "page" : undefined}
            >
              {link.icon}
              <span>{link.name}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function Starred() {
  const { list } = useMeetings({ view: "starred" }),
    { folders } = useApp(),
    path = usePath();
  const links = [
    ...(folders ?? [])
      .filter((f) => f.starred && !f.root)
      .map((f) => ({
        name: f.name,
        to: "/folders/" + f.id,
        icon: <PlaceIcon project={false} />,
      })),
    ...(list ?? []).map((m) => ({
      name: m.name,
      to: "/m/" + m.id,
      icon: <FileIcon type={m.contentType} />,
    })),
  ]
    .slice(0, 20)
    .map((item) => ({ ...item, current: path === item.to }));
  return (
    <Group
      to="/records/starred"
      icon={star}
      preference="openmimi-starred-closed"
      links={links}
      on={path === "/records/starred"}
    >
      {T("Starred", "スター付き")}
    </Group>
  );
}

/** Load recent meetings only when the drawer is in use. */
function Recent() {
  const { list } = useMeetings({ view: "recent" }),
    path = usePath();
  if (!list?.length) return null;
  return (
    <div className="nav-recent">
      <Link
        to="/records/recent"
        className="nav-heading"
        aria-current={path === "/records/recent" ? "page" : undefined}
      >
        {T("Recent", "最近の記録")}
        <Icon icon={right} width={15} />
      </Link>
      {list.slice(0, 4).map((meeting) => (
        <Link
          key={meeting.id}
          to={"/m/" + meeting.id}
          className="nav-item recent-record"
          title={meeting.name}
          aria-current={path === "/m/" + meeting.id ? "page" : undefined}
        >
          <FileIcon type={meeting.contentType} />
          <span>
            <b>{meeting.name}</b>
            <small>
              {when(meeting.createdAt).slice(0, 10)}
              {meeting.duration !== null && " · " + length(meeting.duration)}
            </small>
          </span>
        </Link>
      ))}
    </div>
  );
}

function WorkspaceSettings() {
  const {
    session: { workspace, me, accounts },
  } = useApp();
  const settings = T("Settings", "設定");
  return (
    <Link className="nav-account" to="/settings" title={settings}>
      {workspace?.logo ? (
        <img src={"/api/workspace/logo?v=" + workspace.logo} alt="" />
      ) : (
        <span className="nav-workspace">
          <Icon icon={project} width={21} />
        </span>
      )}
      <span>
        <b>{workspace?.name ?? "OpenMimi"}</b>
        <small>{accounts && me ? me.name : T("Shared workspace", "共有ワークスペース")}</small>
      </span>
      <Icon icon={gear} width={21} />
      <span className="sr">{settings}</span>
    </Link>
  );
}

export function Sidebar({
  folded = false,
  onFold,
  onFind,
}: {
  folded?: boolean;
  onFold?: () => void;
  onFind?: () => void;
}) {
  const { folders } = useApp(),
    path = usePath();
  const open = path.startsWith("/folders/")
    ? folderPath(folders ?? [], path.split("/")[2] ?? null)[0]?.id
    : undefined;
  const links = folded
    ? []
    : (folders ?? [])
        .filter((f) => f.root && f.starred)
        .map((f) => ({
          name: f.name,
          to: "/folders/" + f.id,
          icon: <PlaceIcon project />,
          current: open === f.id,
        }));
  return (
    <nav className="sidebar main-nav" aria-label={T("Main", "メイン")}>
      {onFind && (
        <button type="button" className="drawer-search" onClick={onFind}>
          <Icon icon={search} width={19} />
          {T("Quick Find", "クイック検索")}
        </button>
      )}
      <div className="nav-scroll">
        <div className="nav-links">
          <Item to="/" icon={home} on={path === "/"}>
            {T("Home", "ホーム")}
          </Item>
          <Group
            to="/records"
            icon={project}
            preference="openmimi-projects-closed"
            links={links}
            on={
              /^\/(records|folders)/.test(path) &&
              path !== "/records/starred" &&
              !(onFind && path === "/records/recent")
            }
          >
            {T("Projects", "プロジェクト")}
          </Group>
          {folded ? (
            <Item to="/records/starred" icon={star} on={path === "/records/starred"}>
              {T("Starred", "スター付き")}
            </Item>
          ) : (
            <Starred />
          )}
          <Item to="/ask" icon={ask} on={path.startsWith("/ask")}>
            {T("Ask AI", "AIに質問")}
          </Item>
          <Item to="/events" icon={calendar} on={path === "/events"}>
            {T("Upcoming events", "今後の予定")}
          </Item>
          {onFind && <Recent />}
          <div className="nav-tools">
            <Item to="/recorders" icon={wave} on={path === "/recorders"}>
              {T("Recorders", "レコーダー")}
            </Item>
            <Item to="/integrations" icon={apps} on={path === "/integrations"}>
              {T("Integrations & Apps", "連携とアプリ")}
            </Item>
            {!onFind && (
              <Item to="/settings" icon={gear}>
                {T("Settings", "設定")}
              </Item>
            )}
          </div>
        </div>
      </div>
      {onFind && <WorkspaceSettings />}
      {onFold && <FoldButton folded={folded} onFold={onFold} />}
    </nav>
  );
}
