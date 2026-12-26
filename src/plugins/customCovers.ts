import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

const LS_KEY = "hpp.customCovers.v1";
const MAX_DIMENSION = 720;

let cache: Record<string, string> = {};
let initialized = false;
const listeners = new Set<() => void>();

export const customCoverKey = (pluginId: string, mediaId: string) => `${pluginId}::${mediaId}`;

function notify() {
  for (const fn of listeners) fn();
}

function readLocalFallback(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function writeLocalFallback(next: Record<string, string>) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors in browser fallback mode; Tauri backend handles primary storage.
  }
}

function ensureLoaded() {
  if (initialized) return;
  initialized = true;
  cache = readLocalFallback();
  void invoke<Record<string, string>>("custom_covers_list")
    .then(remote => {
      if (remote && typeof remote === "object") {
        cache = { ...cache, ...remote };
        notify();
      }
    })
    .catch(() => {
      // Running outside Tauri (e.g. unit/Playwright test harness): localStorage fallback already loaded.
    });
}

export function useCustomCover(pluginId?: string, mediaId?: string): string | undefined {
  const key = pluginId && mediaId ? customCoverKey(pluginId, mediaId) : "";
  const [url, setUrl] = useState<string | undefined>(() => {
    ensureLoaded();
    return key ? cache[key] : undefined;
  });
  useEffect(() => {
    ensureLoaded();
    const sync = () => setUrl(key ? cache[key] : undefined);
    sync();
    listeners.add(sync);
    return () => { listeners.delete(sync); };
  }, [key]);
  return url;
}

const isUnsupportedCommand = (err: unknown) => {
  const msg = typeof err === "string" ? err : err instanceof Error ? err.message : "";
  return !("__TAURI_INTERNALS__" in window) || msg.includes("Unexpected command");
};

export async function saveCustomCover(pluginId: string, mediaId: string, dataUrl: string): Promise<void> {
  ensureLoaded();
  const key = customCoverKey(pluginId, mediaId);
  try {
    await invoke<void>("custom_cover_set", { key, dataUrl });
  } catch (err) {
    if (!isUnsupportedCommand(err)) {
      throw new Error(typeof err === "string" ? err : err instanceof Error ? err.message : "保存自定义封面失败");
    }
    writeLocalFallback({ ...cache, [key]: dataUrl });
  }
  cache = { ...cache, [key]: dataUrl };
  notify();
}

export async function removeCustomCover(pluginId: string, mediaId: string): Promise<void> {
  ensureLoaded();
  const key = customCoverKey(pluginId, mediaId);
  try {
    await invoke<void>("custom_cover_remove", { key });
  } catch (err) {
    if (!isUnsupportedCommand(err)) {
      throw new Error(typeof err === "string" ? err : err instanceof Error ? err.message : "移除自定义封面失败");
    }
  }
  const next = { ...cache };
  delete next[key];
  cache = next;
  writeLocalFallback(next);
  notify();
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("读取图片文件失败"));
    reader.onload = () => resolve(String(reader.result || ""));
    reader.readAsDataURL(file);
  });
}

export async function encodeCoverFile(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("请选择图片文件（JPG / PNG / WebP / GIF）");
  }
  const rawUrl = await readFileAsDataUrl(file);
  if (typeof document === "undefined") return rawUrl;
  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error("无法解析该图片文件"));
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) { resolve(rawUrl); return; }
        const scale = Math.min(1, MAX_DIMENSION / Math.max(w, h));
        const tw = Math.max(1, Math.round(w * scale));
        const th = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement("canvas");
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext("2d");
        if (!ctx) { resolve(rawUrl); return; }
        ctx.drawImage(img, 0, 0, tw, th);
        const encoded = canvas.toDataURL("image/jpeg", 0.88);
        resolve(encoded.startsWith("data:image/") ? encoded : rawUrl);
      } catch {
        resolve(rawUrl);
      }
    };
    img.src = rawUrl;
  });
}

export function pickCustomCoverFile(): Promise<File | null> {
  return new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/jpeg,image/png,image/webp,image/gif,image/*";
    input.hidden = true;
    document.body.append(input);
    let settled = false;
    const finish = (file: File | null) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("focus", onFocus);
      input.remove();
      resolve(file);
    };
    const onFocus = () => {
      window.setTimeout(() => finish(input.files?.[0] || null), 1000);
    };
    input.addEventListener("change", () => finish(input.files?.[0] || null), { once: true });
    input.addEventListener("cancel", () => finish(null), { once: true });
    // WebKit can restore focus before a large photo has finished transferring.
    if (!("oncancel" in input)) window.addEventListener("focus", onFocus, { once: true });
    input.click();
  });
}

export async function pickAndUploadCustomCover(pluginId: string, mediaId: string): Promise<boolean> {
  const file = await pickCustomCoverFile();
  if (!file) return false;
  const dataUrl = await encodeCoverFile(file);
  await saveCustomCover(pluginId, mediaId, dataUrl);
  return true;
}
