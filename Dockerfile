ARG NODE_IMAGE=node:24.19.0-bookworm-slim

# Runtime packages must match the target even when Next.js builds on another CPU.
FROM ${NODE_IMAGE} AS runtime-deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@12.21.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@12.21.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY next.config.ts tsconfig.json postcss.config.mjs ./
COPY src ./src
COPY public ./public
COPY data ./data
COPY research/desk/substamp/station-cards.draft.json ./research/desk/substamp/
COPY scripts/db/quest-search-locations.json ./scripts/db/
RUN pnpm build

FROM ${NODE_IMAGE}
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 LINE_AGENT_OCR_LANG_PATH=/usr/share/tesseract-ocr/5/tessdata
ADD --chmod=0444 https://truststore.pki.rds.amazonaws.com/ap-northeast-2/ap-northeast-2-bundle.pem /usr/local/share/aws/rds-seoul.pem
RUN apt-get update \
    && apt-get install -y --no-install-recommends tesseract-ocr-kor tesseract-ocr-jpn \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /app/package.json /app/next.config.ts /app/tsconfig.json ./
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/data ./data
COPY --from=runtime-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
RUN chmod 0755 /usr/local/share/aws
USER node
RUN test -r /usr/local/share/aws/rds-seoul.pem
EXPOSE 3120
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0", "--port", "3120"]
