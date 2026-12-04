FROM node:24-bookworm AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3001 \
    CHROME_PATH=/usr/bin/chromium
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /app/data /app/workspace/copilot && chown -R node:node /app/data /app/workspace
USER node
EXPOSE 3001
CMD ["node", "server.js"]
