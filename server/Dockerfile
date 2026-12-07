FROM node:22-alpine

# ffmpeg for live transcoding; VAAPI drivers for Intel (Quick Sync) and AMD GPUs.
RUN apk add --no-cache ffmpeg tini su-exec \
 && (apk add --no-cache intel-media-driver libva-intel-driver || true) \
 && (apk add --no-cache mesa-va-gallium || true)

WORKDIR /app
COPY server.js entrypoint.sh ./
COPY web ./web
RUN sed -i 's/\r$//' entrypoint.sh && chmod +x entrypoint.sh

ENV PORT=8787 CONFIG_DIR=/config MEDIA_DIRS=/media WORK_DIR=/tmp/heimkino NODE_ENV=production PUID=99 PGID=100
VOLUME ["/config"]
EXPOSE 8787
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8787/health || exit 1
ENTRYPOINT ["/sbin/tini", "--", "/app/entrypoint.sh"]
CMD ["node", "/app/server.js"]
