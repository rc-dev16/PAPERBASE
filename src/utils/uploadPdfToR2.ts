/**
 * Direct Browser-to-Cloudflare R2 Upload & Download via Presigned URLs.
 * Zero PDF bytes pass through the InterServer VPS.
 */

import type { ApiClient } from "@/lib/apiClient";

interface PresignUploadResponse {
  alreadyExists: boolean;
  uploadUrl?: string;
  storageUrl: string;
}

interface ConfirmUploadResponse {
  success: boolean;
  storageUrl: string;
  size: number;
}

interface PresignDownloadResponse {
  downloadUrl: string;
}

/**
 * Upload a PDF directly to Cloudflare R2 (skipping if SHA-256 hash already exists).
 */
export async function uploadPdfToR2(
  file: File,
  fileHash: string,
  apiClient?: ApiClient | null
): Promise<string | null> {
  if (!apiClient) return null;

  const presign = await apiClient.request<PresignUploadResponse>(
    "/api/files/presign-upload",
    {
      method: "POST",
      body: JSON.stringify({
        fileHash,
        fileType: file.type || "application/pdf",
        size: file.size,
      }),
    }
  );

  if (presign.alreadyExists) {
    return presign.storageUrl;
  }

  if (!presign.uploadUrl) {
    throw new Error("Missing presigned upload URL from server");
  }

  const putResponse = await fetch(presign.uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": "application/pdf",
    },
    body: file,
  });

  if (!putResponse.ok) {
    throw new Error(`Direct R2 upload failed with HTTP ${putResponse.status}`);
  }

  const confirmed = await apiClient.request<ConfirmUploadResponse>(
    "/api/files/confirm",
    {
      method: "POST",
      body: JSON.stringify({ fileHash }),
    }
  );

  return confirmed.storageUrl;
}

/**
 * Download a PDF directly from Cloudflare R2 using a short-lived signed URL.
 */
export async function downloadPdfFromR2(
  fileHash: string,
  fileName: string,
  apiClient?: ApiClient | null
): Promise<File | null> {
  if (!apiClient || !fileHash) return null;

  const { downloadUrl } = await apiClient.request<PresignDownloadResponse>(
    `/api/files/${encodeURIComponent(fileHash)}/presign-download`,
    { method: "GET" }
  );

  if (!downloadUrl) return null;

  const response = await fetch(downloadUrl);
  if (!response.ok) {
    throw new Error(`Direct R2 download failed with HTTP ${response.status}`);
  }

  const blob = await response.blob();
  return new File([blob], fileName, {
    type: blob.type || "application/pdf",
  });
}
