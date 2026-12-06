import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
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

export function getObjectKey(fileHash) {
  return `files/${fileHash}.pdf`;
}

export function getStorageUrl(fileHash) {
  return `r2:${getObjectKey(fileHash)}`;
}

/**
 * Create a 60-second SigV4 presigned PUT URL locked to exact ContentLength and SHA-256 checksum.
 */
export async function createPresignedUploadUrl(fileHash, size) {
  if (!s3Client) {
    const err = new Error('Cloudflare R2 storage not configured');
    err.statusCode = 503;
    throw err;
  }

  const checksumSha256Base64 = Buffer.from(fileHash, 'hex').toString('base64');
  const command = new PutObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: getObjectKey(fileHash),
    ContentType: 'application/pdf',
    ContentLength: Number(size),
    ChecksumSHA256: checksumSha256Base64,
  });

  const uploadUrl = await getSignedUrl(s3Client, command, { expiresIn: 60 });
  return {
    uploadUrl,
    checksumSha256Base64,
    storageUrl: getStorageUrl(fileHash),
  };
}

/**
 * Verify object exists in R2, satisfies size cap, and begins with %PDF- magic bytes.
 * Auto-deletes invalid objects from R2.
 */
export async function verifyR2PdfObject(fileHash) {
  if (!s3Client) {
    const err = new Error('Cloudflare R2 storage not configured');
    err.statusCode = 503;
    throw err;
  }

  const key = getObjectKey(fileHash);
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
    await deleteR2Object(fileHash).catch(() => {});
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
    await deleteR2Object(fileHash).catch(() => {});
    const e = new Error('Invalid PDF file signature');
    e.statusCode = 400;
    throw e;
  }

  return { size, storageUrl: getStorageUrl(fileHash) };
}

/**
 * Create a 60-second presigned GET URL forcing safe PDF content headers.
 */
export async function createPresignedDownloadUrl(fileHash, fileName = '') {
  if (!s3Client) {
    const err = new Error('Cloudflare R2 storage not configured');
    err.statusCode = 503;
    throw err;
  }

  const safeName =
    String(fileName || `${fileHash}.pdf`)
      .replace(/["\\\r\n/]/g, '_')
      .slice(0, 120) || `${fileHash}.pdf`;

  const command = new GetObjectCommand({
    Bucket: R2_BUCKET_NAME,
    Key: getObjectKey(fileHash),
    ResponseContentType: 'application/pdf',
    ResponseContentDisposition: `attachment; filename="${safeName}"`,
  });

  return getSignedUrl(s3Client, command, { expiresIn: 60 });
}

/**
 * Delete an object from R2 (idempotent if already absent).
 */
export async function deleteR2Object(fileHash) {
  if (!s3Client) return;

  try {
    await s3Client.send(
      new DeleteObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: getObjectKey(fileHash),
      })
    );
  } catch (err) {
    if (err?.$metadata?.httpStatusCode === 404 || err?.name === 'NoSuchKey') {
      return;
    }
    throw err;
  }
}
