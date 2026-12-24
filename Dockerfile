FROM node:22-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm rebuild better-sqlite3

COPY electron/storage ./electron/storage
COPY electron/services ./electron/services
COPY electron/p2p ./electron/p2p
COPY electron/network ./electron/network
COPY electron/workers ./electron/workers
COPY scripts/headless-node.cjs ./scripts/headless-node.cjs

ENV NODE_ENV=production
ENV ONICORD_DATA_DIR=/data
ENV ONICORD_NODE_NAME=Onicord-Node

VOLUME ["/data"]

CMD ["node", "scripts/headless-node.cjs"]
