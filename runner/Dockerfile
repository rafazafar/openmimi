FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates chromium fonts-noto-cjk xvfb xauth xdotool \
    && rm -rf /var/lib/apt/lists/* && install -d -o node -g node /data
RUN mkdir -p /etc/chromium/policies/managed && printf '%s\n' \
  '{"AllowFileSelectionDialogs":false,"PasswordManagerEnabled":false,"BrowserSignin":0,"DownloadRestrictions":3,"URLBlocklist":["*"],"URLAllowlist":["https://accounts.google.com","https://meet.google.com","https://apps.google.com/meet/","https://workspace.google.com","https://accounts.google.co.jp","https://myaccount.google.com","https://www.google.com/accounts/","https://www.google.com/sorry/","https://accounts.youtube.com","https://gds.google.com","https://consent.google.com","https://accounts.google.com.my","https://accounts.google.com.sg"]}' \
  > /etc/chromium/policies/managed/runner.json
WORKDIR /app/runner
COPY runner/package*.json ./
# The runner uses Node directly. Keep npm and its archive tools out of the runtime filesystem.
RUN npm ci --omit=dev && npm uninstall --global npm
COPY shared/runner.ts /app/shared/runner.ts
COPY runner/desktop.ts runner/google.ts runner/main.ts runner/audio.ts runner/discord.ts runner/meet.ts runner/probe.ts ./
ENV CHROMIUM=/usr/bin/chromium MEET_SLOTS=1
USER node
ENTRYPOINT ["node", "main.ts"]
