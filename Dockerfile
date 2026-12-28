# syntax=docker/dockerfile:1

# Stage 1: Build the React frontend into static dist/ assets.
FROM node:26-trixie-slim AS web-build
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY vite.config.mjs index.html ./
COPY public ./public
COPY scripts ./scripts
COPY src ./src
RUN npm run build

# Stage 2: Install ONLY sharp (plus its small deps and prebuilt native binary) using the lockfile version.
FROM node:26-trixie-slim AS prod-deps
WORKDIR /src
COPY package.json package-lock.json ./
RUN node -e 'const fs=require("node:fs");const version=JSON.parse(fs.readFileSync("package-lock.json","utf8")).packages["node_modules/sharp"].version;fs.mkdirSync("/prod",{recursive:true});fs.writeFileSync("/prod/package.json",JSON.stringify({name:"wardrobe-runtime",version:"1.0.0",private:true,dependencies:{sharp:version}}));' \
  && cd /prod && npm install --omit=dev --no-audit --no-fund \
  && install -d -o 65532 -g 65532 /prod/data

# Stage 3: Ultra-minimal distroless runtime — Node 26 LTS on Debian 13, non-root (UID 65532), no shell, no npm.
FROM gcr.io/distroless/nodejs26-debian13:nonroot
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0

COPY --from=prod-deps --chown=65532:65532 /prod/node_modules ./node_modules
COPY --from=prod-deps --chown=65532:65532 /prod/data ./data
COPY --from=web-build --chown=65532:65532 /build/dist ./dist
COPY --chown=65532:65532 server.mjs ./
COPY --chown=65532:65532 scripts/auth.mjs scripts/chroma.mjs scripts/import-job-api.mjs scripts/mistral-api.mjs scripts/openai-image.mjs scripts/gemini-image.mjs ./scripts/

EXPOSE 3000
CMD ["server.mjs"]
