import { verifyToken } from '@clerk/backend';

/**
 * Express middleware that verifies a Clerk session JWT and attaches req.userId.
 */
export async function requireAuth(req, res, next) {
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) {
    return res.status(500).json({ error: 'Server authentication not configured' });
  }

  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing Authorization Bearer token' });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({ error: 'Empty Authorization token' });
  }

  try {
    const payload = await verifyToken(token, { secretKey });
    if (!payload?.sub) {
      return res.status(401).json({ error: 'Invalid token subject' });
    }
    req.userId = payload.sub;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired authentication token' });
  }
}
