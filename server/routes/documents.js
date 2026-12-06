import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { deleteR2Object, isR2Configured } from '../r2.js';

const router = Router();

/**
 * Verify a project exists and belongs to req.userId.
 */
async function userOwnsProject(client, projectId, userId) {
  const { rowCount } = await client.query(
    `SELECT 1 FROM projects WHERE id = $1 AND user_id = $2`,
    [projectId, userId]
  );
  return rowCount > 0;
}

/**
 * GET /api/documents/project/:projectId — Load all documents for a user's project.
 */
router.get('/project/:projectId', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT d.id, d.project_id, d.file_hash, d.title, d.file_name, d.file_type,
              d.version, d.deleted_at, d.trash_until, d.created_at,
              f.storage_url
       FROM documents d
       INNER JOIN projects p ON p.id = d.project_id
       LEFT JOIN files f ON f.file_hash = d.file_hash
       WHERE d.project_id = $1 AND p.user_id = $2
       ORDER BY d.created_at DESC`,
      [req.params.projectId, req.userId]
    );
    res.json({ documents: rows });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/documents — Upsert one or many documents (auto-registering files metadata row).
 */
router.put('/', async (req, res, next) => {
  try {
    const items = Array.isArray(req.body?.documents)
      ? req.body.documents
      : req.body?.document
        ? [req.body.document]
        : [];

    if (items.length === 0) {
      return res.status(400).json({ error: 'No documents provided' });
    }

    const synced = await withTransaction(async (client) => {
      let count = 0;
      const ownedProjects = new Map();

      for (const item of items) {
        if (!item?.id || !item?.project_id || !item?.file_hash || !item?.title || !item?.file_name || !item?.file_type) {
          continue;
        }

        const projectId = String(item.project_id);
        if (!ownedProjects.has(projectId)) {
          ownedProjects.set(projectId, await userOwnsProject(client, projectId, req.userId));
        }
        if (!ownedProjects.get(projectId)) {
          continue;
        }

        // Ensure files metadata row exists for foreign key integrity (browser IndexedDB holds actual binary)
        await client.query(
          `INSERT INTO files (file_hash, file_type, size, storage_url)
           VALUES ($1, $2, $3, 'local-indexeddb')
           ON CONFLICT (file_hash) DO NOTHING`,
          [String(item.file_hash), String(item.file_type), Number(item.size || 0)]
        );

        const result = await client.query(
          `INSERT INTO documents (
             id, project_id, file_hash, title, file_name, file_type,
             version, deleted_at, trash_until, created_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz, COALESCE($10::timestamptz, NOW()))
           ON CONFLICT (id) DO UPDATE SET
             title = EXCLUDED.title,
             file_name = EXCLUDED.file_name,
             file_type = EXCLUDED.file_type,
             version = EXCLUDED.version,
             deleted_at = EXCLUDED.deleted_at,
             trash_until = EXCLUDED.trash_until
           WHERE EXISTS (
             SELECT 1 FROM projects p
             WHERE p.id = documents.project_id AND p.user_id = $11
           )`,
          [
            String(item.id),
            projectId,
            String(item.file_hash),
            String(item.title),
            String(item.file_name),
            String(item.file_type),
            Number(item.version || 1),
            item.deleted_at || null,
            item.trash_until || null,
            item.created_at || null,
            req.userId,
          ]
        );
        count += result.rowCount;
      }

      return count;
    });

    res.json({ success: true, count: synced });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/documents/trash — Update deleted_at / trash_until for one or many documents.
 */
router.patch('/trash', async (req, res, next) => {
  try {
    const documentIds = Array.isArray(req.body?.documentIds)
      ? req.body.documentIds.map(String)
      : [];
    if (documentIds.length === 0) {
      return res.status(400).json({ error: 'No documentIds provided' });
    }

    const deletedAt = req.body?.deletedAt ?? null;
    const trashUntil = req.body?.trashUntil ?? null;

    const result = await query(
      `UPDATE documents d
       SET deleted_at = $1::timestamptz,
           trash_until = $2::timestamptz
       FROM projects p
       WHERE d.project_id = p.id
         AND p.user_id = $3
         AND d.id = ANY($4::text[])`,
      [deletedAt, trashUntil, req.userId, documentIds]
    );

    res.json({ success: true, count: result.rowCount });
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /api/documents/:id — Hard delete a document and clean up unreferenced files & R2 object.
 */
router.delete('/:id', async (req, res, next) => {
  try {
    const cleanup = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `DELETE FROM documents d
         USING projects p
         WHERE d.project_id = p.id
           AND p.user_id = $1
           AND d.id = $2
         RETURNING d.file_hash`,
        [req.userId, req.params.id]
      );

      if (rows.length === 0) return { deleted: false };

      const fileHash = rows[0].file_hash;
      const { rows: fileRows } = await client.query(
        `SELECT storage_url FROM files WHERE file_hash = $1 FOR UPDATE`,
        [fileHash]
      );
      const storageUrl = fileRows[0]?.storage_url || '';

      const { rows: refRows } = await client.query(
        `SELECT COUNT(*)::int AS active_count FROM documents WHERE file_hash = $1`,
        [fileHash]
      );

      if ((refRows[0]?.active_count ?? 1) === 0) {
        if (storageUrl.startsWith('r2:') && isR2Configured()) {
          await deleteR2Object(fileHash);
        }
        await client.query(`DELETE FROM files WHERE file_hash = $1`, [fileHash]);
      }

      return { deleted: true };
    });

    res.json({ success: cleanup.deleted });
  } catch (err) {
    next(err);
  }
});

export default router;
