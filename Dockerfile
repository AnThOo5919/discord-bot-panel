FROM node:18-alpine3.18

WORKDIR /app

# Installer les dépendances Node.js
COPY package*.json ./
RUN npm ci --only=production

# Copier le reste du code source
COPY . .

# Lancer l'application
CMD ["node", "index.js"]
