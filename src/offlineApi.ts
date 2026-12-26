import { invoke } from "@tauri-apps/api/core";
import type { PreparedMedia } from "./plugins/client";

export type OfflineStatus = "queued" | "downloading" | "ready" | "failed" | "cancelled" | "interrupted";

export interface OfflineJob {
  key: string;
  pluginId: string;
  pluginName: string;
  mediaId: string;
  playlistId?: string | null;
  episodeId: string;
  episodeLabel: string;
  episodeIndex: number;
  title: string;
  status: OfflineStatus;
  completed: number;
  total: number;
  bytes: number;
  error?: string | null;
  format: string;
  createdAt: number;
}

export interface OfflineState {
  items: OfflineJob[];
  used: number;
  limit: number;
}

export interface QueueOfflineRequest {
  pluginId: string;
  pluginName: string;
  mediaId: string;
  playlistId?: string;
  title: string;
  episodes: { id: string; label: string; index: number }[];
  serverId?: string;
  streamIndex?: number;
  resolverId?: string;
  resolverHost?: string;
  resolverStreamIndex?: number;
  resolverServers?: Record<string, string>;
}

export interface OfflinePlayPayload {
  job: OfflineJob;
  siblings: OfflineJob[];
  media: PreparedMedia;
}

export const offlineApi = {
  queue: (request: QueueOfflineRequest) => invoke<number>("offline_queue", { request }),
  retry: (key: string) => invoke<void>("offline_retry", { key }),
  list: () => invoke<OfflineState>("offline_list"),
  cancel: (key: string) => invoke<void>("offline_cancel", { key }),
  remove: (key: string) => invoke<void>("offline_remove", { key }),
  openFolder: (key?: string) => invoke<void>("offline_open_folder", { key: key ?? null }),
  play: (key: string) => invoke<OfflinePlayPayload>("offline_play", { key }),
};
