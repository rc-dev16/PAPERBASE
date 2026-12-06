/**
 * Silent Background Sync & Version Reconciliation
 *
 * Compares local active documents (IndexedDB + localStorage) against server state
 * and silently backfills missing metadata rows or Cloudflare R2 PDF objects
 * (e.g., legacy local-only PDFs or files uploaded while offline).
 *
 * Safeguards:
 * - Serial queue (concurrency = 1) to protect browser bandwidth & API rate limits
 * - Module-level deduplication by fileHash (inFlightHashes / syncedHashes)
 * - Session circuit breaker on permanent 400/403 quota or signature errors
 * - Strictly non-blocking: never throws or disrupts reading UI
 */

import type { ApiClient } from "@/lib/apiClient";
import {
  loadDocumentsFromBackend,
  syncDocumentToBackend,
  type FrontendDocument,
} from "./documentSync";
import { getGlobalFile } from "./globalFileStore";
import { uploadPdfToR2 } from "./uploadPdfToR2";

const inFlightHashes = new Set<string>();
const syncedHashes = new Set<string>();
const permanentErrorHashes = new Set<string>();

let syncQueue: Promise<void> = Promise.resolve();

function isPermanentError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("Storage limit reached") ||
    msg.includes("50 MB") ||
    msg.includes("Invalid SHA-256") ||
    msg.includes("Invalid PDF") ||
    msg.includes("Only PDF files")
  );
}

/**
 * Mark a fileHash as confirmed in R2 for the current browser session.
 */
export function markHashSyncedInSession(fileHash: string): void {
  if (fileHash) {
    syncedHashes.add(fileHash.toLowerCase());
  }
}

/**
 * Reconcile local documents against PostgreSQL metadata and Cloudflare R2 storage.
 */
export async function reconcileProjectStorage(
  localDocs: FrontendDocument[],
  projectId: string,
  apiClient?: ApiClient | null
): Promise<void> {
  if (!apiClient || !projectId || localDocs.length === 0) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;

  let backendDocs: FrontendDocument[];
  try {
    backendDocs = await loadDocumentsFromBackend(projectId, apiClient);
  } catch {
    return;
  }

  const backendById = new Map<string, FrontendDocument>();
  for (const bDoc of backendDocs) {
    backendById.set(bDoc.id, bDoc);
    if (bDoc.fileHash && bDoc.storageUrl?.startsWith("r2:")) {
      syncedHashes.add(bDoc.fileHash.toLowerCase());
    }
  }

  const activeLocalDocs = localDocs.filter(
    (d) => !d.deletedAt && d.id && d.fileHash && d.fileName
  );

  for (const doc of activeLocalDocs) {
    const hash = doc.fileHash!.toLowerCase();
    const backendDoc = backendById.get(doc.id);

    const needsMetaSync = !backendDoc;
    const needsR2Upload =
      !syncedHashes.has(hash) &&
      !permanentErrorHashes.has(hash) &&
      !inFlightHashes.has(hash) &&
      (!backendDoc?.storageUrl || !backendDoc.storageUrl.startsWith("r2:"));

    if (!needsMetaSync && !needsR2Upload) {
      continue;
    }

    syncQueue = syncQueue
      .then(async () => {
        if (typeof navigator !== "undefined" && !navigator.onLine) return;

        const file = await getGlobalFile(doc.fileHash!, doc.fileName);
        if (needsMetaSync) {
          await syncDocumentToBackend(
            {
              ...doc,
              projectId: doc.projectId || projectId,
              fileType: doc.fileType || "application/pdf",
              size: file?.size ?? doc.size,
            },
            apiClient
          );
        }

        if (
          !needsR2Upload ||
          !file ||
          syncedHashes.has(hash) ||
          permanentErrorHashes.has(hash) ||
          inFlightHashes.has(hash)
        ) {
          return;
        }

        inFlightHashes.add(hash);
        try {
          await uploadPdfToR2(file, doc.fileHash!, apiClient);
          syncedHashes.add(hash);
        } catch (err) {
          if (isPermanentError(err)) {
            permanentErrorHashes.add(hash);
          }
        } finally {
          inFlightHashes.delete(hash);
        }
      })
      .catch(() => {
        // Keep queue alive on unexpected failures
      });
  }

  await syncQueue;
}
