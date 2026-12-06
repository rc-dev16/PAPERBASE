/**
 * Citation Sync to Express + PostgreSQL Backend
 * Citations are file-scoped (by file_hash) for reuse across projects.
 */

import type { ApiClient } from "@/lib/apiClient";

export type CitationFormat = "APA" | "IEEE" | "MLA" | "BibTeX";

export interface Citation {
  format: CitationFormat;
  content: string;
  source?: "ai" | "manual";
}

interface BackendCitation {
  id: string;
  file_hash: string;
  format: string;
  content: string;
  source: string;
  created_at?: string;
  updated_at?: string;
}

function generateCitationId(fileHash: string, format: CitationFormat): string {
  return `${fileHash}_${format.toLowerCase()}`;
}

function toBackendCitation(
  citation: Citation,
  fileHash: string
): BackendCitation | null {
  if (!fileHash || !citation.format || !citation.content) {
    return null;
  }

  return {
    id: generateCitationId(fileHash, citation.format),
    file_hash: fileHash,
    format: citation.format,
    content: citation.content,
    source: citation.source || "ai",
  };
}

export async function syncCitationToBackend(
  citation: Citation,
  fileHash: string,
  apiClient?: ApiClient | null
): Promise<boolean> {
  try {
    if (!apiClient) return false;
    const backendCitation = toBackendCitation(citation, fileHash);
    if (!backendCitation) return false;

    await apiClient.request("/api/citations", {
      method: "PUT",
      body: JSON.stringify({ citation: backendCitation }),
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncCitationsToBackend(
  citations: Citation[],
  fileHash: string,
  apiClient?: ApiClient | null
): Promise<number> {
  try {
    if (!apiClient) return 0;
    const backendCitations = citations
      .map((c) => toBackendCitation(c, fileHash))
      .filter((c): c is BackendCitation => c !== null);

    if (backendCitations.length === 0) return 0;

    const data = await apiClient.request<{ count?: number }>("/api/citations", {
      method: "PUT",
      body: JSON.stringify({ citations: backendCitations }),
    });
    return data.count ?? backendCitations.length;
  } catch {
    return 0;
  }
}

export async function loadCitationsFromBackend(
  fileHash: string,
  apiClient?: ApiClient | null
): Promise<Citation[]> {
  try {
    if (!apiClient || !fileHash) return [];

    const data = await apiClient.request<{ citations?: BackendCitation[] }>(
      `/api/citations/${encodeURIComponent(fileHash)}`,
      { method: "GET" }
    );

    if (!data?.citations) return [];

    return data.citations.map((row) => ({
      format: row.format as CitationFormat,
      content: row.content,
      source: (row.source as "ai" | "manual") || "ai",
    }));
  } catch {
    return [];
  }
}
