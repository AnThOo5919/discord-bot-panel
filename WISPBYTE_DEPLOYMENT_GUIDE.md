# 🚀 Guide de déploiement WispByte - Dashboard OAuth2

## ✅ Corrections effectuées

### 1. Dashboard.js
- Support automatique pour WispByte (HTTP) et Render/Railway (HTTPS)
- Détecte l'environnement via `WISPBYTE_URL` ou `WISPBYTE_HOST`

### 2. Fichier .env mis à jour
```bash
REDIRECT_URI=http://ancienouquoila.wispbyte.app:15376/auth/callback
WISPBYTE_URL=http://ancienouquoila.wispbyte.app:15376
WISPBYTE_HOST=ancienouquoila.wispbyte.app
```

---

## 📋 ÉTAPE 1 : Configuration Discord Developer Portal

### Importants avant de configurer !

⚠️ **ATTENTION CRITIQUE** : Les URL dans Discord Developer Portal doivent correspondre **exACTEMENT** au `REDIRECT_URI` dans votre `.env`

### Configuration requise dans Discord Developer Portal

1. Allez sur https://discord.com/developers/applications
2. Sélectionnez votre application (`ancienouquoila`)
3. Allez dans **OAuth2** → **URL Redirects**
4. Ajoutez ce URL exact :

```
http://ancienouquoila.wispbyte.app:15376/auth/callback
```

> **Note importante** : Discord exige HTTPS pour l'URL d'autorisation, mais le `redirect_uri` autorisé peut être HTTP (c'est ce qui sera utilisé après le redirect)

5. Vérifiez que les scopes incluent : `identify guilds`

---

## 📋 ÉTAPE 2 : Redéploiement sur WispByte

### Avant de redéployer

1. Push local des modifications :
```bash
git add .
git commit -m "Support WispByte HTTP + OAuth2 corrections"
git push origin main
```

2. Sur WispByte Dashboard, trigger un nouveau déploiement automatique ou manuel

---

## 📋 ÉTAPE 3 : Test du dashboard

### Tests à effectuer après déploiement

1. **Test basique de l'URL**
   ```
   http://ancienouquoila.wispbyte.app:15376
   ```
   Vous devriez voir la page d'accueil du dashboard

2. **Test du login OAuth2**
   - Cliquez sur "Se connecter avec Discord"
   - Vous serez redirigé vers Discord (HTTPS) pour l'authentification
   - Après succès, vous revenez sur votre bot WispByte (HTTP)
   - Redirection vers `/dashboard`

3. **Vérification des fonctionnalités**
   - Affichage de votre profil Discord
   - Liste des guilds où le bot est présent
   - API endpoints (`/api/stats`, `/api/me`, etc.)

---

## 🔧 Dépannage

### Problème : "Connexion refusée" / Erreur OAuth2

1. Vérifiez que `REDIRECT_URI` dans Discord Developer Portal match **exactement** :
   ```
   http://ancienouquoila.wispbyte.app:15376/auth/callback
   ```

2. Assurez-vous que les credentials (CLIENT_ID, CLIENT_SECRET) sont corrects dans `.env`

3. Relancez le bot après push sur WispByte

### Problème : Dashboard inaccessible

- Vérifiez que le port 15376 est bien utilisé par Express
- Les sessions cookies doivent être `secure: false` pour HTTP (déjà configuré)

### Problème : Erreur de session / Non connecté

- Clear cache/browser
- Relogguer avec Discord
- Vérifier les logs dans WispByte pour erreurs OAuth2

---

## ✨ Fonctionnalités actuelles

✅ Dashboard web complet
✅ Authentification OAuth2 Discord (HTTP→HTTPS redirect)
✅ Affichage des guilds accessibles
✅ API endpoints protégés par session
✅ Compatibilité WispByte (single port, pas de HTTPS externe)
✅ Sessions HTTP avec `secure: false` pour fonctionner sur WispByte

---

## 📊 URLs importantes

- Dashboard public : `http://ancienouquoila.wispbyte.app:15376`
- Login OAuth2 : `http://ancienouquoila.wispbyte.app:15376/auth/discord`
- Callback : `http://ancienouquoila.wispbyte.app:15376/auth/callback`
- Health check : `http://ancienouquoila.wispbyte.app:15376/health`

---

**Prochaines actions :**
1. Push les modifications git
2. Configurer Discord Developer Portal (URL Redirects)
3. Déployer sur WispByte
4. Tester le flux OAuth2 complet
5. Vérifier toutes les fonctionnalités du dashboard
