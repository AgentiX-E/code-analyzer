#
# Code Analyzer — Multi-stage, Multi-architecture Docker Build
#
# Build:
#   docker buildx build --platform linux/amd64,linux/arm64 -t code-analyzer:latest .
#   docker buildx bake -f docker/docker-bake.hcl
#

# ── Global build args for cross-platform support ──────────────────────────────
ARG NODE_VERSION=22.23.4
ARG PNPM_VERSION=9.15.0

# **The base image is pinned by digest as well as by tag, and both live here so a bump is one edit.**
#
# A tag is a mutable pointer: `node:22.23.4-bookworm-slim` resolves to whatever the publisher last pushed under that
# name, so the image this file built on Tuesday and the one it builds on Friday can differ while nothing in the
# repository changed. The digest below is the manifest list for that tag - the multi-arch index, so `buildx
# --platform linux/amd64,linux/arm64` still resolves both architectures - and it is what `PinnedDependencies` reads.
#
# It is an `ARG` rather than a literal in the `FROM` line because the tag and the digest have to move together: a
# `NODE_VERSION` bump that left this behind would fail the build loudly, which is the correct outcome, but the two
# lines being adjacent is what makes the failure easy to read.
ARG NODE_IMAGE_DIGEST=sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d

# ─────────────────────────────────────────────────────────────────────────────
# Stage 0: Base — shared build foundation
# ─────────────────────────────────────────────────────────────────────────────
# glibc base (debian-slim) rather than alpine: the official tree-sitter grammars
# (javascript, typescript, python, …) ship glibc prebuilt binaries, so they install
# without compiling. On musl/alpine they have no prebuilds and every grammar must be
# compiled from source — tens of minutes, and even worse under arm64 QEMU.
FROM node:${NODE_VERSION}-bookworm-slim@${NODE_IMAGE_DIGEST} AS base
ARG PNPM_VERSION
RUN corepack enable && corepack prepare pnpm@${PNPM_VERSION} --activate
# Native toolchain for node-gyp: `tree-sitter-toml` (prod dep of @code-analyzer/analyzer)
# ships a NAN binding with no prebuilt binaries, so it must compile C++ on install.
RUN apt-get update && apt-get install -y --no-install-recommends build-essential python3 && rm -rf /var/lib/apt/lists/*

# Seed the shared node-gyp header cache in one serialized step.
#
# node-gyp takes no cross-process lock on its devdir (~/.cache/node-gyp/<version>).
# `pnpm install` builds native dependencies concurrently, and tree-sitter-toml,
# tree-sitter-yaml and the tree-sitter core all run `node-gyp rebuild` against the same
# Node version, so each one downloads and unpacks the identical headers tarball into
# that shared directory. When two unpacks overlap, whichever compiler reads a header
# mid-write sees a truncated file and the build dies with nonsense C++ diagnostics
# (e.g. "unterminated #ifndef" inside v8-callbacks.h). Installing the headers here,
# before any of that parallelism exists, makes every later node-gyp invocation take its
# "already installed" fast path and removes the race entirely.
#
# node-gyp is pinned to the exact version pnpm bundles so that the install marker the
# bundled node-gyp looks for matches the one written here.
# **The one-line installer becomes a verified one.** `npm install -g node-gyp@10.2.0` names a version and trusts the
# registry to serve the same bytes under it; the script copied on the line above fetches the version document, checks the
# tarball against the published integrity, and installs from the file it checked.
COPY scripts/install-pinned.mjs /opt/install-pinned.mjs
RUN node /opt/install-pinned.mjs node-gyp@10.2.0 && node-gyp install
WORKDIR /app

# ─────────────────────────────────────────────────────────────────────────────
# Stage 1: Builder — install deps, compile TypeScript, run tests
# ─────────────────────────────────────────────────────────────────────────────
FROM base AS builder

# Copy workspace root configs first for optimal layer caching
COPY pnpm-workspace.yaml pnpm-lock.yaml .pnpmfile.cjs ./
# **`.npmrc` travels with the manifests, and its absence was an unexplained flake.** The repository states
# `onnxruntime-node-install=skip` there so the ONNX runtime's postinstall does not fetch CUDA and TensorRT providers from
# a Microsoft feed CI cannot rely on - the CPU binaries are already in the npm package and no runner has a GPU. That file
# was never copied, so the setting never reached the image: every build downloaded the providers anyway, and two of them
# lost the race on the same commit - the `mcp-server` image finished and the `cli` image died with `ETIMEDOUT
# 150.171.109.73:443`. **A gate that passes or fails on a vendor feed is not measuring this repository**, so the file is
# copied before the install rather than the build being retried.
COPY .npmrc* ./
# `pnpm.patchedDependencies` names patches/nan@2.30.0.patch, and a frozen install hashes that file
# before it resolves the graph: the patch directory travels with the lockfile.
COPY patches ./patches
COPY package.json tsconfig.base.json turbo.json ./

# Copy ALL package manifests in a single layer (consolidated)
# Using a wildcard pattern avoids individual COPY commands for each package
COPY packages/core/package.json           packages/core/
COPY packages/shared/package.json         packages/shared/
COPY packages/infra/package.json          packages/infra/
COPY packages/analyzer/package.json       packages/analyzer/
COPY packages/intelligence/package.json   packages/intelligence/
COPY packages/mcp/package.json            packages/mcp/
COPY packages/server/package.json         packages/server/
COPY packages/cli/package.json            packages/cli/
COPY packages/vscode/package.json         packages/vscode/
COPY packages/web/package.json            packages/web/
COPY packages/verify/package.json         packages/verify/

# Install ALL dependencies (dev deps needed for build)
RUN pnpm install --frozen-lockfile

# Copy full source tree
COPY . .

# Build all packages (no filter: turbo builds every workspace with a `build` task)
RUN pnpm turbo build

# ── Security scanning stage marker (integrate in CI) ─────────────────────────
# Tools to consider adding to CI pipeline:
#   - Trivy:    docker run --rm -v /var/run/docker.sock:/var/run/docker.sock aquasec/trivy image code-analyzer:latest
#   - Grype:    grype code-analyzer:latest
#   - Snyk:     snyk container test code-analyzer:latest
#   - Dockle:   dockle code-analyzer:latest
#   - Hadolint: hadolint Dockerfile
# All base images are scanned daily by Docker Official Images maintainers.

# ─────────────────────────────────────────────────────────────────────────────
# Stage 2: Runner (MCP Server) — minimal production image
# ─────────────────────────────────────────────────────────────────────────────
# Inherits `base` for the C++ toolchain and the pre-seeded node-gyp header cache: the
# production install below recompiles tree-sitter-toml's NAN binding and needs both.
FROM base AS runner

# ── OCI labels (image.created set via --label in CI) ─────────────────────────
LABEL org.opencontainers.image.title="Code Analyzer"
LABEL org.opencontainers.image.description="World-class layered code intelligence platform — MCP server, VS Code extension, and CLI"
LABEL org.opencontainers.image.version="0.1.0"
LABEL org.opencontainers.image.authors="Lambertyan"
LABEL org.opencontainers.image.licenses="MIT"
LABEL org.opencontainers.image.source="https://github.com/Lambertyan/code-analyzer"
LABEL org.opencontainers.image.documentation="https://github.com/Lambertyan/code-analyzer#readme"
# In CI, add: --label "org.opencontainers.image.created=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
# Add: --label "org.opencontainers.image.revision=$GITHUB_SHA"

ENV NODE_ENV=production

# Create non-root user (fixed UID/GID for host volume compatibility)
RUN groupadd -g 1001 code-analyzer && \
    useradd -u 1001 -g code-analyzer -m -s /bin/sh code-analyzer

WORKDIR /app

# Copy workspace root
COPY --from=builder /app/pnpm-workspace.yaml /app/pnpm-lock.yaml /app/.pnpmfile.cjs /app/.npmrc ./
COPY --from=builder /app/patches /app/patches
COPY --from=builder /app/package.json /app/turbo.json ./

# Copy built packages — consolidated into fewer layers using glob-like patterns
# Package: core
COPY --from=builder /app/packages/core/package.json /app/packages/core/
COPY --from=builder /app/packages/core/dist/         /app/packages/core/dist/

# Package: shared
COPY --from=builder /app/packages/shared/package.json /app/packages/shared/
COPY --from=builder /app/packages/shared/dist/         /app/packages/shared/dist/

# Package: infra
COPY --from=builder /app/packages/infra/package.json /app/packages/infra/
COPY --from=builder /app/packages/infra/dist/         /app/packages/infra/dist/

# Package: analyzer
COPY --from=builder /app/packages/analyzer/package.json /app/packages/analyzer/
COPY --from=builder /app/packages/analyzer/dist/         /app/packages/analyzer/dist/

# Package: intelligence
COPY --from=builder /app/packages/intelligence/package.json /app/packages/intelligence/
COPY --from=builder /app/packages/intelligence/dist/         /app/packages/intelligence/dist/

# Package: mcp
COPY --from=builder /app/packages/mcp/package.json /app/packages/mcp/
COPY --from=builder /app/packages/mcp/dist/         /app/packages/mcp/dist/

# Package: server
COPY --from=builder /app/packages/server/package.json /app/packages/server/
COPY --from=builder /app/packages/server/dist/         /app/packages/server/dist/

# Install production-only dependencies
RUN pnpm install --frozen-lockfile --prod

# Pre-create data directories with correct ownership
RUN mkdir -p /app/data/graph /tmp/code-analyzer && \
    chown -R code-analyzer:code-analyzer /app/data /tmp/code-analyzer

# Drop to non-root user
USER code-analyzer

# Expose MCP HTTP transport port
EXPOSE 3000

# Health check — verify the MCP server is alive
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://localhost:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Default: run the MCP server
CMD ["node", "packages/mcp/dist/start.js"]

# ─────────────────────────────────────────────────────────────────────────────
# Stage 3: CLI — standalone CLI binary image
# ─────────────────────────────────────────────────────────────────────────────
# Inherits `base` for the C++ toolchain and the pre-seeded node-gyp header cache, for
# the same reason as `runner`: the production install recompiles tree-sitter-toml.
FROM base AS cli

LABEL org.opencontainers.image.title="Code Analyzer CLI"
LABEL org.opencontainers.image.description="Code Analyzer command-line interface"
LABEL org.opencontainers.image.version="0.1.0"
LABEL org.opencontainers.image.authors="Lambertyan"
LABEL org.opencontainers.image.licenses="MIT"

ENV NODE_ENV=production

RUN groupadd -g 1001 cli && \
    useradd -u 1001 -g cli -m -s /bin/sh cli

WORKDIR /app

COPY --from=builder /app/pnpm-workspace.yaml /app/pnpm-lock.yaml /app/.pnpmfile.cjs /app/.npmrc ./
COPY --from=builder /app/patches /app/patches
COPY --from=builder /app/package.json /app/turbo.json ./

# CLI only needs core + shared + infra + analyzer + intelligence + CLI
COPY --from=builder /app/packages/core/package.json         /app/packages/core/
COPY --from=builder /app/packages/core/dist/                 /app/packages/core/dist/
COPY --from=builder /app/packages/shared/package.json       /app/packages/shared/
COPY --from=builder /app/packages/shared/dist/               /app/packages/shared/dist/
COPY --from=builder /app/packages/infra/package.json        /app/packages/infra/
COPY --from=builder /app/packages/infra/dist/                /app/packages/infra/dist/
COPY --from=builder /app/packages/analyzer/package.json     /app/packages/analyzer/
COPY --from=builder /app/packages/analyzer/dist/             /app/packages/analyzer/dist/
COPY --from=builder /app/packages/intelligence/package.json /app/packages/intelligence/
COPY --from=builder /app/packages/intelligence/dist/         /app/packages/intelligence/dist/
COPY --from=builder /app/packages/cli/package.json          /app/packages/cli/
COPY --from=builder /app/packages/cli/dist/                  /app/packages/cli/dist/
# Package: verify (the CLI `formal view`/`from-chart` commands import @code-analyzer/verify)
COPY --from=builder /app/packages/verify/package.json        /app/packages/verify/
COPY --from=builder /app/packages/verify/dist/                /app/packages/verify/dist/

RUN pnpm install --frozen-lockfile --prod
RUN mkdir -p /workspace && chown -R cli:cli /app /workspace

USER cli

ENTRYPOINT ["node", "packages/cli/dist/index.js"]
CMD ["--help"]

# ─────────────────────────────────────────────────────────────────────────────
# Stage 4: VS Code Extension — build the .vsix for publishing
# ─────────────────────────────────────────────────────────────────────────────
FROM base AS vscode-builder

# Copy workspace root
COPY pnpm-workspace.yaml pnpm-lock.yaml .pnpmfile.cjs ./
# **`.npmrc` travels with the manifests, and its absence was an unexplained flake.** The repository states
# `onnxruntime-node-install=skip` there so the ONNX runtime's postinstall does not fetch CUDA and TensorRT providers from
# a Microsoft feed CI cannot rely on - the CPU binaries are already in the npm package and no runner has a GPU. That file
# was never copied, so the setting never reached the image: every build downloaded the providers anyway, and two of them
# lost the race on the same commit - the `mcp-server` image finished and the `cli` image died with `ETIMEDOUT
# 150.171.109.73:443`. **A gate that passes or fails on a vendor feed is not measuring this repository**, so the file is
# copied before the install rather than the build being retried.
COPY .npmrc* ./
# `pnpm.patchedDependencies` names patches/nan@2.30.0.patch, and a frozen install hashes that file
# before it resolves the graph: the patch directory travels with the lockfile.
COPY patches ./patches
COPY package.json tsconfig.base.json turbo.json ./
COPY packages/ /app/packages/

# Install deps and build
RUN pnpm install --frozen-lockfile
RUN pnpm turbo build --filter=code-analyzer

# Install vsce for packaging
RUN pnpm add -g @vscode/vsce

WORKDIR /app/packages/vscode

# Package into a .vsix file
RUN pnpm exec vsce package --out /app/dist/code-analyzer.vsix

# The resulting /app/dist/code-analyzer.vsix can be extracted by CI
# for publishing to VS Code Marketplace
