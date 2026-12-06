import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { initSchema, checkDbHealth, query } from './db.js';
import { isR2Configured, migrateLegacyR2Objects } from './r2.js';
import { requireAuth } from './middleware/auth.js';
import projectsRouter from './routes/projects.js';
import documentsRouter from './routes/documents.js';
import notesRouter from './routes/notes.js';
import highlightsRouter from './routes/highlights.js';
import citationsRouter from './routes/citations.js';
import filesRouter from './routes/files.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3001;
const isProduction = process.env.NODE_ENV === 'production';

// Security headers + CSP tailored for Clerk, Google Fonts, and local PDF.js worker
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://*.clerk.accounts.dev',
          'https://clerk.com',
          'https://challenges.cloudflare.com',
        ],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://img.clerk.com', 'https://*.clerk.accounts.dev'],
        connectSrc: [
          "'self'",
          'blob:',
          'data:',
          'https://*.clerk.accounts.dev',
          'https://clerk.com',
          'https://clerk-telemetry.com',
          'https://*.r2.cloudflarestorage.com',
        ],
        workerSrc: ["'self'", 'blob:'],
        frameSrc: [
          "'self'",
          'blob:',
          'https://*.clerk.accounts.dev',
          'https://challenges.cloudflare.com',
        ],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

// CORS configuration (restrict in production via ALLOWED_ORIGIN)
const allowedOrigin = process.env.ALLOWED_ORIGIN;
app.use(
  cors(
    allowedOrigin
      ? {
          origin: allowedOrigin.split(',').map((o) => o.trim()),
          credentials: true,
        }
      : undefined
  )
);
app.use(express.json({ limit: '1mb' }));

// Rate limiters
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

const extractLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: (req) => req.userId || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'PDF extraction rate limit exceeded. Please wait before trying again.' },
});

const filesLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: (req) => req.userId || req.ip,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'File storage rate limit exceeded. Please try again later.' },
});

app.use('/api', apiLimiter);

// Configure multer for in-memory PDF extraction uploads (no disk persistence)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB limit
  },
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/pdf') {
      cb(null, true);
    } else {
      const err = new Error('Only PDF files are allowed');
      err.statusCode = 400;
      cb(err, false);
    }
  },
});

// Initialize Gemini API
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
if (!GEMINI_API_KEY) {
  console.warn('⚠️ GEMINI_API_KEY not found in environment variables');
}
const genAI = GEMINI_API_KEY ? new GoogleGenerativeAI(GEMINI_API_KEY) : null;

const modelsToTry = [
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-2.0-flash-exp',
  'gemini-2.5-pro',
];

const EXTRACTION_PROMPT = `Extract all metadata and information from this PDF document. Return a JSON object with the following structure:

{
  "title": "Full title of the paper",
  "authors": ["Author 1", "Author 2", ...],
  "abstract": "Complete abstract text",
  "keywords": ["keyword1", "keyword2", ...],
  "journal": "Journal or conference name",
  "publisher": "Publisher name",
  "publicationDate": "Publication date (YYYY-MM-DD or YYYY)",
  "doi": "DOI if available",
  "isbn": "ISBN if available",
  "volume": "Volume number",
  "issue": "Issue number",
  "pages": "Page range (e.g., '1-10')",
  "language": "Language of the document",
  "itemType": "Type (e.g., 'journalArticle', 'conferencePaper', 'book', etc.)",
  "proceedingsTitle": "Proceedings title if conference paper",
  "conferenceName": "Conference name if applicable",
  "place": "Place of publication",
  "series": "Series name if applicable",
  "shortTitle": "Short title if available",
  "url": "URL if available",
  "rights": "Copyright or rights information",
  "year": "Publication year (number)",
  "pageCount": "Total number of pages (number)"
}

Extract as much information as possible. If a field is not available, use null. Return ONLY valid JSON, no additional text or markdown.`;

// Health check endpoint
app.get('/health', async (req, res) => {
  const db = await checkDbHealth();
  res.json({
    status: 'ok',
    geminiConfigured: !!genAI,
    dbConfigured: db.configured,
    dbConnected: db.connected,
    r2Configured: isR2Configured(),
  });
});

// Authenticated PostgreSQL CRUD & R2 storage routes
app.use('/api/projects', requireAuth, projectsRouter);
app.use('/api/documents', requireAuth, documentsRouter);
app.use('/api/notes', requireAuth, notesRouter);
app.use('/api/highlights', requireAuth, highlightsRouter);
app.use('/api/citations', requireAuth, citationsRouter);
app.use('/api/files', requireAuth, filesLimiter, filesRouter);

// Authenticated PDF extraction endpoint (in-memory only, zero disk storage)
app.post('/api/extract-pdf', requireAuth, extractLimiter, upload.single('pdf'), async (req, res) => {
  try {
    if (!genAI) {
      return res.status(500).json({
        error: 'PDF extraction service is not configured.',
      });
    }

    if (!req.file) {
      return res.status(400).json({ error: 'No PDF file provided' });
    }

    // Verify PDF magic bytes (%PDF-) rather than trusting client Content-Type header alone
    const hasPdfSignature =
      req.file.buffer &&
      req.file.buffer.length >= 5 &&
      req.file.buffer.subarray(0, 5).toString('ascii') === '%PDF-';

    if (!hasPdfSignature) {
      return res.status(400).json({ error: 'Invalid PDF file signature' });
    }

    console.log(`📄 Processing PDF: ${req.file.originalname} (${req.file.size} bytes)`);

    const base64Data = req.file.buffer.toString('base64');
    const mimeType = 'application/pdf';

    let text;
    let lastError = null;

    for (const modelName of modelsToTry) {
      try {
        console.log(`🔄 Trying model: ${modelName}`);
        const model = genAI.getGenerativeModel({ model: modelName });
        const result = await model.generateContent([
          {
            inlineData: {
              data: base64Data,
              mimeType,
            },
          },
          EXTRACTION_PROMPT,
        ]);

        const response = await result.response;
        text = response.text();
        console.log(`✅ Successfully used model: ${modelName}`);
        break;
      } catch (modelError) {
        console.error(`❌ Error with model ${modelName}:`, modelError.message);
        if (
          modelError.message &&
          (modelError.message.includes('404') ||
            modelError.message.includes('not found') ||
            modelError.message.includes('NOT_FOUND') ||
            modelError.message.includes('429') ||
            modelError.message.includes('quota') ||
            modelError.message.includes('rate limit'))
        ) {
          lastError = modelError;
          continue;
        }
        throw modelError;
      }
    }

    if (!text) {
      throw lastError || new Error('All Gemini models failed.');
    }

    let extractedData;
    try {
      const cleanedText = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      extractedData = JSON.parse(cleanedText);
    } catch (parseError) {
      console.error('❌ Failed to parse Gemini response:', parseError.message);
      return res.status(500).json({ error: 'Failed to parse extraction results' });
    }

    res.json({
      success: true,
      data: extractedData,
      fileName: req.file.originalname,
    });
  } catch (error) {
    console.error('❌ Error extracting PDF:', error.message);
    res.status(500).json({
      error: 'Failed to extract PDF information',
      ...(isProduction ? {} : { message: error.message }),
    });
  }
});

// Serve built Vite SPA in production (supports both Docker /app/dist and local ../dist)
const dockerDistPath = join(__dirname, 'dist');
const localDistPath = join(__dirname, '..', 'dist');
const distPath = existsSync(join(dockerDistPath, 'index.html'))
  ? dockerDistPath
  : existsSync(join(localDistPath, 'index.html'))
    ? localDistPath
    : null;

if (distPath) {
  app.use(express.static(distPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path === '/health') {
      return next();
    }
    res.sendFile(join(distPath, 'index.html'));
  });
}

// Centralized error handler (sanitized in production)
app.use((err, req, res, next) => {
  console.error('❌ Server error:', err.message);
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: 'PDF exceeds the 50 MB size limit' });
  }
  const status = err.statusCode || 500;
  res.status(status).json({
    error:
      status === 503
        ? 'Database unavailable'
        : status < 500
          ? err.message
          : 'Internal server error',
    ...(isProduction || status < 500 ? {} : { message: err.message }),
  });
});

// Initialize DB schema & migrate any legacy R2 keys, then start server
initSchema()
  .then(() => migrateLegacyR2Objects(query))
  .catch((err) => {
    console.error('⚠️ Initial schema/R2 verification failed (will retry on requests):', err.message);
  })
  .finally(() => {
    app.listen(PORT, () => {
      console.log(`🚀 Paperbase server running on port ${PORT}`);
      if (distPath) {
        console.log(`📦 Serving frontend dist from: ${distPath}`);
      }
      if (!genAI) {
        console.warn('⚠️ Gemini API not configured. Set GEMINI_API_KEY.');
      }
    });
  });
