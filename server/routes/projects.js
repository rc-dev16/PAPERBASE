import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { cleanupUnreferencedUserFiles } from './documents.js';

const router = Router();

/**
 * GET /api/projects — List all projects owned by authenticated user.
 */
router.get('/', async (req, res, next) => {
  try {
    const { rows } = await query(
      `SELECT id, user_id, name, description, created_at, last_accessed
       FROM projects
       WHERE user_id = $1
       ORDER BY last_accessed DESC`,
      [req.userId]
    );
    res.json({ projects: rows });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/projects — Upsert one or many projects owned by authenticated user.
 */
router.put('/', async (req, res, next) => {
  try {
    const items = Array.isArray(req.body?.projects)
      ? req.body.projects
      : req.body?.project
        ? [req.body.project]
        : [];

    if (items.length === 0) {
      return res.status(400).json({ error: 'No projects provided' });
    }

    const synced = await withTransaction(async (client) => {
      let count = 0;
      for (const item of items) {
        if (!item?.id || !item?.name) continue;
        const result = await client.query(
          `INSERT INTO projects (id, user_id, name, description, created_at, last_accessed)
           VALUES ($1, $2, $3, $4, COALESCE($5::timestamptz, NOW()), COALESCE($6::timestamptz, NOW()))
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name,
             description = EXCLUDED.description,
             last_accessed = COALESCE(EXCLUDED.last_accessed, projects.last_accessed)
           WHERE projects.user_id = $2`,
          [
            String(item.id),
            req.userId,
            String(item.name),
            item.description ?? null,
            item.created_at || null,
            item.last_accessed || null,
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
 * PATCH /api/projects/:id/access — Touch last_accessed timestamp.
 */
router.patch('/:id/access', async (req, res, next) => {
  try {
    const result = await query(
      `UPDATE projects
       SET last_accessed = NOW()
       WHERE id = $1 AND user_id = $2`,
      [req.params.id, req.userId]
    );
    res.json({ success: result.rowCount > 0 });
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /api/projects/:id — Delete a project and clean up any user-unreferenced R2 objects.
 */
router.delete('/:id', async (req, res, next) => {
  try {
    const deleted = await withTransaction(async (client) => {
      const { rows: docRows } = await client.query(
        `SELECT DISTINCT d.file_hash
         FROM documents d
         INNER JOIN projects p ON p.id = d.project_id
         WHERE p.id = $1 AND p.user_id = $2`,
        [req.params.id, req.userId]
      );

      const result = await client.query(
        `DELETE FROM projects WHERE id = $1 AND user_id = $2`,
        [req.params.id, req.userId]
      );
      if (result.rowCount === 0) return false;

      await cleanupUnreferencedUserFiles(
        client,
        req.userId,
        docRows.map((r) => r.file_hash)
      );
      return true;
    });
    res.json({ success: deleted });
  } catch (err) {
    next(err);
  }
});

export default router;
