# syntax=docker/dockerfile:1
# Build context is the repo ROOT:
#   docker build -f services/startova-ai/Dockerfile -t startova-startova-ai .
# The conversation brain depends on @startova/ai-core, so that workspace is
# built first and its dist/ shipped alongside (npm workspace symlinks resolve
# into packages/).

FROM node:20-bookworm-slim AS build
WORKDIR /repo
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY . .
# Agent definitions live outside the public repository (see README). A build
# from a plain clone has none of them, so create the folder empty: the image
# still builds, and /health fails until the private definitions are mounted
# or copied in. That failure is deliberate — a planner with no roster must
# not look healthy.
RUN mkdir -p agents/startova-ai
RUN npm ci
RUN npm run build -w @startova/ai-core -w @startova/startova-ai

FROM node:20-bookworm-slim AS runtime
WORKDIR /repo/services/startova-ai
# tini so SIGTERM reaches Node as PID 1 — see services/api/Dockerfile.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
# Bind all interfaces inside the container (overrides the 127.0.0.1 dev default).
ENV HOST=0.0.0.0
ENV STARTOVA_AI_PORT=4020
COPY --from=build /repo/node_modules /repo/node_modules
COPY --from=build /repo/packages /repo/packages
COPY --from=build /repo/services/startova-ai/dist ./dist
COPY --from=build /repo/services/startova-ai/package.json ./package.json
# loadDefinitions() resolves ../../../../agents from dist/, which is /repo/agents.
COPY --from=build /repo/agents /repo/agents

# Unprivileged runtime user — see services/api/Dockerfile.
RUN chown -R node:node /repo/services/startova-ai /repo/agents
USER node

EXPOSE 4020
# /health returns 503 when definitions.json is missing, so a container with
# no roster is reported unhealthy rather than "up, planner silent".
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.STARTOVA_AI_PORT||4020)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/main.js"]
