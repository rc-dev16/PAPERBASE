import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  CopyObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID;
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID;
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY;
const R2_BUCKET_NAME = process.env.R2_BUCKET_NAME;

export const MAX_PDF_BYTES = 50 * 1024 * 1024; // 50 MB per PDF
export const MAX_R2_STORAGE_BYTES = Number(
  process.env.MAX_R2_STORAGE_BYTES || Math.floor(9.5 * 1024 * 1024 * 1024)
); // 9.5 GB safety cap under 10 GB free tier

const s3Client =
  R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET_NAME
    ? new S3Client({
        region: 'auto',
        endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
        forcePathStyle: true,
        credentials: {
          accessKeyId: R2_ACCESS_KEY_ID,
          secretAccessKey: R2_SECRET_ACCESS_KEY,
        },
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
      })
    : null;

export function isR2Configured() {
  return Boolean(s3Client);
}

export function sanitizeUserId(userId) {
  const cleaned = String(userId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!cleaned) {
    const err = new Error('Authenticated userId is required');
    err.statusCode = 401;
    throw err;
  }
  return cleaned;
}

export function getObjectKey(userId, fileHash) {
  return `users/${sanitizeUserId(userId)}/${fileHash}.pdf`;
}

export function getStorageUrl(userId, fileHash) {
  return `r2:${getObjectKey(userId, fileHash)}`;
}

export function extractObjectKey(storageUrl) {
  const raw = String(storageUrl || '');
  return raw.startsWith('r2:') ? raw.slice(3) : null;
}

/**
 * Create a 60-second SigV4 presigned PUT URL locked to exact ContentLength and SHA-256 checksum.
 * Objects are scoped per user (`users/{userId}/{fileHash}.pdf`) so multiple folders share one copy per user,
 * while different users never share or mix R2 objects.
 */
export async function createPresignedUploadUrl(userId, fileHash, size) {
  if (!s3Client) {
    const err = new Error('Cloudflare R2 storage not configured');
    err.statusCode = 503;
    throw err;
  }

  const checksumSha256Base64 = Buffer.from(fileHash, 'hex').toString('base64');
  const command = new PutObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: getObjectKey(userId, fileHash),
    ContentType: 'application/pdf',
    ContentLength: Number(size),
    ChecksumSHA256: checksumSha256Base64,
  });

  const uploadUrl = await getSignedUrl(s3Client, command, { expiresIn: 60 });
  return {
    uploadUrl,
    checksumSha256Base64,
    storageUrl: getStorageUrl(userId, fileHash),
  };
}

/**
 * Verify user-scoped object exists in R2, satisfies size cap, and begins with %PDF- magic bytes.
 * Auto-deletes invalid objects from R2.
 */
export async function verifyR2PdfObject(userId, fileHash) {
  if (!s3Client) {
    const err = new Error('Cloudflare R2 storage not configured');
    err.statusCode = 503;
    throw err;
  }

  const key = getObjectKey(userId, fileHash);
  let head;
  try {
    head = await s3Client.send(
      new HeadObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: key,
      })
    );
  } catch (err) {
    const notFound = err?.$metadata?.httpStatusCode === 404 || err?.name === 'NotFound';
    const e = new Error(notFound ? 'Uploaded PDF not found in object storage' : 'Failed to verify object in storage');
    e.statusCode = notFound ? 404 : 502;
    throw e;
  }

  const size = Number(head.ContentLength || 0);
  if (size <= 0 || size > MAX_PDF_BYTES) {
    await deleteR2ObjectByKey(key).catch(() => {});
    const e = new Error('Uploaded file size is invalid or exceeds 50 MB limit');
    e.statusCode = 400;
    throw e;
  }

  // Read only the first 5 bytes to verify PDF magic signature (%PDF-)
  const rangeRes = await s3Client.send(
    new GetObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: key,
      Range: 'bytes=0-4',
    })
  );
  const headerBytes = await rangeRes.Body.transformToByteArray();
  const signature = Buffer.from(headerBytes).toString('ascii');

  if (signature !== '%PDF-') {
    await deleteR2ObjectByKey(key).catch(() => {});
    const e = new Error('Invalid PDF file signature');
    e.statusCode = 400;
    throw e;
  }

  return { size, storageUrl: getStorageUrl(userId, fileHash) };
}

/**
 * Create a 60-second presigned GET URL forcing safe PDF content headers.
 */
export async function createPresignedDownloadUrl({ storageUrl, userId, fileHash, fileName = '' }) {
  if (!s3Client) {
    const err = new Error('Cloudflare R2 storage not configured');
    err.statusCode = 503;
    throw err;
  }

  const key = extractObjectKey(storageUrl) || getObjectKey(userId, fileHash);
  const safeName =
    String(fileName || `${fileHash}.pdf`)
      .replace(/["\\\r\n/]/g, '_')
      .slice(0, 120) || `${fileHash}.pdf`;

  const command = new GetObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: key,
    ResponseContentType: 'application/pdf',
    ResponseContentDisposition: `attachment; filename="${safeName}"`,
  });

  return getSignedUrl(s3Client, command, { expiresIn: 60 });
}

/**
 * Copy an R2 object within the bucket (used for zero-downtime key migration).
 */
export async function copyR2Object(sourceKey, destinationKey) {
  if (!s3Client || !sourceKey || !destinationKey || sourceKey === destinationKey) return;

  await s3Client.send(
    new CopyObjectCommand({
      Bucket: R2_BUCKET_NAME,
      CopySource: encodeURI(`${R2_BUCKET_NAME}/${sourceKey}`),
      Key: destinationKey,
      ContentType: 'application/pdf',
    })
  );
}

/**
 * Delete an object from R2 by exact key (idempotent if already absent).
 */
export async function deleteR2ObjectByKey(key) {
  if (!s3Client || !key) return;

  try {
    await s3Client.send(
      new DeleteObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: key,
      })
    );
  } catch (err) {
    if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NoSuchKey') {
      return;
    }
    throw err;
  }
}

/**
 * Delete a user-scoped object from R2 (or extract exact key from storageUrl).
 */
export async function deleteR2Object(userId, fileHash, storageUrl = '') {
  const key = extractObjectKey(storageUrl) || getObjectKey(userId, fileHash);
  return deleteR2ObjectByKey(key);
}

/**
 * Idempotently migrate legacy shared `files/{hash}.pdf` R2 objects into user-scoped
 * `users/{userId}/{hash}.pdf` prefixes on startup so no user binaries stay mixed.
 */
export async function migrateLegacyR2Objects(queryFn) {
  if (!s3Client || typeof queryFn !== 'function') return;

  const { rows: ownedLegacy } = await queryFn(
    `SELECT DISTINCT p.user_id, f.file_hash, f.file_type, f.size, f.storage_url
     FROM files f
     INNER JOIN documents d ON d.file_hash = f.file_hash
     INNER JOIN projects p ON p.id = d.project_id
     WHERE f.storage_url LIKE 'r2:files/%'`
  );

  const failedHashes = new Set();
  const touchedHashes = new Set();

  for (const row of ownedLegacy) {
    const fileHash = row.file_hash;
    const sourceKey = extractObjectKey(row.storage_url);
    const destKey = getObjectKey(row.user_id, fileHash);
    const destStorageUrl = getStorageUrl(row.user_id, fileHash);
    touchedHashes.add(fileHash);

    try {
      await copyR2Object(sourceKey, destKey);
      await queryFn(
        `INSERT INTO user_files (user_id, file_hash, file_type, size, storage_url)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, file_hash) DO UPDATE SET
           file_type = EXCLUDED.file_type,
           size = GREATEST(user_files.size, EXCLUDED.size),
           storage_url = EXCLUDED.storage_url`,
        [row.user_id, fileHash, row.file_type || 'application/pdf', Number(row.size || 0), destStorageUrl]
      );
      console.log(`🔄 Migrated R2 object ${sourceKey} -> ${destKey}`);
    } catch (err) {
      const notFound = err?.$metadata?.httpStatusCode === 404 || err?.name === 'NoSuchKey';
      if (notFound) {
        console.warn(`⚠️ Legacy R2 object ${sourceKey} missing during migration; clearing stale reference`);
        await queryFn(`UPDATE files SET storage_url = 'local-indexeddb' WHERE file_hash = $1`, [fileHash]).catch(() => {});
        failedHashes.add(fileHash);
        continue;
      }
      failedHashes.add(fileHash);
      console.warn(`⚠️ Failed migrating R2 object ${sourceKey} -> ${destKey}:`, err?.message || err);
    }
  }

  // Delete migrated flat `files/{hash}.pdf` objects (and any unreferenced orphan legacy objects)
  const { rows: remainingLegacy } = await queryFn(
    `SELECT f.file_hash, f.storage_url
     FROM files f
     WHERE f.storage_url LIKE 'r2:files/%'`
  );

  for (const row of remainingLegacy) {
    if (failedHashes.has(row.file_hash)) continue;
    const { rows: missingOwners } = await queryFn(
      `SELECT COUNT(*)::int AS cnt
       FROM documents d
       INNER JOIN projects p ON p.id = d.project_id
       LEFT JOIN user_files uf ON uf.user_id = p.user_id AND uf.file_hash = d.file_hash
       WHERE d.file_hash = $1
         AND COALESCE(uf.storage_url, '') NOT LIKE 'r2:users/%'`,
      [row.file_hash]
    );
    if ((missingOwners[0]?.cnt ?? 1) === 0) {
      const legacyKey = extractObjectKey(row.storage_url);
      await deleteR2ObjectByKey(legacyKey).catch(() => {});
      await queryFn(`UPDATE files SET storage_url = 'local-indexeddb' WHERE file_hash = $1`, [row.file_hash]);
      if (touchedHashes.has(row.file_hash)) {
        console.log(`🧹 Removed legacy flat R2 object: ${legacyKey}`);
      }
    }
  }
}
