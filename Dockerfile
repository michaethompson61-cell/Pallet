FROM node:22-bookworm-slim

ENV NODE_ENV=production
# Photo resizing, file reads and password hashing share one thread pool; a larger pool keeps them from queueing behind each other.
ENV UV_THREADPOOL_SIZE=8
WORKDIR /app

# Dependencies first so Docker can cache this layer.
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev

COPY . .

# The SQLite database lives in /app/storage. Mount a volume here.
RUN mkdir -p storage && chown -R node:node /app/storage
VOLUME ["/app/storage"]

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
