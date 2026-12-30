FROM node:20-bookworm-slim

# Install Python 3 (stdlib-only embedded optimizer) plus OpenSSL/CA certs for Prisma & Neon SSL
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Node dependencies first for better layer caching
COPY package*.json ./
RUN npm ci

# Copy backend source, Prisma schema/migrations, and embedded Python optimizer
COPY . .

# Verify embedded Python optimizer works in the container
RUN python3 optimizer/cli.py --health

# Generate Prisma client (uses a placeholder URL at build time; real DATABASE_URL is injected at runtime)
# and compile TypeScript (also copy Prisma native query engine into dist/generated/prisma)
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" npx prisma generate \
  && npm run build \
  && cp generated/prisma/*.node dist/generated/prisma/ 2>/dev/null || true \
  && mkdir -p uploads

ENV NODE_ENV=production
EXPOSE 3000

# Apply pending Prisma migrations against Neon/PostgreSQL, then start Express
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/src/server.js"]
