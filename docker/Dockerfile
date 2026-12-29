# syntax=docker/dockerfile:1
# Node and Yarn are pinned here as in mise.toml; src/testing/repository.spec.ts compares them.
FROM node:26.15.1-trixie-slim AS dependencies
RUN npm install -g @yarnpkg/cli-dist@4.18.0
WORKDIR /app
COPY .yarnrc.yml package.json yarn.lock ./
RUN yarn workspaces focus --production

FROM node:26.15.1-trixie-slim
ENV NODE_ENV=production APP_HOST=0.0.0.0 STATE_DIR=/data
RUN install -d -o node -g node -m 700 /data
WORKDIR /app
COPY package.json ./
COPY --from=dependencies /app/node_modules ./node_modules
# No build: Node runs the TypeScript sources.
COPY src ./src
USER node
VOLUME /data
EXPOSE 8765
HEALTHCHECK --start-period=10s CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 8765}/health`).then(({ ok }) => process.exit(ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "src/main.ts"]
