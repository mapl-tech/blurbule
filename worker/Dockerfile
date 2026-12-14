# The video worker, for a Linux server. Built from the top of the project, so it can take the few site files it uses:
#   docker build -f worker/Dockerfile -t blurbule-video-worker .
# and run with its settings in a file kept on that server (worker/README.md lists them):
#   docker run -d --name blurbule-video-worker --restart unless-stopped --env-file /etc/blurbule/worker.env \
#     --stop-timeout 30 blurbule-video-worker
# worker/Dockerfile.dockerignore keeps everything else out of the build, .env and people's files included.
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    VIDEO_WORK_DIR=/work
WORKDIR /app

# Its own short list of packages (worker/package.json), not the whole site's. Installing ffmpeg-static fetches the
# ffmpeg the worker was tested with (H.264 and MP3 included), so nothing else needs installing.
COPY worker/package.json worker/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY worker/encode.ts worker/playlist.ts worker/video-worker.ts worker/
COPY src/lib/storage.ts src/lib/storage-keys.ts src/lib/video-limits.ts src/lib/supabase-ca.ts src/lib/

# A videos-in-progress folder of its own: an upload can be 4 GB, and what's made from it up to 500 MB more.
RUN mkdir -p /work && chown node:node /work
VOLUME /work
USER node

# Docker's stop sends SIGTERM: what's running goes back in the queue, and the worker ends within a few seconds.
CMD ["node", "--conditions=react-server", "--disable-warning=ExperimentalWarning", "worker/video-worker.ts"]
