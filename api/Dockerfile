FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY app.mjs main.mjs rate-limit-store.mjs cloud-routes.mjs cloud-store.mjs cloud-intelligence.mjs assistant.mjs ag-ui.mjs market.mjs worker-request.mjs ./
USER node
CMD ["node", "main.mjs"]
