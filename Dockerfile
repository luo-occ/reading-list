# syntax=docker/dockerfile:1

# Build stage
FROM mcr.microsoft.com/playwright:v1.42.0-jammy AS builder

# Set working directory
WORKDIR /app

# Copy package files
COPY package*.json ./

# Install dependencies
RUN npm ci

# Copy source code
COPY . .

# Build TypeScript code
RUN npm run build

# Production stage
FROM mcr.microsoft.com/playwright:v1.42.0-jammy

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install production dependencies
RUN npm ci --only=production

# Install Playwright browsers
RUN npx playwright install chromium

# Copy built files from builder
COPY --from=builder /app/dist ./dist

# Create data directory for auth state
RUN mkdir -p /app/data

# Set environment variables
ENV NODE_ENV=production

# Add metadata
LABEL maintainer="cco.oul@gmail.com"
LABEL description="CC Reading List - AI-powered Notion reading list automation with Playwright"

# Start the application
CMD ["node", "dist/index.js"]
