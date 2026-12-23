# VIGIA API - zero-dependency Node 24 (node:sqlite built in)
FROM node:24-alpine
WORKDIR /srv
COPY server ./server
COPY app/src/lib ./app/src/lib
RUN cd server && npm install --omit=dev --no-audit --no-fund && npm cache clean --force \
 && mkdir -p /data && chown -R node:node /data
ENV PORT=8787 VIGIA_DB=/data/vigia.sqlite VIGIA_SECURE_COOKIES=1
VOLUME ["/data"]
EXPOSE 8787
USER node
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8787/api/health || exit 1
CMD ["node", "server/server.mjs"]
