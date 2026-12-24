# RankPilot AI backend (Express + SQLite). Build from the server/ folder:  docker build -t rankpilot-api .
# Needs Node 22.13+ (the built-in node:sqlite module).
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    TRUST_PROXY=1

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .

# /data is where the persistent volume must be mounted. DB_PATH is deliberately NOT set here:
# you set it (DB_PATH=/data/rankpilot.db) together with the volume, and the server refuses to
# start in production without it, so user data can never silently land on the temporary filesystem.
RUN mkdir -p /data && chown -R node:node /data /app
USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--no-warnings", "index.js"]
