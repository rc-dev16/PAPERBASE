/**
 * Trash Hard Delete Cleanup Job
 *
 * Permanently deletes expired local PDFs (from IndexedDB if unreferenced)
 * and removes expired document metadata rows from PostgreSQL via the Express API.
 */

import type { ApiClient } from "@/lib/apiClient";
import { deleteDocumentFromBackend } from "./documentSync";
import {
  TrashableDocument,
  filterExpiredDocuments,
  deleteDocumentRelatedData,
  isFileHashSafeToDelete as isFileHashSafeToDeleteLocal,
} from "./trashUtils";
import { deleteGlobalFile } from "./globalFileStore";
import { deleteGlobalKnowledge } from "./globalKnowledgeStore";

async function hardDeleteExpiredDocument(
  doc: TrashableDocument,
  allLocalDocuments: TrashableDocument[],
  userId: string | undefined,
  projectId: string,
  apiClient?: ApiClient | null
): Promise<boolean> {
  try {
    if (doc.fileHash && isFileHashSafeToDeleteLocal(doc.fileHash, allLocalDocuments)) {
      try {
        await deleteGlobalFile(doc.fileHash);
      } catch {
        // Non-fatal
      }
      try {
        deleteGlobalKnowledge(doc.fileHash);
      } catch {
        // Non-fatal
      }
    }

    deleteDocumentRelatedData(userId, projectId, doc.id);

    if (apiClient) {
      await deleteDocumentFromBackend(doc.id, apiClient);
    }

    return true;
  } catch {
    return false;
  }
}

export async function cleanupExpiredTrashWithBackend(
  allDocuments: TrashableDocument[],
  userId: string | undefined,
  projectId: string,
  apiClient?: ApiClient | null
): Promise<number> {
  const expiredDocs = filterExpiredDocuments(allDocuments);
  if (expiredDocs.length === 0) return 0;

  let cleanedCount = 0;
  for (const doc of expiredDocs) {
    const success = await hardDeleteExpiredDocument(
      doc,
      allDocuments,
      userId,
      projectId,
      apiClient
    );
    if (success) cleanedCount++;
  }

  const remainingDocs = allDocuments.filter((doc) => !expiredDocs.includes(doc));

  try {
    window.localStorage.setItem(
      `project-${projectId}-documents`,
      JSON.stringify(remainingDocs)
    );
  } catch {
    // Error saving cleaned documents
  }

  return cleanedCount;
}
