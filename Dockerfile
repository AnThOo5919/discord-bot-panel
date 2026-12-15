FROM node:20-bookworm-slim
WORKDIR /app
# ffmpeg système : fiable pour convertir les sons/TTS en direct Discord
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
ENV FFMPEG_PATH=ffmpeg
COPY package*.json ./
RUN npm install --omit=dev --ignore-scripts && (npm rebuild @discordjs/opus || true)
COPY . .
RUN mkdir -p data
EXPOSE 3000
CMD ["node", "index.js"]
