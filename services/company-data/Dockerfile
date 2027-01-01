# syntax=docker/dockerfile:1
# Build context is the repo ROOT (needs packages/ + workspace lockfile):
#   docker build -f services/company-data/Dockerfile -t startova-company-data .
#
# Ingestion stays off unless COMPANY_DATA_INGESTION_ENABLED=true. The compose
# service is further gated behind the `company-data` profile so a stack that
# does not ingest filings does not run this container at all.

FROM node:20-bookworm-slim AS build
WORKDIR /repo
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY . .
RUN npm ci
RUN npx prisma generate --schema packages/database/prisma/schema.prisma
RUN npm run build -w @startova/company-data

FROM node:20-bookworm-slim AS runtime
WORKDIR /repo/services/company-data
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV COMPANY_DATA_PORT=4030
COPY --from=build /repo/node_modules /repo/node_modules
COPY --from=build /repo/packages /repo/packages
COPY --from=build /repo/services/company-data/dist ./dist
COPY --from=build /repo/services/company-data/package.json ./package.json

RUN chown -R node:node /repo/services/company-data
USER node

EXPOSE 4030
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.COMPANY_DATA_PORT||4030)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/main.js"]
