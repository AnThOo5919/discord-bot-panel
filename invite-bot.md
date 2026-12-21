# 📋 Procédure d'invitation du bot sur les serveurs Discord

## Après déploiement sur WispByte

### 1️⃣ Obtenir l'URL d'invitation du bot

Dans le Developer Portal Discord :

1. Va sur `https://discord.com/developers/applications`
2. Sélectionne ton application (ID: 1582204135577493546)
3. Dans le menu gauche, clique sur **"OAuth2"**
4. Dans la section **"URL Invite"**, copie l'URL générée

L'URL ressemblera à :
```
https://discord.com/oauth2/authorize?client_id=1582204135577493546&scope=bot%20applications.commands&permissions=8191&guild[id]=TON_SERVEUR_ID
```

### 2️⃣ Inviter le bot sur un serveur

Option A - Via URL directe :
- Copie l'URL du Developer Portal
- Dans l'URL, remplace `TON_SERVEUR_ID` par l'ID de ton serveur Discord (clic droit sur ton serveur > Copier l'ID)
- Colle la URL complète dans le navigateur et clique "Accepter"

Option B - Via le Dashboard Web :
- Une fois WispByte déployé, accède au panel web du bot
- Utilise la fonction d'invitation intégrée pour ajouter le bot à tes serveurs

### 3️⃣ Permissions recommandées

Pour un dashboard complet avec musique et commandes :
- ✅ Voir les messages (`Read Messages/View Channels`)
- ✅ Envoyer des messages (`Send Messages`)
- ✅ Lier des canaux (`Connect`) - pour le chat vocal
- ✅ Utiliser l'état TTS (pour la voix)
- ✅ Accéder aux membres (`Members`)
- ✅ Gérer les voix (`Speak` si tu veux que le bot parle dans le canal vocal)

Permissions hexadécimales : `8191` (si seulement lecture) ou plus élevé selon tes besoins.

### 4️⃣ Vérifications post-invitation

Une fois le bot invité :
- ✅ Vérifie qu'il répond aux commandes `/invite`, `/play`, etc.
- ✅ Teste la musique dans un canal vocal
- ✅ Vérifie que le dashboard web est accessible depuis le panel WispByte
- ✅ Les tickets devraient pouvoir être créés si tu les utilises

### 5️⃣ Commandes slash disponibles (après /reload)

- `/invite` - Inviter le bot sur un serveur (via URL générée)
- `/play` - Jouer de la musique
- `/queue` - Voir la file d'attente
- `/skip`, `/pause`, `/resume` - Contrôler la lecture
- `/ticket` - Créer un ticket privé

---

**Lorsque tu as ton compte WispByte, dis-moi et je t'aiderai avec :**
1. La création de l'instance serveur Node.js
2. L'upload du code depuis D:\bot discord
3. La configuration des environnements de production
4. Le test final avant invitation

🚀 **Prêt à déployer !**
