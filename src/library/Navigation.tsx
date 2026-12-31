import type { ReactNode } from "react";
import { foldersInOrder, type View } from "../../shared/library";
import type { Where } from "../api/library";
import { useWays } from "../New";
import { needsAccounts } from "../people";
import { noProject, T } from "../prefs";
import { useApp } from "../store";
import { go, Icon, IconButton, type IconName, Link, Menu, Off } from "../ui";
import { useDrop, drag } from "./drag";
import { useLibraryActions } from "./useLibraryActions";
import { views, ALL, allProjects, UNASSIGNED, PROJECTS } from "./views";
import { folderItems } from "./Menus";

function TreeItem({
  to,
  folder,
  icon,
  children,
  depth = 0,
  on,
  tools,
}: {
  to: string;
  folder?: string | null;
  icon: IconName;
  children: string;
  depth?: number;
  on: boolean;
  tools?: ReactNode;
}) {
  const drop = useDrop(folder ?? null),
    { folders } = useApp(),
    inside = folder !== undefined;
  return (
    <div
      className={`tree-item ${on ? "on" : ""} ${drop.over ? "over" : ""}`}
      style={{ paddingLeft: `calc(9px + ${depth * 6}%)` }}
      {...(inside ? drop.props : {})}
      {...(folder
        ? {
            draggable: true,
            onDragStart: drag({
              folder,
              from: [(folders ?? []).find((f) => f.id === folder)?.parentId ?? null],
              hidden: (folders ?? []).some((f) => f.id === folder && f.everyone === 0),
            }),
          }
        : {})}
    >
      <Link to={to} draggable={false} aria-current={on ? "page" : undefined}>
        <Icon n={icon} size={20} />
        <span>{children}</span>
      </Link>
      {tools}
    </div>
  );
}
export function Tree({ where }: { where: Where | "all" | "projects" }) {
  const { folders, session } = useApp(),
    a = useLibraryActions(),
    v = views(),
    folder = typeof where === "object" && "folder" in where ? where.folder : undefined;
  const view = (k: View) =>
    v[k].personal && !session.accounts ? (
      <Off key={k} className="tree-item" label={v[k].name} why={needsAccounts()}>
        <Icon n={v[k].icon} size={20} />
        {v[k].name}
      </Off>
    ) : (
      <TreeItem
        key={k}
        to={`/records/${k}`}
        icon={v[k].icon}
        on={typeof where === "object" && "view" in where && where.view === k}
      >
        {v[k].name}
      </TreeItem>
    );
  return (
    <nav className="tree" aria-label={T("Projects", "プロジェクト")}>
      {(["recent", "starred", "mine", "shared"] as const).map(view)}
      <hr />
      <TreeItem
        to={ALL}
        icon="list"
        on={where === "all"}
        tools={
          <IconButton
            className="add"
            icon="plus"
            size={12}
            label={T("Create new project", "新しいプロジェクトを作成")}
            onClick={() => a.newFolder(null)}
          />
        }
      >
        {allProjects()}
      </TreeItem>
      <TreeItem to={UNASSIGNED} folder={null} icon="inbox" on={folder === null}>
        {noProject()}
      </TreeItem>
      {foldersInOrder(folders ?? [])
        .filter(({ path }) => path[0]?.root)
        .map(({ folder: f, depth }) => (
          <TreeItem
            key={f.id}
            to={`/folders/${f.id}`}
            folder={f.level === 2 ? f.id : undefined}
            icon={f.everyone === 0 ? "lock" : f.root ? "project" : "folder"}
            depth={depth}
            on={folder === f.id}
            tools={
              <Menu label={f.name} items={folderItems(f, a)}>
                <IconButton icon="more" size={14} label={T(`More for ${f.name}`, `${f.name} のメニュー`)} />
              </Menu>
            }
          >
            {f.name}
          </TreeItem>
        ))}
      <hr />
      {view("trash")}
    </nav>
  );
}
/** On a phone, where the tree has no room, this is the way to the other lists. */
export function Lists({ where }: { where: Where | "all" | "projects" }) {
  const { session } = useApp(),
    view = typeof where === "object" && "view" in where ? where.view : null;
  return (
    <Menu
      label={T("Lists", "一覧")}
      align="start"
      items={[
        {
          label: T("Projects", "プロジェクト"),
          icon: "project",
          on: where === "projects",
          run: () => go(PROJECTS),
        },
        { label: allProjects(), icon: "list", on: where === "all", run: () => go(ALL) },
        {
          label: noProject(),
          icon: "inbox",
          on: typeof where === "object" && "folder" in where,
          run: () => go(UNASSIGNED),
        },
        null,
        ...(Object.entries(views()) as [View, ReturnType<typeof views>[View]][])
          .filter(([, x]) => !x.personal || session.accounts)
          .map(([k, x]) => ({ label: x.name, icon: x.icon, on: k === view, run: () => go(`/records/${k}`) })),
      ]}
    >
      <IconButton className="phone-only" icon="down" size={14} label={T("Choose a list", "一覧を選択")} />
    </Menu>
  );
}
export const NewRecording = ({ folder }: { folder: string | null }) => {
  const ways = useWays(folder);
  return (
    <Menu label={T("New Recording", "新しい記録")} items={ways}>
      <button type="button" className="button primary">
        <Icon n="plus" size={14} />
        {T("New Recording", "新しい記録")}
      </button>
    </Menu>
  );
};
