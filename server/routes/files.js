import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import {
  isR2Configured,
  MAX_PDF_BYTES,
  MAX_R2_STORAGE_BYTES,
  createPresignedUploadUrl,
  verifyR2PdfObject,
  createPresignedDownloadUrl,
  getStorageUrl,
} from '../r2.js';

const router = Router();
const HASH_REGEX = /^[a-f0-9]{64}$/;

function normalizeHash(raw) {
  const value = String(raw || '').trim().toLowerCase();
  return HASH_REGEX.test(value) ? value : null;
}

/**
 * GET /api/files/usage — Return authenticated user's R2 storage usage + configured cap.
 */
router.get('/usage', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT COALESCE(SUM(f.size), 0)::bigint AS used_bytes
       FROM (
         SELECT DISTINCT d.file_hash
         FROM documents d
         INNER JOIN projects p ON p.id = d.project_id
         WHERE p.user_id = $1
       ) uf
       INNER JOIN files f ON f.file_hash = uf.file_hash
       WHERE f.storage_url LIKE 'r2:%'`,
      [req.userId]
    );

    res.json({
      usedBytes: Number(rows[0]?.used_bytes || 0),
      maxBytes: MAX_R2_STORAGE_BYTES,
      maxFileSize: MAX_PDF_BYTES,
      r2Configured: isR2Configured(),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/files/presign-upload — Check dedup & quota, return 60s SigV4 PUT URL.
 */
router.post('/presign-upload', async (req, res, next) => {
  try {
    if (!isR2Configured()) {
      return res.status(503).json({ error: 'Cloudflare R2 storage not configured' });
    }

    const fileHash = normalizeHash(req.body?.fileHash);
    const size = Number(req.body?.size || 0);
    const fileType = String(req.body?.fileType || '');

    if (!fileHash) {
      return res.status(400).json({ error: 'Invalid SHA-256 fileHash' });
    }
    if (!Number.isFinite(size) || size <= 0 || size > MAX_PDF_BYTES) {
      return res.status(400).json({ error: 'File exceeds the 50 MB limit' });
    }
    if (fileType && fileType !== 'application/pdf') {
      return res.status(400).json({ error: 'Only PDF files are supported for R2 upload' });
    }

    const check = await withTransaction(async (client) => {
      const { rows: existingRows } = await client.query(
        `SELECT storage_url FROM files WHERE file_hash = $1 FOR UPDATE`,
        [fileHash]
      );

      if (existingRows.length > 0 && String(existingRows[0].storage_url || '').startsWith('r2:')) {
        return { alreadyExists: true, storageUrl: existingRows[0].storage_url };
      }

      const { rows: totalRows } = await client.query(
        `SELECT COALESCE(SUM(size), 0)::bigint AS total_bytes
         FROM files
         WHERE storage_url LIKE 'r2:%'`
      );
      const totalUsed = Number(totalRows[0]?.total_bytes || 0);
      if (totalUsed + size > MAX_R2_STORAGE_BYTES) {
        return { quotaExceeded: true };
      }

      return { alreadyExists: false };
    });

    if (check.alreadyExists) {
      return res.json({
        alreadyExists: true,
        storageUrl: check.storageUrl,
      });
    }

    if (check.quotaExceeded) {
      return res.status(403).json({
        error: 'Storage limit reached. Clear Trash to free up space.',
      });
    }

    const signed = await createPresignedUploadUrl(fileHash, size);
    res.json({
      alreadyExists: false,
      uploadUrl: signed.uploadUrl,
      storageUrl: signed.storageUrl,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/files/confirm — Verify uploaded R2 object (%PDF- + size) and record in PostgreSQL.
 */
router.post('/confirm', async (req, res, next) => {
  try {
    if (!isR2Configured()) {
      return res.status(503).json({ error: 'Cloudflare R2 storage not configured' });
    }

    const fileHash = normalizeHash(req.body?.fileHash);
    if (!fileHash) {
      return res.status(400).json({ error: 'Invalid SHA-256 fileHash' });
    }

    const verified = await verifyR2PdfObject(fileHash);

    await query(
      `INSERT INTO files (file_hash, file_type, size, storage_url)
       VALUES ($1, 'application/pdf', $2, $3)
       ON CONFLICT (file_hash) DO UPDATE SET
         file_type = EXCLUDED.file_type,
         size = EXCLUDED.size,
         storage_url = EXCLUDED.storage_url`,
      [fileHash, verified.size, getStorageUrl(fileHash)]
    );

    res.json({
      success: true,
      storageUrl: verified.storageUrl,
      size: verified.size,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/files/:fileHash/presign-download — Verify ownership and return 60s GET URL.
 */
router.get('/:fileHash/presign-download', async (req, res, next) => {
  try {
    if (!isR2Configured()) {
      return res.status(503).json({ error: 'Cloudflare R2 storage not configured' });
    }

    const fileHash = normalizeHash(req.params.fileHash);
    if (!fileHash) {
      return res.status(400).json({ error: 'Invalid SHA-256 fileHash' });
    }

    const { rows } = await query(
      `SELECT d.file_name, f.storage_url
       FROM documents d
       INNER JOIN projects p ON p.id = d.project_id
       INNER JOIN files f ON f.file_hash = d.file_hash
       WHERE d.file_hash = $1 AND p.user_id = $2
       LIMIT 1`,
      [fileHash, req.userId]
    );

    if (rows.length === 0 || !String(rows[0].storage_url || '').startsWith('r2:')) {
      return res.status(404).json({ error: 'PDF not found in cloud storage for this user' });
    }

    const downloadUrl = await createPresignedDownloadUrl(fileHash, rows[0].file_name);
    res.json({ downloadUrl });
  } catch (err) {
    next(err);
  }
});

export default router;
