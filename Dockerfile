# ZTP Pulse container. Build: docker build -t ztp-pulse:1.1.0 .
# Run:   docker run -d -p 8787:8787 -v pulse-data:/data -e PULSE_ADMIN_PASSWORD='choose-a-long-password' ztp-pulse:1.1.0
FROM node:22-alpine AS build
WORKDIR /src
COPY . .
RUN node build/bundle.js

FROM node:22-alpine
LABEL org.opencontainers.image.title="ZTP Pulse" \
      org.opencontainers.image.description="Read-only Zscaler OneAPI dashboards and NOC wallboards" \
      org.opencontainers.image.version="1.1.0"
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 PULSE_DATA_DIR=/data
WORKDIR /app
COPY --from=build /src/dist/ztp-pulse.js /app/ztp-pulse.js
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8787/api/status >/dev/null || exit 1
CMD ["node", "/app/ztp-pulse.js"]
