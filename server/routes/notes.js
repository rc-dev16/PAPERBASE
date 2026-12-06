import { Router } from 'express';
import { query, withTransaction } from '../db.js';

const router = Router();

/**
 * GET /api/notes/document/:documentId — Load notes for a document owned by authenticated user.
 */
router.get('/document/:documentId', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT n.id, n.document_id, n.highlight_id, n.content, n.created_at, n.updated_at
       FROM notes n
       INNER JOIN documents d ON d.id = n.document_id
       INNER JOIN projects p ON p.id = d.project_id
       WHERE n.document_id = $1 AND p.user_id = $2
       ORDER BY n.created_at ASC`,
      [req.params.documentId, req.userId]
    );
    res.json({ notes: rows });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/notes — Upsert one or many notes belonging to authenticated user's documents.
 */
router.put('/', async (req, res, next) => {
  try {
    const items = Array.isArray(req.body?.notes)
      ? req.body.notes
      : req.body?.note
        ? [req.body.note]
        : [];

    if (items.length === 0) {
      return res.status(400).json({ error: 'No notes provided' });
    }

    const synced = await withTransaction(async (client) => {
      let count = 0;
      const ownedDocs = new Map();

      for (const item of items) {
        if (!item?.id || !item?.document_id || !item?.content) continue;

        const docId = String(item.document_id);
        if (!ownedDocs.has(docId)) {
          const { rowCount } = await client.query(
            `SELECT 1
             FROM documents d
             INNER JOIN projects p ON p.id = d.project_id
             WHERE d.id = $1 AND p.user_id = $2`,
            [docId, req.userId]
          );
          ownedDocs.set(docId, rowCount > 0);
        }
        if (!ownedDocs.get(docId)) continue;

        const result = await client.query(
          `INSERT INTO notes (id, document_id, highlight_id, content, created_at, updated_at)
           VALUES ($1, $2, $3, $4, COALESCE($5::timestamptz, NOW()), COALESCE($6::timestamptz, NOW()))
           ON CONFLICT (id) DO UPDATE SET
             highlight_id = EXCLUDED.highlight_id,
             content = EXCLUDED.content,
             updated_at = COALESCE(EXCLUDED.updated_at, NOW())
           WHERE EXISTS (
             SELECT 1
             FROM documents d
             INNER JOIN projects p ON p.id = d.project_id
             WHERE d.id = notes.document_id AND p.user_id = $7
           )`,
          [
            String(item.id),
            docId,
            item.highlight_id || null,
            String(item.content),
            item.created_at || null,
            item.updated_at || null,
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
 * DELETE /api/notes/:id — Delete a note owned by authenticated user.
 */
router.delete('/:id', async (req, res, next) => {
  try {
    const result = await query(
      `DELETE FROM notes n
       USING documents d, projects p
       WHERE n.document_id = d.id
         AND d.project_id = p.id
         AND p.user_id = $1
         AND n.id = $2`,
      [req.userId, req.params.id]
    );
    res.json({ success: result.rowCount > 0 });
  } catch (err) {
    next(err);
  }
});

export default router;
