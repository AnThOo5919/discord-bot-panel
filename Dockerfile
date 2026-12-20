FROM node:18-alpine

WORKDIR /app

# Installer Python et les dépendances pour Alpine Linux
RUN apk add --no-cache python3 py3-pip g++ make gcc cmake musl-dev curl ffmpeg \
    && rm -rf /var/cache/apk/* \
    && ln -s /usr/local/bin/python3 /usr/local/bin/python \
    && ln -s /usr/local/bin/python3 /usr/bin/python

# Installer les dépendances Node.js
COPY package*.json ./

# Télécharger le pré-build opus compilé au lieu de compiler depuis zéro
ENV NPM_CONFIG_LEGACY_BUNDLING=true
ENV PYTHON=/usr/local/bin/python3

RUN npm ci --only=production --no-optional \
    && rm -rf /app/node_modules/@discordjs/opus/prebuild

# Copier le reste du code source
COPY . .

# Lancer l'application
CMD ["node", "index.js"]
