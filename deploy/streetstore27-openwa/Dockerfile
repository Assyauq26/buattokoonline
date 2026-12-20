FROM node:24-bookworm-slim
ENV NODE_ENV=production PUPPETEER_SKIP_DOWNLOAD=true CHROME_PATH=/usr/bin/chromium
RUN apt-get update && apt-get install -y --no-install-recommends chromium ca-certificates fonts-liberation zstd \
    && rm -rf /var/lib/apt/lists/* \
    && test -x /usr/lib/chromium/chromium && chromium --version
WORKDIR /service
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY *.mjs ./
RUN mkdir /data && chown node:node /data
USER node
RUN zstd --version && node --input-type=module -e "await import('@open-wa/wa-automate'); await import('@open-wa/driver-puppeteer'); console.log('OpenWA SDK import OK')"
WORKDIR /data
EXPOSE 8091
CMD ["node", "/service/server.mjs"]
