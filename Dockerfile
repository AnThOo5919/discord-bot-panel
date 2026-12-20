FROM node:18

WORKDIR /app

# Installer Python, compiler et les dépendances (image Debian/Ubuntu standard)
RUN apt-get update && apt-get install -y \
    python3 \
    python3-pip \
    g++ \
    make \
    gcc \
    cmake \
    curl \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/*

# Installer les dépendances Node.js
COPY package*.json ./

# Forcer node-gyp à utiliser Python explicitement
ENV NPM_CONFIG_LEGACY_BUNDLING=true
ENV PYTHON=/usr/bin/python3
ENV NODE_GYP_PYTHON="/usr/bin/python3"

RUN npm install --omit=dev --only=production --python="/usr/bin/python3" \
    && rm -rf /app/node_modules/@discordjs/opus/prebuild

# Copier le reste du code source
COPY . .

# Lancer l'application (pointe vers src/index.js qui charge le bot et Express)
CMD ["node", "src/index.js"]
