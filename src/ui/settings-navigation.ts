import { h, render } from "preact";

const general = "/settings/general";
const hash = "t3hud";
const section = `[data-settings-section="${general}"]`;
const target = `${general}#${hash}`;
const navSelector = 'nav[data-workspace-area="settings-nav"]';
const searchSelector = `${navSelector} input[role="combobox"]`;

type Router = {
  state: { location: { pathname: string; hash: string } };
  navigate(options: {
    to: string;
    hash?: string;
    replace?: boolean;
    hashScrollIntoView?: boolean;
  }): Promise<void>;
  subscribe(event: "onResolved", fn: () => void): () => void;
};

export function router() {
  return (window as Window & { __TSR_ROUTER__?: Router }).__TSR_ROUTER__;
}

export function openSettings(pane?: "tokens") {
  const anchor = pane ? hash + "-" + pane : hash;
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

export function installSettingsNavigation(
  show: (root: HTMLElement, tokens: boolean, search?: string) => void,
  hide: (root: HTMLElement) => void,
  signal: AbortSignal,
  findSetting: (query: string) => string | null,
) {
  const page = document.createElement("div");
  page.className = "t3p-settings-page flex-1";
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
  // T3 expands search over the whole pane on narrow windows. Moving focus
  // to the chosen section lets T3 dismiss it through its usual blur handler.
  function focusPane() {
    if (!signal.aborted && page.isConnected && window.matchMedia("(width < 48rem)").matches) {
      page.querySelector<HTMLElement>(".t3p-settings-scroll")?.focus({ preventScroll: true });
    }
  }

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
    render(
      h(
        "svg",
        {
          width: 16,
          height: 16,
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": 1.7,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          "aria-hidden": true,
        },
        h("path", {
          d: "M5 3h14v8a3 3 0 0 1-3 3h-2v5a2 2 0 1 1-4 0v-5H8a3 3 0 0 1-3-3zM5 9h14M9 3v3M15 3v2",
        }),
      ),
      button,
    );
    button.append(label);
    button.onclick = () => {
      if (page.isConnected) show(page, false);
      openSettings();
      if (page.isConnected) requestAnimationFrame(focusPane);
    };
    item.append(button);
    row.parentElement?.append(item);
  }

  // T3 swaps the entire section list for search results while the query is nonempty.
  const result = document.createElement("button");
  result.type = "button";
  result.className = "t3p-search-result";
  let pendingQuery: string | undefined;
  result.onclick = () => {
    const input = document.querySelector<HTMLInputElement>(searchSelector);
    const query = input?.value.trim() ?? "";
    pendingQuery = "t3hud".includes(query.toLowerCase()) ? "" : query;
    const clear = input?.parentElement?.parentElement?.querySelector<HTMLButtonElement>(
      ":scope > button[aria-label]",
    );
    clear?.click();
    openSettings();
    schedule();
  };
  function syncSearch(nav: Element | null) {
    const input = nav?.querySelector<HTMLInputElement>('input[role="combobox"]');
    const query = input?.value.trim() ?? "";
    const empty = nav?.querySelector('p[role="status"]');
    const anchor = empty ?? nav?.querySelector('[role="listbox"]');
    const title =
      query.length < 2
        ? null
        : "t3hud".includes(query.toLowerCase())
          ? "T3HUD"
          : findSetting(query);
    if (!anchor || !title) return result.remove();
    const label = title === "T3HUD" ? title : "T3HUD · " + title;
    if (result.textContent !== label) result.textContent = label;
    // Keep T3's own result order and keyboard selection intact.
    if (empty) {
      if (result.previousElementSibling !== anchor) anchor.after(result);
    } else if (result.nextElementSibling !== anchor) anchor.before(result);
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
      if (
        e.key !== "Enter" ||
        e.isComposing ||
        !result.isConnected ||
        !result.previousElementSibling?.matches('p[role="status"]')
      )
        return;
      if (e.target instanceof Element && e.target.matches(searchSelector)) {
        e.preventDefault();
        e.stopPropagation();
        result.click();
      }
    },
    { signal, capture: true },
  );

  function close() {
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

  let watching: "portals" | "settings" | "none" = "none";

  function isOnSettingsRoute() {
    const path =
      router()?.state.location.pathname ??
      (location.hash.startsWith("#/") ? location.hash.slice(1) : location.pathname);
    return path.startsWith("/settings") || !!document.querySelector(navSelector);
  }

  function syncObserverState() {
    // T3 can publish its router after DOMContentLoaded. Watch only top-level
    // portals until we can subscribe, including a keyboard-opened first dialog.
    const onSettings = isOnSettingsRoute() || item?.isConnected || page.parentElement;
    const next = onSettings ? "settings" : unsubscribe ? "none" : "portals";
    if (watching === next) return;
    observer.disconnect();
    watching = next;
    if (watching !== "none") {
      observer.observe(document.body, { childList: true, subtree: watching === "settings" });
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
    const selected = loc?.hash ?? anchor ?? "";
    const ours =
      (loc?.pathname ?? path) === general && (selected === hash || selected.startsWith(hash + "-"));
    const active = !!(ours && header && content?.isConnected);
    if (button) {
      button.dataset.active = String(active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    if (!active || !content || !header) {
      close();
      syncObserverState();
      return;
    }
    if (template?.getAttribute("aria-current") === "page") {
      previous = template;
      template.removeAttribute("aria-current");
      template.dataset.active = "false";
    }
    const trail = header.querySelector("nav ol");
    if (trail && crumb.parentElement !== trail) trail.append(crumb);
    const opening = page.parentElement !== content;
    if (opening) {
      page.parentElement?.removeAttribute("data-t3p-open");
      content.setAttribute("data-t3p-open", "");
      content.append(page);
      page.scrollTop = 0;
      button?.scrollIntoView({ block: "nearest" });
    }
    if (opening || pendingQuery !== undefined) {
      show(page, selected === hash + "-tokens", pendingQuery);
      if (pendingQuery === undefined) focusPane();
      pendingQuery = undefined;
    }
    syncObserverState();
  }
  function schedule() {
    frame ||= requestAnimationFrame(sync);
  }
  const observer = new MutationObserver((records) => {
    if (watching === "portals") return schedule();
    if ((item && !item.isConnected) || (page.parentElement && !page.isConnected)) return schedule();
    if (item) return;
    if (!isOnSettingsRoute()) {
      syncObserverState();
      return;
    }
    for (let i = 0; i < records.length; i++) {
      const { target, addedNodes } = records[i];
      if (target instanceof Element && target.closest(navSelector)) return schedule();
      for (let j = 0; j < addedNodes.length; j++) {
        const node = addedNodes[j];
        if (node instanceof Element && (node.matches(navSelector) || node.querySelector(section)))
          return schedule();
      }
    }
  });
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
  return (label: string) => {
    const title = label ? "T3HUD · " + label : "T3HUD";
    if (crumb.textContent !== title) crumb.textContent = title;
  };
}
