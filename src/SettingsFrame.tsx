import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { gsap } from "gsap";
import { Icon } from "@iconify/react/offline";
import arrow from "@iconify-icons/solar/arrow-left-linear";
import open from "@iconify-icons/solar/arrow-right-up-linear";
import chevron from "@iconify-icons/solar/alt-arrow-right-linear";
import search from "@iconify-icons/solar/magnifer-linear";
import clear from "@iconify-icons/solar/close-circle-bold";
import apps from "@iconify-icons/solar/widget-linear";
import lock from "@iconify-icons/solar/lock-keyhole-linear";
import { AccountBar, NavigationDrawer, SidebarBrand } from "./Shell";
import { FoldButton, useSidebar } from "./Sidebar";
import { MicrophoneSetup } from "./MicrophoneSetup";
import { T } from "./prefs";
import { Empty, IconButton, Link } from "./ui";

type Page = {
  id: string;
  icon: typeof search;
  name: string;
  keywords?: string;
} & ({ body: () => ReactNode; why?: never } | { body?: never; why: string });

export type SettingsGroup = { title: string; pages: Page[] };
type FrameProps = { groups: SettingsGroup[]; page: string };

function SettingsNavigation({
  groups,
  page,
  desktop,
  focusSearch,
}: FrameProps & { desktop?: ReturnType<typeof useSidebar>; focusSearch?: boolean }) {
  const folded = desktop?.folded;
  const setOpen = desktop?.setOpen;
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const links = useRef<HTMLDivElement>(null);
  const filter = query.trim().toLowerCase();
  const terms = filter.split(/\s+/);
  const matches = (text: string) => terms.every((term) => text.toLowerCase().includes(term));
  const visible = groups
    .map(({ title, pages }) => ({
      title,
      pages: pages.filter((p) => matches([title, p.name, p.keywords].join(" "))),
    }))
    .filter((group) => group.pages.length);
  const integrations = T("Integrations & Apps", "連携とアプリ");

  useLayoutEffect(() => setQuery(""), [page, folded]);
  useEffect(() => {
    if (focusSearch) input.current?.focus();
  }, [focusSearch]);
  useEffect(() => {
    // The drawer must be open before the browser can locate the current page.
    if (!filter) links.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [page, filter, folded]);
  useEffect(() => {
    if (!setOpen) return;
    function onKey(event: KeyboardEvent) {
      if (
        event.key !== "/" ||
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.isComposing ||
        document.querySelector("dialog[open], [role=menu]") ||
        !(event.target instanceof HTMLElement) ||
        event.target.isContentEditable ||
        event.target.closest("input:not([type=radio], [type=checkbox]), textarea, select")
      )
        return;
      event.preventDefault();
      if (folded) setOpen?.(true);
      else input.current?.focus();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [folded, setOpen]);

  const searchLabel = T("Search settings", "設定を検索");
  return (
    <nav className="sidebar settings-nav" aria-label={T("Settings", "設定")}>
      {desktop ? (
        <SidebarBrand folded={desktop.folded} />
      ) : (
        <Link to="/" className="nav-item settings-back">
          <Icon icon={arrow} width={20} />
          {T("Back to recordings", "録音一覧に戻る")}
        </Link>
      )}
      {folded ? (
        <button
          type="button"
          className="nav-item settings-search-toggle"
          aria-label={searchLabel}
          title={searchLabel}
          aria-keyshortcuts="/"
          aria-haspopup="dialog"
          aria-expanded={desktop.open}
          onClick={() => desktop.setOpen(true)}
        >
          <Icon icon={search} width={20} />
        </button>
      ) : (
        <div className="settings-search">
          <Icon icon={search} width={18} />
          <input
            ref={input}
            type="search"
            aria-label={searchLabel}
            placeholder={searchLabel}
            aria-keyshortcuts={desktop ? "/" : undefined}
            value={query}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value);
              links.current?.scrollTo({ top: 0 });
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape" && query) {
                e.preventDefault();
                e.stopPropagation();
                setQuery("");
              }
              if (e.key === "Enter" && filter) {
                e.preventDefault();
                links.current?.querySelector<HTMLElement>(".nav-item")?.click();
              }
            }}
          />
          {query ? (
            <button
              type="button"
              aria-label={T("Clear search", "検索をクリア")}
              onClick={() => {
                setQuery("");
                input.current?.focus();
              }}
            >
              <Icon icon={clear} width={18} />
            </button>
          ) : (
            desktop && <kbd aria-hidden="true">/</kbd>
          )}
        </div>
      )}
      <div className="nav-scroll" ref={links}>
        <div className="settings-links">
          {visible.map(({ title, pages }) => (
            <div key={title} role="group" aria-label={title}>
              <p>{title}</p>
              {pages.map((p) =>
                p.body || folded ? (
                  <Link
                    key={p.id}
                    to={`/settings${p.id && "/" + p.id}`}
                    className="nav-item"
                    title={folded ? p.name : undefined}
                    onClick={() => setQuery("")}
                    aria-current={p.id === page ? "page" : undefined}
                  >
                    <Icon icon={p.icon} width={20} />
                    <span>{p.name}</span>
                    {p.why && <Icon icon={lock} width={12} />}
                  </Link>
                ) : (
                  <details key={p.id} className="restricted-link">
                    <summary className="nav-item" title={p.why}>
                      <Icon icon={p.icon} width={20} />
                      <span>{p.name}</span>
                      <Icon icon={lock} width={15} />
                    </summary>
                    <small>{p.why}</small>
                  </details>
                ),
              )}
            </div>
          ))}
          {matches(integrations) ? (
            <Link
              to="/integrations"
              className="nav-item settings-integrations"
              title={folded ? integrations : undefined}
            >
              <Icon icon={apps} width={20} />
              <span>{integrations}</span>
              {!folded && <Icon icon={open} width={16} />}
            </Link>
          ) : (
            !visible.length && (
              <p role="status" className="nothing-found">
                {T("No matching settings", "該当する設定はありません")}
              </p>
            )
          )}
        </div>
      </div>
      {desktop && <FoldButton folded={desktop.folded} onFold={desktop.onFold} />}
    </nav>
  );
}

export function SettingsFrame({ groups, page }: FrameProps) {
  const sidebar = useSidebar();
  const { wide, folded, open: drawer, setOpen: setDrawer } = sidebar;
  const group = groups.find((g) => g.pages.some((p) => p.id === page));
  const current = group?.pages.find((p) => p.id === page);
  const Body = current?.body;
  const title = current?.name ?? T("Settings", "設定");
  const main = useRef<HTMLElement>(null);
  const previous = useRef(page);
  useEffect(() => {
    document.title = title + " · OpenMimi";
  }, [title]);
  useLayoutEffect(() => {
    const el = main.current!;
    el.scrollTop = 0;
    if (previous.current !== page) el.querySelector("h1")?.focus({ preventScroll: true });
    previous.current = page;
    const motion = gsap.matchMedia();
    motion.add("(prefers-reduced-motion: no-preference)", () => {
      const items = el.querySelectorAll(".settings-content > h1, .settings-identity, .appearance");
      gsap.from(items, {
        opacity: 0.68,
        y: 5,
        stagger: 0.04,
        duration: 0.24,
        ease: "power2.out",
        clearProps: "opacity,transform",
      });
    });
    return () => motion.revert();
  }, [page]);
  return (
    <div className={folded ? "settings folded" : "settings"}>
      {wide && <SettingsNavigation groups={groups} page={page} desktop={sidebar} />}
      {drawer && (
        <NavigationDrawer close={() => setDrawer(false)}>
          <SettingsNavigation groups={groups} page={page} focusSearch={wide} />
        </NavigationDrawer>
      )}
      <header>
        {wide ? (
          <Link
            className="settings-home"
            to="/"
            aria-label={T("Back to recordings", "録音一覧に戻る")}
            title={T("Back to recordings", "録音一覧に戻る")}
          >
            <Icon icon={arrow} width={21} />
          </Link>
        ) : (
          <IconButton
            className="hamburger"
            aria-expanded={drawer}
            aria-haspopup="dialog"
            icon="menu"
            size={21}
            label={T("Menu", "メニュー")}
            onClick={() => setDrawer(true)}
          />
        )}
        <div className="settings-context">
          {T("Settings", "設定")}
          {group && (
            <>
              <Icon icon={chevron} width={15} />
              <span>{group.title}</span>
            </>
          )}
        </div>
        <AccountBar />
      </header>
      <MicrophoneSetup />
      <main ref={main}>
        <div className="settings-content" data-page={page}>
          <h1 tabIndex={-1}>{title}</h1>
          {Body ? (
            <Body key={page} />
          ) : (
            <Empty
              art="gear"
              title={
                page === "ai"
                  ? T("AI settings are restricted", "AI 設定を開けません")
                  : current?.why
                    ? T("This setting is unavailable", "この設定は使用できません")
                    : T("Page not found", "ページが見つかりません")
              }
              action={
                <Link className="button" to="/settings">
                  {T("Open Settings", "設定を開く")}
                </Link>
              }
            >
              {current?.why}
            </Empty>
          )}
        </div>
      </main>
    </div>
  );
}
