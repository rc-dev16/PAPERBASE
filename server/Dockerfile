# Unified Production Image (Express API + Pre-built Vite Static SPA)
FROM node:20-alpine

WORKDIR /app

# Install production server dependencies
COPY server/package*.json ./
RUN npm ci --omit=dev

# Copy backend source & migrations
COPY server/ ./

# Copy pre-built Vite frontend bundle (compiled in GitHub Actions or local npm run build)
COPY dist/ ./dist/

# Drop root privileges inside container
RUN chown -R node:node /app
USER node

EXPOSE 3001
CMD ["node", "index.js"]
