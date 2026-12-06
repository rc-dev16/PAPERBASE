/**
 * Note Sync to Express + PostgreSQL Backend
 */

import type { ApiClient } from "@/lib/apiClient";
import type { Note } from "@/types/note";

interface BackendNote {
  id: string;
  document_id: string;
  highlight_id: string | null;
  content: string;
  created_at?: string;
  updated_at?: string;
}

function toBackendNote(note: Note): BackendNote | null {
  if (!note.id || !note.pdfId || !note.content) {
    return null;
  }

  return {
    id: note.id,
    document_id: note.pdfId,
    highlight_id: note.highlightId || null,
    content: note.content,
    created_at: note.createdAt || undefined,
    updated_at: note.updatedAt || undefined,
  };
}

export async function syncNoteToBackend(
  note: Note,
  apiClient?: ApiClient | null
): Promise<boolean> {
  try {
    if (!apiClient) return false;
    const backendNote = toBackendNote(note);
    if (!backendNote) return false;

    await apiClient.request("/api/notes", {
      method: "PUT",
      body: JSON.stringify({ note: backendNote }),
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncNotesToBackend(
  notes: Note[],
  apiClient?: ApiClient | null
): Promise<number> {
  try {
    if (!apiClient) return 0;
    const backendNotes = notes
      .map(toBackendNote)
      .filter((n): n is BackendNote => n !== null);

    if (backendNotes.length === 0) return 0;

    const data = await apiClient.request<{ count?: number }>("/api/notes", {
      method: "PUT",
      body: JSON.stringify({ notes: backendNotes }),
    });
    return data.count ?? backendNotes.length;
  } catch {
    return 0;
  }
}

export async function deleteNoteFromBackend(
  noteId: string,
  apiClient?: ApiClient | null
): Promise<boolean> {
  try {
    if (!apiClient || !noteId) return false;
    await apiClient.request(`/api/notes/${encodeURIComponent(noteId)}`, {
      method: "DELETE",
    });
    return true;
  } catch {
    return false;
  }
}

export async function loadNotesFromBackend(
  documentId: string,
  apiClient?: ApiClient | null
): Promise<Note[]> {
  try {
    if (!apiClient || !documentId) return [];

    const data = await apiClient.request<{ notes?: BackendNote[] }>(
      `/api/notes/document/${encodeURIComponent(documentId)}`,
      { method: "GET" }
    );

    if (!data?.notes) return [];

    return data.notes.map((row) => ({
      id: row.id,
      userId: "",
      projectId: "",
      pdfId: row.document_id,
      pageNumber: 0,
      anchorType: row.highlight_id ? "highlight" : "page",
      highlightId: row.highlight_id || null,
      position: { x: 0, y: 0 },
      content: row.content,
      createdAt: row.created_at || new Date().toISOString(),
      updatedAt: row.updated_at || new Date().toISOString(),
    }));
  } catch {
    return [];
  }
}
