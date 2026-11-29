FROM node:24.19.0-bookworm-slim
WORKDIR /app
COPY --chown=node:node services/voice-bridge/bridge.mjs services/voice-bridge/ws-server.mjs ./
COPY --chown=node:node scripts/ansim/monitor.mjs ./scripts/ansim/
COPY --chown=node:node src/modules/ansim/branding.json ./src/modules/ansim/
USER node
EXPOSE 8787
CMD ["node", "bridge.mjs"]
