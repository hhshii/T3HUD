import { h, render } from "preact";
import { EcgIcon } from "./EcgIcon.tsx";

const general = "/settings/general";
const hash = "t3hud";
const section = `[data-settings-section="${general}"]`;
const target = `${general}#${hash}`;
export const tabs = [
  "preferences",
  "usage",
  "activity",
  "sessions",
  "devices",
  "documents",
] as const;
export type ToolTab = (typeof tabs)[number];
export function toolTab(anchor: string) {
  if (anchor === hash) return "preferences";
  return tabs.find((tab) => anchor === `${hash}-${tab}`);
}
const navSelector = 'nav[data-workspace-area="settings-nav"]';
const searchSelector = `${navSelector} input[role="combobox"]`;

type Router = {
  state: { location: { pathname: string; hash: string } };
  navigate(options: {
    to: string;
    params?: { environmentId: string; threadId: string };
    search?: Record<string, string>;
    hash?: string;
    replace?: boolean;
    hashScrollIntoView?: boolean;
  }): Promise<void>;
  subscribe(event: "onResolved", fn: () => void): () => void;
};

export function router() {
  return (window as Window & { __TSR_ROUTER__?: Router }).__TSR_ROUTER__;
}

let targetThread: string | null = null;
export function openSettings(tab: ToolTab = "preferences", threadId: string | null = null) {
  targetThread = threadId;
  const anchor = tab === "preferences" ? hash : `${hash}-${tab}`;
  const app = router();
  if (app?.navigate) {
    const replace = app.state.location.pathname.startsWith("/settings/");
    void app.navigate({ to: general, hash: anchor, replace, hashScrollIntoView: false });
  } else if (location.hash.startsWith("#/") || location.protocol === "file:") {
    location.hash = `${general}#${anchor}`;
  } else {
    history.pushState(null, "", `${general}#${anchor}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }
}

export function openUsage(event: MouseEvent) {
  const app = router();
  if (!app?.navigate || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  void app.navigate({ to: "/usage" });
}

export function installSettingsNavigation(
  show: (root: HTMLElement, tab: ToolTab, threadId: string | null) => void,
  hide: (root: HTMLElement) => void,
  signal: AbortSignal,
) {
  const page = document.createElement("div");
  page.className =
    "t3p-settings-page topbar-scroll-fade scrollbar-gutter-both flex-1 overflow-y-auto";
  page.setAttribute("aria-label", "T3HUD");
  page.setAttribute("role", "region");
  const crumb = document.createElement("li");
  crumb.className = "t3p-crumb truncate font-medium text-foreground";
  crumb.setAttribute("aria-current", "page");
  crumb.textContent = "T3HUD";
  let item: HTMLElement | undefined;
  let button: HTMLButtonElement | undefined;
  let previous: HTMLElement | null = null;
  let unsubscribe: (() => void) | undefined;
  let frame = 0;
  let activeTab: ToolTab | undefined;

  function addItem(template: HTMLButtonElement) {
    const row = template.closest("li");
    if (!row) return;
    item?.remove();
    item = row.cloneNode(false) as HTMLElement;
    item.removeAttribute("id");
    button = template.cloneNode(false) as HTMLButtonElement;
    button.removeAttribute("id");
    button.type = "button";
    button.dataset.settingsSection = target;
    button.title = "T3HUD";
    button.setAttribute("aria-label", "T3HUD");
    const label = document.createElement("span");
    label.className = template.querySelector("span")?.className ?? "truncate";
    label.textContent = "T3HUD";
    render(h(EcgIcon, { size: 16, state: "idle" }), button);
    button.append(label);
    button.onclick = () => openSettings();
    item.append(button);
    row.parentElement?.append(item);
  }

  // T3 swaps the entire section list for search results while the query is nonempty.
  const result = document.createElement("button");
  result.type = "button";
  result.textContent = "T3HUD";
  result.className = "t3p-search-result text-left text-sm rounded-md px-2 h-8 cursor-pointer";
  result.onclick = () => {
    const input = document.querySelector<HTMLInputElement>(searchSelector);
    const clear = input?.parentElement?.parentElement?.querySelector<HTMLButtonElement>(
      ":scope > button[aria-label]",
    );
    clear?.click();
    openSettings();
  };
  function syncSearch(nav: Element | null) {
    const input = nav?.querySelector<HTMLInputElement>('input[role="combobox"]');
    const query = input?.value.trim().toLowerCase() ?? "";
    const empty = nav?.querySelector('p[role="status"]');
    if (empty && query.length >= 2 && "t3hud".includes(query)) {
      if (result.previousElementSibling !== empty) empty.after(result);
    } else result.remove();
  }
  document.addEventListener(
    "input",
    (e) => {
      if (e.target instanceof Element && e.target.matches(searchSelector)) schedule();
    },
    { signal },
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Enter" || e.isComposing || !result.isConnected) return;
      if (e.target instanceof Element && e.target.matches(searchSelector)) {
        e.preventDefault();
        e.stopPropagation();
        result.click();
      }
    },
    { signal, capture: true },
  );

  function close() {
    activeTab = undefined;
    if (page.parentElement) {
      hide(page);
      page.parentElement.removeAttribute("data-t3p-open");
      page.remove();
    }
    crumb.remove();
    if (previous) {
      if (
        previous.isConnected &&
        !previous.closest("nav")?.querySelector('[aria-current="page"]')
      ) {
        previous.dataset.active = "true";
        previous.setAttribute("aria-current", "page");
      }
      previous = null;
    }
  }

  function sync() {
    frame = 0;
    const app = router();
    if (!unsubscribe && app?.subscribe) unsubscribe = app.subscribe("onResolved", schedule);
    const nav =
      document.querySelector(navSelector) ??
      document.querySelector(section)?.closest("nav") ??
      null;
    const template = nav?.querySelector<HTMLButtonElement>(section);
    if (template && !item?.isConnected) addItem(template);
    if (!template && !item?.isConnected) item = button = undefined;
    syncSearch(nav);
    const content = nav?.nextElementSibling;
    const header = content?.querySelector(":scope > header");
    const loc = app?.state.location;
    const [path, anchor] = location.hash.startsWith("#/")
      ? location.hash.slice(1).split("#")
      : [location.pathname, location.hash.slice(1)];
    const tab = (loc?.pathname ?? path) === general ? toolTab(loc?.hash ?? anchor) : undefined;
    const active = !!(tab && header && content?.isConnected);
    if (button) {
      button.dataset.active = String(active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    if (!active || !content || !header || !tab) {
      close();
      return;
    }
    if (template?.getAttribute("aria-current") === "page") {
      previous = template;
      template.removeAttribute("aria-current");
      template.dataset.active = "false";
    }
    const trail = header.querySelector("nav ol");
    if (trail && crumb.parentElement !== trail) trail.append(crumb);
    if (page.parentElement !== content || tab !== activeTab) {
      activeTab = tab;
      page.parentElement?.removeAttribute("data-t3p-open");
      content.setAttribute("data-t3p-open", "");
      if (page.parentElement !== content) content.append(page);
      page.scrollTop = 0;
      show(page, tab, targetThread);
      targetThread = null;
      button?.scrollIntoView({ block: "nearest" });
    }
  }
  function schedule() {
    frame ||= requestAnimationFrame(sync);
  }
  const observer = new MutationObserver((records) => {
    if ((item && !item.isConnected) || (page.parentElement && !page.isConnected)) return schedule();
    if (item) return;
    const path =
      router()?.state.location.pathname ??
      (location.hash.startsWith("#/") ? location.hash.slice(1) : location.pathname);
    if (!path.startsWith("/settings")) return;
    for (const { target, addedNodes } of records) {
      if (target instanceof Element && target.closest(navSelector)) return schedule();
      for (const node of addedNodes) {
        if (node instanceof Element && (node.matches(navSelector) || node.querySelector(section)))
          return schedule();
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  window.addEventListener("hashchange", schedule, { signal });
  window.addEventListener("popstate", schedule, { signal });
  signal.addEventListener("abort", () => {
    unsubscribe?.();
    observer.disconnect();
    cancelAnimationFrame(frame);
    item?.remove();
    result.remove();
    close();
  });
  sync();
}
