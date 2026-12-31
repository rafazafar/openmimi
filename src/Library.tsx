import { Failed, Loading } from "./AsyncState";
import { lazy, Suspense } from "react";
import { folderPath } from "../shared/library";
import type { Where } from "./api/library";
import { needsAccounts } from "./people";
import { noProject, T } from "./prefs";
import { ProjectInfo } from "./Project";
import { RecorderPromo } from "./recorders/RecorderPromo";
import { useApp, useMeetings } from "./store";
import { Empty, Icon, IconButton, type IconName, Link, Menu, PlaceIcon, PrivateTag, Star } from "./ui";
import { useLibraryActions } from "./library/useLibraryActions";
import { useTitle } from "./useTitle";
import { Tree, Lists, NewRecording } from "./library/Navigation";
import { Rescued } from "./library/Rescued";
import { ALL, allProjects, UNASSIGNED, views, foldersIn, PROJECTS } from "./library/views";
import { FolderRow, TrashTable, Table } from "./library/Tables";
import { folderItems } from "./library/Menus";

const ProjectKnowledge = lazy(() =>
  import("./ProjectKnowledge").then(({ ProjectKnowledge }) => ({ default: ProjectKnowledge })),
);

/** Everything to choose from: all records, those without a project, and the projects with the latest update first. */
export function ProjectsPage() {
  const { folders, session } = useApp(),
    a = useLibraryActions(),
    projects = folders?.filter((f) => f.root);
  useTitle(T("Projects", "プロジェクト"));
  const place = (to: string, icon: IconName, name: string) => (
    <tr>
      <td className="tick" />
      <td className="name">
        <div>
          <span className="folder-icon">
            <Icon n={icon} size={18} />
          </span>
          <Link to={to}>{name}</Link>
        </div>
      </td>
      <td className="date">--</td>
      <td className="who">--</td>
    </tr>
  );
  return (
    <div className="card records">
      <Tree where="projects" />
      <div className="listing">
        <header>
          <div className="heading">
            <h1>
              <PlaceIcon project />
              <span>{T("Projects", "プロジェクト")}</span>
              <Lists where="projects" />
            </h1>
          </div>
          <button type="button" className="button" onClick={() => a.newFolder(null)}>
            <Icon n="plus" />
            <span>{T("New project", "新しいプロジェクト")}</span>
          </button>
          <NewRecording folder={null} />
        </header>
        <Rescued />
        {projects ? (
          <table>
            <thead>
              <tr>
                <th className="tick" />
                <th className="name">{T("Name", "名前")}</th>
                <th className="date" aria-sort="descending">
                  {T("Last updated", "最終更新")}
                </th>
                <th
                  className={`who ${session.accounts ? "" : "off"}`}
                  title={session.accounts ? undefined : needsAccounts()}
                >
                  {T("Creator", "作成者")}
                </th>
              </tr>
            </thead>
            <tbody>
              {place(ALL, "list", allProjects())}
              {place(UNASSIGNED, "inbox", noProject())}
              {projects.map((f) => (
                <FolderRow key={f.id} f={f} listed />
              ))}
            </tbody>
          </table>
        ) : (
          <Loading />
        )}
      </div>
    </div>
  );
}
/** The records of a project or folder, one of the library views, or a project tab. */
export function Records({
  where,
  projectTab = "records",
}: {
  where: Where | "all";
  projectTab?: "records" | "knowledge" | "about";
}) {
  const { list, problem, retry } = useMeetings(where === "all" ? { view: "recent" } : where),
    { folders, session } = useApp(),
    a = useLibraryActions(),
    all = where === "all",
    folder = !all && "folder" in where ? where.folder : undefined,
    view = !all && "view" in where ? where.view : null,
    v = view && views()[view];
  const here = folder ? folders!.find((f) => f.id === folder)! : null,
    inside = view
      ? foldersIn(view, folders ?? [], session.me?.id)
      : here
        ? folders!.filter((f) => f.parentId === here.id)
        : [];
  const title = here?.name ?? v?.name ?? (all ? allProjects() : noProject()),
    path = here ? folderPath(folders!, here.parentId) : [],
    knowledge = here?.root && projectTab === "knowledge",
    compact = here?.root && projectTab !== "records",
    projectButton = compact ? "button knowledge-project-shortcut" : "button";
  useTitle(title);
  return (
    <div className="card records">
      <Tree where={where} />
      <div className="listing">
        <header className={compact ? "knowledge-project-head" : undefined}>
          <div className="heading">
            {!v && (
              <p className="crumbs">
                <Link to={PROJECTS}>{T("Projects", "プロジェクト")}</Link>
                {path.map((f) => (
                  <span key={f.id}>
                    <Icon n="right" size={12} />
                    <Link to={`/folders/${f.id}`}>{f.name}</Link>
                  </span>
                ))}
              </p>
            )}
            <h1>
              {v ? (
                <Icon n={v.icon} size={20} />
              ) : here ? (
                <PlaceIcon project={here.root} />
              ) : (
                <span className="folder-icon">
                  <Icon n={all ? "list" : "inbox"} size={20} />
                </span>
              )}
              <span>{title}</span>
              {!here && <Lists where={where} />}
              {here && (
                <>
                  {here.everyone === 0 && <PrivateTag />}
                  <Menu label={here.name} align="start" items={folderItems(here, a)}>
                    <IconButton
                      icon="down"
                      size={14}
                      label={
                        here.root
                          ? T("Project menu", "プロジェクトのメニュー")
                          : T("Folder menu", "フォルダのメニュー")
                      }
                    />
                  </Menu>
                  <Star on={here.starred} onChange={(on) => a.star("folders", here.id, on)} />
                </>
              )}
            </h1>
          </div>
          {here?.root && (
            <Link
              className={projectButton}
              to={`/ask/project/${here.id}`}
              aria-label={T("Ask AI", "AIに質問")}
              title={T("Ask AI", "AIに質問")}
            >
              <Icon n="spark" />
              <span>{T("Ask AI", "AIに質問")}</span>
            </Link>
          )}
          {here && a.canShareFolders && (
            <button
              type="button"
              className={projectButton}
              aria-label={here.root ? T("Members", "メンバー") : T("Share", "共有")}
              title={here.root ? T("Members", "メンバー") : T("Share", "共有")}
              onClick={() => a.share("folders", here)}
            >
              <Icon n={here.root ? "people" : "share"} />
              <span>{here.root ? T("Members", "メンバー") : T("Share", "共有")}</span>
            </button>
          )}
          {here?.level === 2 && !compact && (
            <button type="button" className="button" onClick={() => a.newFolder(here.id)}>
              <Icon n="folderPlus" />
              <span>{T("New folder", "新しいフォルダ")}</span>
            </button>
          )}
          {view !== "trash" && <NewRecording folder={here && here.level < 2 ? null : (folder ?? null)} />}
        </header>
        {here?.root && (
          <nav className="tabs project-tabs" aria-label={T("Project views", "プロジェクトの表示")}>
            {(
              [
                ["records", T("Records", "記録")],
                ["knowledge", T("Knowledge", "ナレッジ")],
                ["about", T("Project info", "プロジェクト情報")],
              ] as const
            ).map(([tab, label]) => (
              <Link
                key={tab}
                to={`/folders/${here.id}${tab === "records" ? "" : `/${tab}`}`}
                aria-current={projectTab === tab ? "page" : undefined}
              >
                {label}
              </Link>
            ))}
          </nav>
        )}
        {here && knowledge ? (
          <Suspense fallback={<Loading />}>
            <ProjectKnowledge key={here.id} project={here} />
          </Suspense>
        ) : here?.root && projectTab === "about" ? (
          <ProjectInfo key={here.id} project={here} />
        ) : (
          <>
            {view !== "trash" && <Rescued />}
            {(all || view === "recent") && <RecorderPromo />}
            {problem && <Failed text={problem} retry={retry} />}
            {list && folders ? (
              list.length || inside.length ? (
                view === "trash" ? (
                  <TrashTable meetings={list} />
                ) : (
                  <Table folders={inside} meetings={list} showPlace={!here && folder !== null} />
                )
              ) : (
                <Empty
                  art={v?.icon ?? "folder"}
                  title={
                    v?.empty ??
                    (here
                      ? here.root
                        ? T("This project is empty", "このプロジェクトは空です")
                        : T("This folder is empty", "このフォルダは空です")
                      : all
                        ? T("No records yet", "記録はまだありません")
                        : T("Nothing unassigned", "未分類の記録はありません"))
                  }
                >
                  {v?.hint ??
                    (here
                      ? T(
                          "Record or upload a meeting here, or drag records in from another folder.",
                          "ここに会議を録音・アップロードするか、別のフォルダから記録をドラッグしてください。",
                        )
                      : all
                        ? T(
                            "Record or upload a meeting to get started.",
                            "会議を録音またはアップロードして始めましょう。",
                          )
                        : T(
                            "Records saved without a project are listed here.",
                            "プロジェクトを選ばずに保存した記録がここに表示されます。",
                          ))}
                </Empty>
              )
            ) : (
              !problem && <Loading />
            )}
          </>
        )}
      </div>
    </div>
  );
}
