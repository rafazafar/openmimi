FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates chromium fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/* && install -d -o node -g node /data
WORKDIR /app/runner
COPY runner/package*.json ./
RUN npm ci --omit=dev
COPY shared/runner.ts /app/shared/runner.ts
COPY runner/google.ts runner/main.ts runner/audio.ts runner/discord.ts runner/meet.ts runner/probe.ts ./
ENV CHROMIUM=/usr/bin/chromium MEET_SLOTS=1
USER node
ENTRYPOINT ["node", "main.ts"]
