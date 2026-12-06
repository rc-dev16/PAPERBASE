/**
 * Storage Usage Helpers (Cloudflare R2 + Local Validation)
 *
 * Enforces 50 MB per-PDF limit and tracks R2 usage against the 9.5 GB free-tier buffer.
 */

import type { ApiClient } from "@/lib/apiClient";

export const MAX_STORAGE_BYTES = Math.floor(9.5 * 1024 * 1024 * 1024); // 9.5 GB safety cap under 10 GB R2 free tier
export const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB per PDF

interface UsageResponse {
  usedBytes: number;
  maxBytes: number;
}

export async function getCurrentStorageUsage(
  apiClient?: ApiClient | null
): Promise<number> {
  if (!apiClient) return 0;
  const data = await apiClient.request<UsageResponse>("/api/files/usage", {
    method: "GET",
  });
  return Number(data?.usedBytes || 0);
}

export async function canUploadFile(
  file: File,
  apiClient?: ApiClient | null
): Promise<boolean> {
  if (file.size > MAX_FILE_SIZE) {
    throw new Error("File exceeds the 50 MB limit.");
  }

  if (!apiClient) return true;

  try {
    const data = await apiClient.request<UsageResponse>("/api/files/usage", {
      method: "GET",
    });
    const maxBytes = Number(data?.maxBytes || MAX_STORAGE_BYTES);
    const usedBytes = Number(data?.usedBytes || 0);
    return usedBytes + file.size <= maxBytes;
  } catch {
    return true;
  }
}

export function formatStorageSize(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}
