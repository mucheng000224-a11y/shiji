FROM node:24-bookworm-slim AS builder
WORKDIR /app
RUN npm install --global pnpm@11.25.0
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY public ./public
COPY shared ./shared
COPY scripts ./scripts
RUN node scripts/build-web.mjs
RUN pnpm prune --prod --ignore-scripts

FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3417 DATA_DIR=/app/data
WORKDIR /app
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY package.json ./
COPY src ./src
COPY shared ./shared
RUN chmod -R a+rX /app/src /app/shared /app/dist /app/node_modules \
    && chmod a+r /app/package.json \
    && mkdir -p /app/data && chown -R node:node /app/data
USER node
EXPOSE 3417
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3417/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.mjs"]
