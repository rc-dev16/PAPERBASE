import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { existsSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { initSchema, checkDbHealth } from './db.js';
import { requireAuth } from './middleware/auth.js';
import projectsRouter from './routes/projects.js';
import documentsRouter from './routes/documents.js';
import notesRouter from './routes/notes.js';
import highlightsRouter from './routes/highlights.js';
import citationsRouter from './routes/citations.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3001;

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
app.use(express.json({ limit: '2mb' }));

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
      cb(new Error('Only PDF files are allowed'), false);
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
  });
});

// Authenticated PostgreSQL CRUD routes
app.use('/api/projects', requireAuth, projectsRouter);
app.use('/api/documents', requireAuth, documentsRouter);
app.use('/api/notes', requireAuth, notesRouter);
app.use('/api/highlights', requireAuth, highlightsRouter);
app.use('/api/citations', requireAuth, citationsRouter);

// Authenticated PDF extraction endpoint (in-memory only, zero disk storage)
app.post('/api/extract-pdf', requireAuth, upload.single('pdf'), async (req, res) => {
  try {
    if (!genAI) {
      return res.status(500).json({
        error: 'Gemini API not configured. Please set GEMINI_API_KEY environment variable.',
      });
    }

    if (!req.file) {
      return res.status(400).json({ error: 'No PDF file provided' });
    }

    console.log(`📄 Processing PDF: ${req.file.originalname} (${req.file.size} bytes)`);

    const base64Data = req.file.buffer.toString('base64');
    const mimeType = req.file.mimetype;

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
      throw lastError || new Error('All models failed. Please check your API key and quota.');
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
      message: error.message,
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

// Centralized error handler
app.use((err, req, res, next) => {
  console.error('❌ Server error:', err.message);
  const status = err.statusCode || 500;
  res.status(status).json({
    error: status === 503 ? 'Database unavailable' : 'Internal server error',
    message: err.message,
  });
});

// Initialize DB schema then start server
initSchema()
  .catch((err) => {
    console.error('⚠️ Initial schema verification failed (will retry on requests):', err.message);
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
