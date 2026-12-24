FROM node:22-alpine
ENV COREPACK_HOME=/usr/local/share/corepack
RUN corepack enable && corepack prepare pnpm@latest --activate
WORKDIR /app
ENV CI=true

COPY pnpm-workspace.yaml pnpm-lock.yaml* ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/crypto/package.json ./packages/crypto/
COPY apps/web/package.json ./apps/web/
RUN pnpm install --frozen-lockfile

COPY . .
RUN chown -R node:node /app
USER node
EXPOSE 5173
CMD ["pnpm", "--filter", "@sealdrop/web", "dev", "--host"]
