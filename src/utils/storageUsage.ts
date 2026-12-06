/**
 * Local Storage Usage Helpers (IndexedDB-only PDFs)
 *
 * PDF binaries are stored locally in browser IndexedDB (no Supabase Storage).
 */

export const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB (matches Gemini extraction limit)

export async function canUploadFile(file: File): Promise<boolean> {
  if (file.size > MAX_FILE_SIZE) {
    throw new Error("File exceeds the 50 MB limit.");
  }
  return true;
}

export function formatStorageSize(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}
