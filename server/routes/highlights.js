import { Router } from 'express';
import { query, withTransaction } from '../db.js';

const router = Router();

/**
 * GET /api/highlights/document/:documentId — Load highlights for a user's document.
 */
router.get('/document/:documentId', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT h.id, h.document_id, h.file_hash, h.page_number, h.text, h.rects, h.color, h.created_at
       FROM highlights h
       INNER JOIN documents d ON d.id = h.document_id
       INNER JOIN projects p ON p.id = d.project_id
       WHERE h.document_id = $1 AND p.user_id = $2
       ORDER BY h.created_at ASC`,
      [req.params.documentId, req.userId]
    );
    res.json({ highlights: rows });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/highlights — Upsert one or many highlights belonging to authenticated user's documents.
 */
router.put('/', async (req, res, next) => {
  try {
    const items = Array.isArray(req.body?.highlights)
      ? req.body.highlights
      : req.body?.highlight
        ? [req.body.highlight]
        : [];

    if (items.length === 0) {
      return res.status(400).json({ error: 'No highlights provided' });
    }

    const synced = await withTransaction(async (client) => {
      let count = 0;
      const ownedDocs = new Map();

      for (const item of items) {
        if (!item?.id || !item?.document_id || !item?.file_hash || !item?.text) continue;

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
          `INSERT INTO highlights (id, document_id, file_hash, page_number, text, rects, color, created_at)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, COALESCE($8::timestamptz, NOW()))
           ON CONFLICT (id) DO UPDATE SET
             page_number = EXCLUDED.page_number,
             text = EXCLUDED.text,
             rects = EXCLUDED.rects,
             color = EXCLUDED.color
           WHERE EXISTS (
             SELECT 1
             FROM documents d
             INNER JOIN projects p ON p.id = d.project_id
             WHERE d.id = highlights.document_id AND p.user_id = $9
           )`,
          [
            String(item.id),
            docId,
            String(item.file_hash),
            Number(item.page_number || 0),
            String(item.text),
            JSON.stringify(item.rects || []),
            item.color || null,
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
 * DELETE /api/highlights/:id — Delete a highlight owned by authenticated user.
 */
router.delete('/:id', async (req, res, next) => {
  try {
    const result = await query(
      `DELETE FROM highlights h
       USING documents d, projects p
       WHERE h.document_id = d.id
         AND d.project_id = p.id
         AND p.user_id = $1
         AND h.id = $2`,
      [req.userId, req.params.id]
    );
    res.json({ success: result.rowCount > 0 });
  } catch (err) {
    next(err);
  }
});

export default router;
