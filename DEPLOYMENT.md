# 🚀 Guide de déploiement sur WispByte

## 📋 Étapes à suivre AVANT le déploiement

### 1️⃣ **Configurer les variables d'environnement (.env)**

Ouvre `D:\bot discord\.env` et complète ces champs :

```bash
# ⚠️ CRITIQUE - À remplacer dans Discord Developer Portal
DISCORD_TOKEN=<copier_dans_discord_developer_portal>
CLIENT_SECRET=<generer_dans_oauth2_discord>
PUBLIC_URL=https://ton-bot.wispbyte.com  # Sera fourni après création de l'instance
```

👉 **Comment obtenir ces valeurs :**
1. Va sur https://discord.com/developers/applications
2. Sélectionne ton application
3. Onglet "Bot" → Copie le Token (Reset Button)
4. Onglet "OAuth2" → Reset Generation pour le Client Secret

---

### 2️⃣ **Préparer le dossier du projet**

Assure-toi que WispByte a accès aux fichiers nécessaires :
- ✅ `package.json` - Dépendances (déjà prêt)
- ✅ `index.js` - Point d'entrée (déjà prêt)
- ✅ `.env` - Variables d'environnement (à configurer ci-dessus)

**Optionnel :** Créer un dossier `dist/` avec le code compilé si WispByte ne permet que les fichiers statiques.

---

### 3️⃣ **Procédure de déploiement sur WispByte**

Puisque la documentation officielle est temporairement indisponible :

#### **A. Créer un compte et serveur**
1. Va sur https://wispbyte.com
2. Inscris-toi (gratuit)
3. Accède au panel/dashboard
4. Crée une nouvelle instance/serveur

#### **B. Configurer l'instance**
- Langage : **Node.js**
- Application type : **Upload code** ou **Git clone**
- Nom du projet : ton-bot-discord

#### **C. Upload du code**
Si WispByte permet le upload direct :
1. Compresse `D:\bot discord` en `.zip`
2. Utilise l'upload FTP ou interface web pour envoyer

Si Git est supporté :
```bash
cd D:\bot discord
git remote add origin <ton-git-url>
git push main
```

#### **D. Configurer Node.js et dépendances**
WispByte devrait installer automatiquement `npm install`, mais vérifie que tous les packages de `package.json` sont présents.

---

### 4️⃣ **Après déploiement - Installer le bot sur les serveurs**

Une fois l'instance en ligne :

1. Ouvre ton dashboard WispByte (via URL fournie)
2. Clique sur "Invite Bot" ou utilise /invite
3. Choisis les serveurs où tu veux ajouter le bot
4. Le bot sera automatiquement autorisé avec les permissions nécessaires

---

### 5️⃣ **Commandes utiles**

#### Vérifier que le bot est en ligne :
```bash
# Test local (dev mode)
cd D:\bot discord
npm run dev
```

#### Sur WispByte :
- Vérifie les logs dans le dashboard
- Le bot doit afficher "🤖 Bot connecté à Discord"
- Le panel web sera accessible via l'URL fournie par WispByte

---

### 6️⃣ **Support WispByte**

Si tu rencontres des problèmes :
- 📧 Support technique : +40 774 712 298 (Roumanie)
- 💬 Forum communautaire : https://wispbyte.com/community
- ⚠️ Le dashboard peut parfois être en maintenance (vérifie https://wispbyte.com/status)

---

## ✅ Checklist de déploiement

- [ ] `DISCORD_TOKEN` rempli dans `.env`
- [ ] `CLIENT_SECRET` généré et ajouté à l'application Discord
- [ ] Code compressé ou Git configureré pour upload sur WispByte
- [ ] Instance créée dans le dashboard WispByte
- [ ] Logs vérifiés : bot connecté, panel web accessible
- [ ] Bot invité sur les serveurs souhaités

---

## 📁 Structure du projet (déjà prête)

```
D:\bot discord\
├── index.js          ✅ Point d'entrée
├── package.json      ✅ Dépendances Node.js
├── .env              ⚠️ À configurer les valeurs Discord
├── src/              ✅ Modules du bot
└── DEPLOYMENT.md     📄 Ce fichier
```

**Prêt à déployer ! 🎉**
