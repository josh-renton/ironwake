FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.js ./
COPY public ./public
COPY shared ./shared
COPY src ./src
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=5173
COPY package.json server.js ./
COPY shared ./shared
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules/ws ./node_modules/ws
USER node
EXPOSE 5173
CMD ["npm", "start"]
