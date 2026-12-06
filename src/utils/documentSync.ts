/**
 * Document Sync to Express + PostgreSQL Backend
 *
 * Mirrors IndexedDB/localStorage documents to PostgreSQL for durability.
 * IndexedDB is the source of truth - backend stores metadata only.
 */

import type { ApiClient } from "@/lib/apiClient";

export interface FrontendDocument {
  id: string;
  projectId?: string;
  fileHash?: string;
  title: string;
  fileName: string;
  fileType?: string;
  version?: number;
  deletedAt?: string;
  trashUntil?: string;
  addedDate?: string;
  size?: number;
  storageUrl?: string;
  [key: string]: unknown;
}

interface BackendDocument {
  id: string;
  project_id: string;
  file_hash: string;
  title: string;
  file_name: string;
  file_type: string;
  version: number;
  deleted_at: string | null;
  trash_until: string | null;
  created_at?: string;
  size?: number;
  storage_url?: string | null;
}

function toBackendDocument(doc: FrontendDocument): BackendDocument | null {
  if (!doc.id || !doc.projectId || !doc.fileHash || !doc.title || !doc.fileName || !doc.fileType) {
    return null;
  }

  return {
    id: doc.id,
    project_id: doc.projectId,
    file_hash: doc.fileHash,
    title: doc.title,
    file_name: doc.fileName,
    file_type: doc.fileType,
    version: doc.version || 1,
    deleted_at: doc.deletedAt || null,
    trash_until: doc.trashUntil || null,
    created_at: doc.addedDate || undefined,
    size: typeof doc.size === "number" ? doc.size : undefined,
  };
}

export async function syncDocumentToBackend(
  doc: FrontendDocument,
  apiClient?: ApiClient | null
): Promise<boolean> {
  try {
    if (!apiClient) return false;
    const backendDoc = toBackendDocument(doc);
    if (!backendDoc) return false;

    await apiClient.request("/api/documents", {
      method: "PUT",
      body: JSON.stringify({ document: backendDoc }),
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncDocumentsToBackend(
  docs: FrontendDocument[],
  apiClient?: ApiClient | null
): Promise<number> {
  try {
    if (!apiClient) return 0;
    const backendDocs = docs
      .map(toBackendDocument)
      .filter((doc): doc is BackendDocument => doc !== null);

    if (backendDocs.length === 0) return 0;

    const data = await apiClient.request<{ count?: number }>("/api/documents", {
      method: "PUT",
      body: JSON.stringify({ documents: backendDocs }),
    });
    return data.count ?? backendDocs.length;
  } catch {
    return 0;
  }
}

export async function syncDocumentTrashState(
  documentId: string,
  deletedAt: string | null,
  trashUntil: string | null,
  apiClient?: ApiClient | null
): Promise<boolean> {
  return (await syncDocumentsTrashState([documentId], deletedAt, trashUntil, apiClient)) > 0;
}

export async function syncDocumentsTrashState(
  documentIds: string[],
  deletedAt: string | null,
  trashUntil: string | null,
  apiClient?: ApiClient | null
): Promise<number> {
  try {
    if (!apiClient || documentIds.length === 0) return 0;

    const data = await apiClient.request<{ count?: number }>("/api/documents/trash", {
      method: "PATCH",
      body: JSON.stringify({ documentIds, deletedAt, trashUntil }),
    });
    return data.count ?? documentIds.length;
  } catch {
    return 0;
  }
}

export async function loadDocumentsFromBackend(
  projectId: string,
  apiClient?: ApiClient | null
): Promise<FrontendDocument[]> {
  try {
    if (!apiClient || !projectId) return [];

    const data = await apiClient.request<{ documents?: BackendDocument[] }>(
      `/api/documents/project/${encodeURIComponent(projectId)}`,
      { method: "GET" }
    );

    if (!data?.documents) return [];

    return data.documents.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      fileHash: row.file_hash,
      title: row.title,
      fileName: row.file_name,
      fileType: row.file_type,
      version: row.version,
      deletedAt: row.deleted_at || undefined,
      trashUntil: row.trash_until || undefined,
      addedDate: row.created_at || undefined,
      storageUrl: row.storage_url || undefined,
    }));
  } catch {
    return [];
  }
}

export async function deleteDocumentFromBackend(
  documentId: string,
  apiClient?: ApiClient | null
): Promise<boolean> {
  try {
    if (!apiClient || !documentId) return false;
    await apiClient.request(`/api/documents/${encodeURIComponent(documentId)}`, {
      method: "DELETE",
    });
    return true;
  } catch {
    return false;
  }
}
