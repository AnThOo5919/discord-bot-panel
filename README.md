# 🤖 Discord Bot Panel - avec Dashboard Web

**[Voir la démo](https://app.discord-bot-panel.onrender.com)**  
🎵 Musique • 📊 Statistiques • 🔐 Authentification OAuth2 Discord • 🎫 Tickets Privés

## 🚀 Démarrage Rapide

### 1️⃣ Clonez le repo
```bash
git clone https://github.com/AnThOo5919/discord-bot-panel.git
cd discord-bot-panel
```

### 2️⃣ Installez les dépendances
```bash
npm install
```

### 3️⃣ Configurez les variables d'environnement (.env)
**⚠️ IMPORTANT : Pour WispByte ou Render, utilisez `.env` (déjà pré-configuré)**  
**Pour le démarrage local : copiez `.env.example` en `.env` et remplissez les valeurs Discord :**

```bash
cp .env.example .env
# Remplissez DISCORD_TOKEN, CLIENT_SECRET, OWNER_ID dans .env
```

**Variables requises :**
- `DISCORD_TOKEN` - Token du bot Discord (Developer Portal) ⚠️ OBLIGATOIRE !
- `CLIENT_SECRET` - Secret de l'application OAuth2 ⚠️ OBLIGATOIRE !
- `OWNER_ID` - Ton ID Discord
- `PUBLIC_URL` - URL de ton instance (pour les liens OAuth2)
- `SESSION_SECRET` - Secret sécurisé minimum 32 caractères

### 4️⃣ Lancement local
```bash
npm start
# Ou pour development avec auto-restart : npm run dev
```

### 5️⃣ Déploiement sur WispByte (recommandé) ou Render
Voir [DEPLOYMENT.md](./DEPLOYMENT.md) pour les instructions complètes ! 🚀

**WispByte gratuit et hébergé en Roumanie depuis 2023 :** https://wispbyte.com

### 4️⃣ Lancement local
```bash
npm start
# Ou docker build -t discord-bot . && docker run -p 3000:10000 discord-bot
```

### 5️⃣ Déploiement sur Render (gratuit)
1. Push le code sur GitHub branch `master`
2. Dans Render : New → Web Service
3. Connectez votre repo GitHub
4. Branch : `master`
5. Root directory : `/`  
6. Build command : `docker build -t discord-bot .`
7. Start command : `node src/index.js`
8. Environments (copiez `.env.example`) :
   - `BOT_TOKEN`
   - `DISCORD_CLIENT_ID`
   - `DISCORD_CLIENT_SECRET`
   - `SESSION_SECRET`
   - `PUBLIC_URL=https://votre-app.onrender.com`  ⚠️ IMPORTANT !
   - `OWNER_ID`
   - `REGISTER_COMMANDS=true`

## 🌐 Fonctionnalités

### Dashboard Web
- **Accueil** (`/`) - Page d'accueil élégante
- **Connexion Discord** - Authentification OAuth2 sécurisée
- **Dashboard** (`/dashboard`) - Vue complète après auth :
  - Vos salons vocaux
  - Votre structure serveur (arbres, canaux, rôles)
  - Vos Instant Messages (salons privés)
  - Tickets de support personnalisés
  - Journal d'activité

### Bot Discord
- **Musique** - Lecture Spotify/YouTube avec effets
- **Voix** - Commandes /join, /leave, /volume, etc.
- **Stats** - Affiche vos salons et structure dans `!monstats`
- **Tickets Privés** - Salon automatique en DM

### Commandes Principales
- `/retired` - Quitte le salon vocal et supprime les permissions
- `/join` - Rejoint le salon (si autorisé)
- `/volume` - Contrôle du volume musical
- `/skip` / `/repeat` - Contrôle lecture

## 🔧 Architecture

```
src/
├── index.js        # Fichier principal (bot + Express server)
├── bot.js          # Client Discord initialization
├── dashboard.js    # Configuration Express et routes API
├── commands.js     # Définition des slash commands
├── db.js           # Base de données (préférences utilisateur/guilds)
├── voice.js        # Logique vocale (musique, effets)
├── presence.js     # Gestion du statut 'Playing YouTube...'
├── attendance.js   # Suivi des présences/salons
├── tickets.js      # Création et gestion de salons tickets
└── public/         # Fichiers HTML statiques (index.html, dashboard.html)
```

## 🛠️ Stack Technique

- **Runtime** : Node.js 18+ via Docker
- **Framework Web** : Express.js
- **Discord** : discord.js v14
- **Base de données** : Filesystem JSON (pas de DB externe requise)
- **Déploiement** : Render.com (plan Starter gratuit)

## 📊 Métriques

Le bot envoie des analytics anonymes à [AnThOo5919/analytics](https://github.com/AnThOo5919/analytics) :
- Bot démarré / uptime
- Nombre de guilds
- Versions utilisées

Vous pouvez désactiver dans les prefs utilisateur si besoin.

## 📝 License

MIT - Feel free to fork et modifier !

---

**Besoin d'aide ?**  
→ Voir les logs sur Render (Settings → Logs)  
→ Vérifier `.env.example` pour la configuration complète  
→ Console du navigateur F12 pour erreurs frontend
