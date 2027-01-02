FROM node:26.15.1-alpine3.24 AS dependencies

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM dependencies AS build

COPY . .
RUN npm run build

FROM node:26.15.1-alpine3.24

WORKDIR /app
ENV HOSTNAME=0.0.0.0
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --chown=node:node server ./server
COPY --chown=node:node lib/dates.ts lib/old-names.ts ./lib/
USER node
EXPOSE 3000
CMD ["node", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "--import", "./server/start.ts", "server.js"]
