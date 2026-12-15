# 🤖 Bot Discord + Panel Web en ligne

Un bot Discord complet avec un **vrai panel web en ligne** : tes potes se connectent avec leur compte Discord et peuvent configurer le bot depuis leur navigateur, depuis n'importe où.

## ✨ Fonctionnalités

**Bot**
- Commandes slash : `/ping` `/help` `/serverinfo` `/userinfo` `/clear` `/kick` `/ban` `/unban` `/mute` `/unmute` `/say` `/setup`
- Commandes texte avec préfixe configurable (`!ping`, `!help`, `!serverinfo`, `!userinfo`, `!clear`)
- Message de bienvenue / départ personnalisé par serveur (variables `{member}` `{guild}` `{count}`...)
- Rôle automatique à l'arrivée d'un membre
- Automod : mots interdits, anti-spam (mute auto), anti-caps
- Salon de logs (arrivées, départs, messages supprimés, modération)

**Panel web**
- Page d'accueil publique avec stats en direct (serveurs, membres, uptime)
- Connexion **Discord OAuth2** : seuls les admins des serveurs peuvent modifier leur serveur
- Onglets : Aperçu (stats), Général (préfixe, logs, rôle auto), Bienvenue, Modération (automod), Commandes (activer/désactiver), Membres (kick/ban/mute depuis le panel), Annonces (envoyer un message dans un salon), Logs
- Configuration **par serveur**, sauvegardée dans `data/db.json`

---

## 🚀 Mise en ligne, étape par étape

### 1) Créer l'application Discord
1. Va sur https://discord.com/developers/applications → **New Application** (nomme-la comme tu veux)
2. Onglet **General** : copie l'**Application ID** → `CLIENT_ID`
3. Onglet **Bot** :
   - **Reset Token** → copie le token → `DISCORD_TOKEN` (⚠️ secret, ne le partage jamais)
   - Active **Server Members Intent** et **Message Content Intent** (en bas de la page)
4. Onglet **OAuth2** :
   - **Client Secret** → `CLIENT_SECRET`
   - Dans **Redirects**, ajoute : `https://TON-DOMAINE/auth/callback` (en local : `http://localhost:3000/auth/callback`)
5. Ton ID Discord : active le mode développeur dans Discord (Paramètres → Avancé), clic droit sur ton profil → **Copier l'identifiant** → `OWNER_ID` (tu auras accès à tout, même aux serveurs où tu n'es pas admin)

### 2) Configurer le projet
```bash
cp .env.example .env
# puis remplis .env avec tes valeurs (DISCORD_TOKEN, CLIENT_ID, CLIENT_SECRET, OWNER_ID, SESSION_SECRET...)
```

### 3) Tester en local
```bash
npm install
npm start
```
Ouvre http://localhost:3000 — le panel répond même avant que le bot soit connecté.

**Inviter le bot sur un serveur :** le bouton « Inviter le bot » de la page d'accueil, ou ce lien (remplace `TON_CLIENT_ID`) :
```
https://discord.com/api/oauth2/authorize?client_id=TON_CLIENT_ID&permissions=8&scope=bot%20applications.commands
```

### 4) Mettre EN LIGNE (pour que tes potes y aient accès) 🌐

> ⚠️ « En ligne » = le code doit tourner sur un serveur allumé 24/7 (gratuit possible). Mets ton projet sur GitHub puis choisis **une** option :

#### Option A — Render (gratuit, le plus simple)
1. Compte sur https://render.com → **New +** → **Web Service** → connecte ton repo GitHub
2. Render détecte `render.yaml` automatiquement. Ajoute les variables : `DISCORD_TOKEN`, `CLIENT_ID`, `CLIENT_SECRET`, `OWNER_ID`
3. Après le 1er déploiement, Render te donne une URL du type `https://discord-bot-panel.onrender.com`
4. Ajoute dans `.env` du service : `PUBLIC_URL=https://discord-bot-panel.onrender.com` (+ dans Discord → OAuth2 → Redirects : `https://discord-bot-panel.onrender.com/auth/callback`)
5. Redéploie. C'est en ligne ! 🎉
   - ⚠️ Le plan gratuit s'endort après ~15 min d'inactivité (le bot se réveille à la 1ère visite/commande) et le disque est temporaire : la config peut se réinitialiser. Pour du définitif, prends le plan payant ou un disque persistant.

#### Option B — Railway (simple, disque persistant possible)
1. https://railway.app → **New Project** → **Deploy from GitHub repo**
2. Ajoute les variables d'environnement (mêmes que ci-dessus + `PUBLIC_URL` = l'URL Railway `*.up.railway.app`)
3. Ajoute un **Volume** monté sur `/app/data` pour garder `db.json`
4. Redirect OAuth2 Discord : `https://TON-APP.up.railway.app/auth/callback`

#### Option C — Ton PC / VPS avec Docker
```bash
docker compose up -d --build
```
Le panel tourne sur le port 3000 de ta machine. Pour l'accès extérieur depuis ton PC, il faut en plus exposer le port 3000 sur ta box (redirection de port) — sur un VPS c'est direct.

#### Option D — VPS classique
```bash
npm install -g pm2
npm install
pm2 start index.js --name monbot
pm2 save && pm2 startup   # redémarre auto si le serveur reboot
```
(pense à mettre un reverse-proxy nginx + HTTPS proprement pour la prod)

### 5) Après le déploiement, n'oublie pas
- [ ] Dans Discord Developer Portal → OAuth2 → Redirects : l'URL **exacte** `https://TON-DOMAINE/auth/callback` (HTTPS obligatoire en ligne, pas de slash final)
- [ ] `PUBLIC_URL=https://TON-DOMAINE` dans les variables d'environnement du service
- [ ] Les intents **Server Members** + **Message Content** activés dans l'onglet Bot
- [ ] `REGISTER_COMMANDS=true` au premier lancement (enregistre les `/commandes`), puis tu peux le passer à `false` pour éviter de spammer l'API

---

## 🔐 Sécurité
- Le token et le client secret ne doivent **jamais** être dans le code GitHub : ils sont dans `.env` (déjà dans `.gitignore`).
- Sur Render/Railway/Docker, mets-les dans les **variables d'environnement** du service, pas dans le repo.
- Le panel ne laisse modifier un serveur qu'à ses **administrateurs Discord** (ou au `OWNER_ID`).

## 📁 Structure
```
index.js               # démarrage bot + panel web (port PORT / 3000)
src/bot.js             # bot Discord (commandes, bienvenue, automod, logs)
src/commands.js        # définitions des commandes slash
src/dashboard.js       # serveur web Express + API + OAuth2 Discord
src/db.js              # base JSON (data/db.json)
public/                # pages web (accueil + dashboard)
data/db.json           # configs par serveur (créé auto, à persister en ligne !)
```

## ❓ Problèmes fréquents
- **« invalid redirect_uri »** : l'URL dans Discord (OAuth2 → Redirects) ne correspond pas exactement à `PUBLIC_URL + /auth/callback`.
- **Le bot ne répond pas aux commandes préfixe / ne voit pas les membres** : les intents Server Members / Message Content ne sont pas activés dans le Developer Portal.
- **Le bot ne modère pas quelqu'un** : Discord l'interdit si le rôle du bot est en dessous du rôle de la personne dans la hiérarchie du serveur (Paramètres du serveur → Rôles → place le rôle du bot tout en haut).
- **Config perdue après redéploiement (Render gratuit)** : le disque est temporaire → volume persistant (Railway) ou plan avec disque persistant.

Bon jeu sur ton serveur ! 🎮
