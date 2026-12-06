import { Router } from 'express';
import { query, withTransaction } from '../db.js';

const router = Router();

/**
 * GET /api/citations/:fileHash — Load citations for a file_hash (authenticated user).
 */
router.get('/:fileHash', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT id, file_hash, format, content, source, created_at, updated_at
       FROM citations
       WHERE file_hash = $1
       ORDER BY created_at ASC`,
      [req.params.fileHash]
    );
    res.json({ citations: rows });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/citations — Upsert one or many file-scoped citations.
 */
router.put('/', async (req, res, next) => {
  try {
    const items = Array.isArray(req.body?.citations)
      ? req.body.citations
      : req.body?.citation
        ? [req.body.citation]
        : [];

    if (items.length === 0) {
      return res.status(400).json({ error: 'No citations provided' });
    }

    const synced = await withTransaction(async (client) => {
      let count = 0;
      for (const item of items) {
        if (!item?.id || !item?.file_hash || !item?.format || !item?.content) continue;
        const result = await client.query(
          `INSERT INTO citations (id, file_hash, format, content, source, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
           ON CONFLICT (id) DO UPDATE SET
             content = EXCLUDED.content,
             source = EXCLUDED.source,
             updated_at = NOW()`,
          [
            String(item.id),
            String(item.file_hash),
            String(item.format),
            String(item.content),
            String(item.source || 'ai'),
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

export default router;
