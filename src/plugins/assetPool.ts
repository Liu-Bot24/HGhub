import { onPluginAuthFailure, onPluginAuthSuccess, pluginCommand } from "./client";
import type { ImageRef } from "./protocol";

const pool = new Map<string, Map<string, string>>();
const inflight = new WeakMap<Map<string, string>, Map<string, Promise<void>>>();
let generation = 0;
export const assetGeneration = () => generation;
const listeners = new Set<() => void>();
let hooksInstalled = false;

function notify() {
  for (const listener of listeners) listener();
}

function ensureHooks() {
  if (hooksInstalled || typeof window === "undefined") return;
  hooksInstalled = true;
  window.addEventListener("hpp.changed", () => clearAssetPool());
  onPluginAuthSuccess(id => clearAssetPool(id));
  onPluginAuthFailure(f => clearAssetPool(f.id));
}

export function subscribeAssetPool(listener: () => void): () => void {
  ensureHooks();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function clearAssetPool(pluginId?: string) {
  if (pluginId) {
    if (!pool.delete(pluginId)) return;
  } else {
    if (!pool.size) return;
    pool.clear();
  }
  generation++;
  notify();
}

export function assetKey(asset: ImageRef): string {
  return JSON.stringify(asset);
}

export function peekAssetUrl(pluginId: string, asset: ImageRef): string | undefined {
  if (!pluginId) return undefined;
  return pool.get(pluginId)?.get(assetKey(asset));
}

/**
 * Incrementally prepares only missing assets for `pluginId` without clearing or
 * invalidating already-prepared URLs (which stay stable across pagination,
 * filtering, library saves, and view transitions).
 */
export async function ensureAssetUrls(pluginId: string, assets: ImageRef[]): Promise<void> {
  ensureHooks();
  if (!pluginId || !assets.length) return;
  let pluginMap = pool.get(pluginId);
  if (!pluginMap) {
    pluginMap = new Map();
    pool.set(pluginId, pluginMap);
  }

  const pending = inflight.get(pluginMap) ?? new Map<string, Promise<void>>();
  inflight.set(pluginMap, pending);
  const missing: { key: string; asset: ImageRef }[] = [];
  const seen = new Set<string>();
  const waitFor: Promise<void>[] = [];

  for (const asset of assets) {
    const key = assetKey(asset);
    if (pluginMap.has(key) || seen.has(key)) continue;
    seen.add(key);
    const existing = pending.get(key);
    if (existing) {
      waitFor.push(existing);
    } else {
      missing.push({ key, asset });
    }
  }

  if (!missing.length) {
    if (waitFor.length) await Promise.allSettled(waitFor);
    return;
  }

  const batches: Promise<void>[] = [];
  for (let start = 0; start < missing.length; start += 200) {
    const chunk = missing.slice(start, start + 200);
    const run = (async () => {
      try {
        const res = await pluginCommand<{ sessionId: string; urls: string[] }>("assets.prepare", {
          id: pluginId,
          assets: chunk.map(item => item.asset),
        });
        if (pool.get(pluginId) !== pluginMap) return;
        const target = pluginMap;
        let updated = false;
        chunk.forEach((item, idx) => {
          const url = res.urls[idx];
          if (url && target.get(item.key) !== url) {
            target.set(item.key, url);
            updated = true;
          }
        });
        if (updated) notify();
      } catch {
        // Leave already-prepared covers intact when a batch fails.
      } finally {
        for (const item of chunk) pending.delete(item.key);
      }
    })();
    for (const item of chunk) pending.set(item.key, run);
    batches.push(run);
  }

  await Promise.allSettled([...waitFor, ...batches]);
}
