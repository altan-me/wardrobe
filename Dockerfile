# syntax=docker/dockerfile:1

# Stage 1: Build the React frontend into static dist/ assets.
FROM oven/bun:1-slim AS web-build
WORKDIR /build
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY vite.config.mjs index.html ./
COPY public ./public
COPY scripts ./scripts
COPY src ./src
RUN bun run build

# Stage 2: Install ONLY sharp (plus its small deps and prebuilt native binary) using the exact pinned version.
FROM oven/bun:1-slim AS prod-deps
WORKDIR /src
COPY package.json ./
RUN bun -e 'const fs=require("node:fs");const version=JSON.parse(fs.readFileSync("package.json","utf8")).dependencies.sharp;fs.mkdirSync("/prod",{recursive:true});fs.writeFileSync("/prod/package.json",JSON.stringify({name:"wardrobe-runtime",version:"1.0.0",private:true,dependencies:{sharp:version}}));' \
  && cd /prod && bun install --production \
  && install -d -o 65532 -g 65532 /prod/data

# Stage 3: Ultra-minimal distroless runtime — the Bun binary (only needs libc/libm, all present here)
# copied into the distroless Node base, whose libstdc++ the sharp native binding requires.
# Non-root (UID 65532), no shell.
FROM gcr.io/distroless/nodejs26-debian13:nonroot
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0
COPY --from=prod-deps /usr/local/bin/bun /usr/local/bin/bun

COPY --from=prod-deps --chown=65532:65532 /prod/node_modules ./node_modules
COPY --from=prod-deps --chown=65532:65532 /prod/data ./data
COPY --from=web-build --chown=65532:65532 /build/dist ./dist
COPY --chown=65532:65532 server.mjs ./
COPY --chown=65532:65532 scripts/auth.mjs scripts/chroma.mjs scripts/import-job-api.mjs scripts/mistral-api.mjs scripts/openai-image.mjs scripts/gemini-image.mjs ./scripts/

USER nonroot
EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/bun"]
CMD ["server.mjs"]
