FROM node:20-alpine

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3001

RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001

COPY ./package.json ./package-lock.json ./

RUN npm ci --omit=dev && npm cache clean --force

COPY --chown=nodejs:nodejs ./server.js ./
COPY --chown=nodejs:nodejs ./src ./src

EXPOSE 3001

USER nodejs

CMD ["node", "server.js"]
