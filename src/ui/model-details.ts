import { loadNativeModules, parseThreadKey } from "../core/native-modules.ts";
import { isPlainObject, type PlainObject } from "../core/rpc.ts";
import { conversationScope, scopedThreadKey } from "./thread-appearance.ts";
import type { Translate } from "./settings-model.ts";

function choices(descriptor?: PlainObject) {
  return Array.isArray(descriptor?.options) ? descriptor.options.filter(isPlainObject) : [];
}

export function modelFeatures(model: PlainObject) {
  const raw = isPlainObject(model.capabilities) && model.capabilities.optionDescriptors;
  const descriptors = Array.isArray(raw) ? raw.filter(isPlainObject) : [];
  const effort = descriptors.find((d) => d.id === "reasoningEffort" || d.id === "effort");
  const context = descriptors.find((d) => d.id === "contextWindow");
  const tier = descriptors.find((d) => d.id === "serviceTier");
  return {
    levels: choices(effort).length,
    windows: choices(context)
      .map((o) => o.label)
      .filter((label) => typeof label === "string")
      .join(" / "),
    fast:
      descriptors.some((d) => d.id === "fastMode") ||
      choices(tier).some((o) => o.id === "priority" || o.id === "fast" || o.id === "ultrafast"),
  };
}

// A provider and a name must identify one catalog entry in this environment.
// Duplicate display names and custom aliases are common in routing groups.
export function indexModels(snapshot: unknown, environment?: string) {
  const index = new Map<string, PlainObject | null>();
  if (!(snapshot instanceof Map)) return index;
  const providers = environment
    ? snapshot.get(environment)
    : snapshot.size === 1
      ? snapshot.values().next().value
      : undefined;
  if (!Array.isArray(providers)) return index;
  for (const provider of providers) {
    if (
      !isPlainObject(provider) ||
      typeof provider.displayName !== "string" ||
      !Array.isArray(provider.models) ||
      provider.enabled === false
    )
      continue;
    for (const model of provider.models) {
      if (!isPlainObject(model) || typeof model.name !== "string" || typeof model.slug !== "string")
        continue;
      const key = JSON.stringify([provider.displayName, model.name]);
      index.set(key, index.has(key) ? null : model);
    }
  }
  return index;
}

export function mountModelDetails(
  trigger: HTMLButtonElement,
  field: HTMLElement,
  t: Translate,
  signal: AbortSignal,
) {
  let index: ReturnType<typeof indexModels> | undefined;
  const bar = document.createElement("div");
  bar.dataset.t3pMount = "model-details";
  const id = document.createElement("span");
  const features = document.createElement("span");
  bar.append(id, features);
  function update() {
    if (!index) return;
    const option =
      field.querySelector('[role="option"][data-highlighted]') ??
      field.querySelector('[role="option"][aria-selected="true"]');
    const provider = option?.querySelector(
      '[data-slot="combobox-item-content"] div > span.sr-only',
    );
    const name = provider?.parentElement?.firstChild;
    const display = provider?.textContent?.replace(/^,\s*/, "");
    const model =
      name?.nodeType === Node.TEXT_NODE && display
        ? index.get(JSON.stringify([display, name.textContent]))
        : undefined;
    if (!model) {
      bar.hidden = true;
      return;
    }
    const { levels, windows, fast } = modelFeatures(model);
    const labels = [
      levels > 1 ? t("effortLevels", { count: levels }) : "",
      windows ? t("sessionContext") + " " + windows : "",
      fast ? t("fastMode") : "",
    ].filter(Boolean);
    const slug = String(model.slug);
    const summary = labels.join(" · ");
    if (id.textContent !== slug) id.textContent = slug;
    if (features.textContent !== summary) features.textContent = summary;
    bar.title = [slug, ...labels].join(" · ");
    bar.hidden = false;
    if (!bar.isConnected) field.append(bar);
  }
  void loadNativeModules()
    .then(({ registry, providers }) => {
      if (signal.aborted || !providers?.providersByEnvironmentAtom) return;
      const key = scopedThreadKey(conversationScope(trigger));
      const environment = key ? parseThreadKey(key)?.environmentId : undefined;
      const atom = providers.providersByEnvironmentAtom;
      const refresh = () => {
        index = indexModels(registry.get(atom), environment);
        update();
      };
      const stop = registry.subscribe(atom, refresh);
      signal.addEventListener(
        "abort",
        () => {
          stop();
          bar.remove();
        },
        { once: true },
      );
      refresh();
    })
    .catch(() => {
      // Older frontends may not export a provider catalog.
    });
  return update;
}
