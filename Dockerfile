FROM node:24-alpine
# python3 runs the catalog crawler for auto-refresh
RUN apk add --no-cache python3
WORKDIR /app
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0 DB_PATH=/app/db/app.db
COPY package.json server.js ./
COPY public ./public
COPY data ./data
COPY data ./data-seed
COPY update-catalog.py index-episodes.py ./
RUN mkdir -p /app/db && chown -R node:node /app
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD wget -qO- http://127.0.0.1:8080/health >/dev/null || exit 1
CMD ["node", "server.js"]
