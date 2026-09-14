FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci
COPY tsconfig.base.json ./
COPY packages/core packages/core
COPY apps/web apps/web
RUN npm run build --workspace=@zero/core
# Same-origin deployment (see infra/Caddyfile): the edge Caddy serves this
# static build and proxies /v1/* to the api container on the same domain,
# so the browser never needs an absolute API URL.
ENV PUBLIC_API_BASE_URL=""
RUN npm run build --workspace=@zero/web

FROM caddy:2-alpine
COPY --from=build /repo/apps/web/build /srv/web
COPY apps/web/Caddyfile /etc/caddy/Caddyfile
EXPOSE 80
