FROM node:26-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:26-alpine
WORKDIR /app
# PORT is overridden by hosts such as Render; the server reads it at startup.
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
RUN mkdir -p /data
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY server ./server
COPY src/core ./src/core
# Persistent storage is mounted at /data by the platform (Render disk, docker -v).
EXPOSE 3000
CMD ["node", "server/index.ts"]
