# Discord Bot Panel

Bot Discord avec panneau web de gestion (dashboard OAuth2)

## 🚀 Déploiement sur Render

### Étape 1 : Créer un service sur Render

1. Va sur [Render Dashboard](https://dashboard.render.com)
2. Clique sur **"New +"** → **"Web Service"**
3. **Repository**: Choisis `AnThOo5919/discord-bot-panel`
4. **Branch**: `main`
5. **Root Directory**: (vide - root)
6. **Runtime**: Docker
7. **Build Command**: (vide - utilise le Dockerfile)
8. **Start Command**: `node index.js`
9. **Environment Variables**: Configure ces variables dans Render Dashboard > Settings > Environment :

| Variable | Valeur | Où trouver |
|----------|--------|------------|
| DISCORD_TOKEN | [TON TOKEN] | Discord Developer Portal > Bot |
| CLIENT_ID | [TON ID] | Discord Developer Portal > General |
| CLIENT_SECRET | [TON SECRET] | Discord Developer Portal > OAuth2 |
| OWNER_ID | [TON USER ID] | Clic droit sur ton profil Discord |
| SESSION_SECRET | Une phrase aléatoire sécurisée | Génère avec : `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| PUBLIC_URL | https://ton-bot.onrender.com | Sera créé après premier déploiement |

### Étape 2 : Variables d'environnement

Configure ces variables dans Render Dashboard avant de démarrer le bot :

- `DISCORD_TOKEN`: Token de ton bot Discord
- `CLIENT_ID`: ID de ton application Discord  
- `CLIENT_SECRET`: Secret OAuth2 de ton application
- `OWNER_ID`: Ton utilisateur ID Discord (admin)
- `SESSION_SECRET`: Secret pour les sessions (génère un hash hexadécimal)
- `PUBLIC_URL`: URL complète de ton service Render (ex: https://ton-bot.onrender.com/dashboard)

### Étape 3 : Déploiement automatique

Une fois poussé sur GitHub, Render détectera automatiquement le changement et déploiera le bot. Vérifie `https://discord-bot-panel-x3jq.onrender.com/dashboard` pour la mise à jour !

## 🎮 Commandes disponibles

- `/retired` - Retire les rôles spécifiés (IDs: 1582776452644995163, 1068346046164085268, etc.)

*Commit refresh for Render deployment*
- Et d'autres commandes...

## 📁 Structure du projet

```
src/
└── bot.js       # Fichier principal du bot Discord
render.yaml      # Configuration Docker pour Render
Dockerfile       # Image Docker pour le déploiement
```

## 🔧 Installation locale

1. Clone le dépôt : `git clone https://github.com/AnThOo5919/discord-bot-panel.git`
2. Installe les dépendances : `npm install`
3. Lance le bot : `node src/bot.js` (ou utilise `install.bat`)

## 📝 License

© AnThOo5919 - Tous droits réservés
