FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/logger/package.json packages/logger/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/logger/package.json packages/logger/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --workspace @logkestrel/api --workspace @logkestrel/shared && npm cache clean --force
COPY packages/shared packages/shared
COPY apps/api apps/api
COPY --from=build /app/apps/web/dist apps/web/dist
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s CMD wget -qO- http://127.0.0.1:4000/readyz || exit 1
# Node runs the TypeScript sources directly by stripping the types, so there is no server build step.
CMD ["node", "apps/api/src/server.ts"]
