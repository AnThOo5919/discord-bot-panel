FROM node:18-alpine

WORKDIR /app

# Installer Python, compiler et les dépendances pour Alpine Linux
RUN apk add --no-cache python g++ make gcc cmake musl-dev curl ffmpeg \
    && rm -rf /var/cache/apk/*

# Installer les dépendances Node.js
COPY package*.json ./

# Forcer node-gyp à utiliser Python explicitement
ENV NPM_CONFIG_LEGACY_BUNDLING=true
ENV PYTHON=/usr/bin/python3
ENV NODE_GYP_PYTHON="/usr/bin/python3"

RUN npm ci --only=production --python="/usr/bin/python3" \
    && rm -rf /app/node_modules/@discordjs/opus/prebuild

# Copier le reste du code source
COPY . .

# Lancer l'application
CMD ["node", "index.js"]
