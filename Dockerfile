FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && npm install -g pnpm@10.17.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
RUN npm_config_nodedir=/usr/local pnpm --filter @flow-spaces/server... install --prod --frozen-lockfile

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=3110 FLOW_SPACES_DATA_DIR=/data
WORKDIR /app
COPY --from=deps /app/ ./
COPY packages/shared/dist packages/shared/dist
COPY packages/templates packages/templates
COPY apps/web/dist packages/server/web
WORKDIR /app/packages/server
COPY packages/server/dist dist
COPY --chown=node:node packages/server/public public
RUN mkdir /data ../logs && chown node:node /data ../logs
USER node
EXPOSE 3110
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3110/api/health').then(r=>process.exit(r.ok?0:1))"
CMD ["node", "dist/app.js"]
