FROM node:18-slim

WORKDIR /app

# Installer Python et les dépendances nécessaires pour compiler les modules natifs
RUN apt-get update && apt-get install -y python3 python3-pip g++ make gcc libc6-dev curl ffmpeg \
    && rm -rf /var/lib/apt/lists/*

# Installer les dépendances Node.js
COPY package*.json ./

# Télécharger le pré-build opus compilé au lieu de compiler depuis zéro
ENV NPM_CONFIG_LEGACY_BUNDLING=true

RUN npm ci --only=production --no-optional \
    && rm -rf /app/node_modules/@discordjs/opus/prebuild

# Copier le reste du code source
COPY . .

# Lancer l'application
CMD ["node", "index.js"]
