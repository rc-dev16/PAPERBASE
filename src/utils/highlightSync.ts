/**
 * Highlight Sync to Express + PostgreSQL Backend
 */

import type { ApiClient } from "@/lib/apiClient";
import type { Highlight } from "@/types/highlight";

interface BackendHighlight {
  id: string;
  document_id: string;
  file_hash: string;
  page_number: number;
  text: string;
  rects: {
    x: number;
    y: number;
    width?: number;
    height?: number;
  }[];
  color: string | null;
  created_at?: string;
}

function toBackendHighlight(
  highlight: Highlight,
  fileHash: string
): BackendHighlight | null {
  if (!highlight.id || !highlight.pdfId || !fileHash || !highlight.text) {
    return null;
  }

  const rects = [
    {
      x: highlight.position.x,
      y: highlight.position.y,
      width: highlight.position.width || 0,
      height: highlight.position.height || 0,
    },
  ];

  return {
    id: highlight.id,
    document_id: highlight.pdfId,
    file_hash: fileHash,
    page_number: highlight.pageNumber || highlight.page || 0,
    text: highlight.text,
    rects,
    color: highlight.color || null,
    created_at: highlight.createdAt || undefined,
  };
}

export async function syncHighlightToBackend(
  highlight: Highlight,
  fileHash: string,
  apiClient?: ApiClient | null
): Promise<boolean> {
  try {
    if (!apiClient) return false;
    const backendHighlight = toBackendHighlight(highlight, fileHash);
    if (!backendHighlight) return false;

    await apiClient.request("/api/highlights", {
      method: "PUT",
      body: JSON.stringify({ highlight: backendHighlight }),
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncHighlightsToBackend(
  highlights: Highlight[],
  fileHash: string,
  apiClient?: ApiClient | null
): Promise<number> {
  try {
    if (!apiClient) return 0;
    const backendHighlights = highlights
      .map((h) => toBackendHighlight(h, fileHash))
      .filter((h): h is BackendHighlight => h !== null);

    if (backendHighlights.length === 0) return 0;

    const data = await apiClient.request<{ count?: number }>("/api/highlights", {
      method: "PUT",
      body: JSON.stringify({ highlights: backendHighlights }),
    });
    return data.count ?? backendHighlights.length;
  } catch {
    return 0;
  }
}

export async function deleteHighlightFromBackend(
  highlightId: string,
  apiClient?: ApiClient | null
): Promise<boolean> {
  try {
    if (!apiClient || !highlightId) return false;
    await apiClient.request(`/api/highlights/${encodeURIComponent(highlightId)}`, {
      method: "DELETE",
    });
    return true;
  } catch {
    return false;
  }
}

export async function loadHighlightsFromBackend(
  documentId: string,
  apiClient?: ApiClient | null
): Promise<Highlight[]> {
  try {
    if (!apiClient || !documentId) return [];

    const data = await apiClient.request<{ highlights?: BackendHighlight[] }>(
      `/api/highlights/document/${encodeURIComponent(documentId)}`,
      { method: "GET" }
    );

    if (!data?.highlights) return [];

    return data.highlights.map((row) => {
      const rect = row.rects?.[0] || { x: 0, y: 0, width: 0, height: 0 };
      return {
        id: row.id,
        userId: "",
        projectId: "",
        pdfId: row.document_id,
        pageNumber: row.page_number,
        text: row.text,
        position: {
          x: rect.x || 0,
          y: rect.y || 0,
          width: rect.width || 0,
          height: rect.height || 0,
        },
        color: (row.color as Highlight["color"]) || "yellow",
        createdAt: row.created_at || new Date().toISOString(),
      };
    });
  } catch {
    return [];
  }
}
