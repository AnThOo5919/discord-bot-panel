@echo off
echo ========================================
echo   DISCORD BOT - INSTALLATION AUTOMATIQUE
echo ========================================
echo.

REM Vérifier que Node.js est installé
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERREUR] Node.js n'est pas installé !
    echo Installez-le depuis https://nodejs.org/
    pause
    exit /b 1
)

echo [INFO] Node.js détecté ✓

REM Créer le fichier .env avec les variables nécessaires
if not exist ".env" (
    echo.
    echo [ETAPe 1] Creation du fichier .env...
    echo.
    
    @echo node_id> .env
    @echo token>> .env
    echo client_id>> .env
    echo client_secret>> .env
    echo redirect_uri=http://localhost:3000/auth/discord/callback>> .env
    
    echo.
    echo [INFO] Fichier .env créé avec variables de base !
    echo Vous devrez éditer le fichier .env pour y mettre vos valeurs :
    echo   - token    -> Token du bot Discord
    echo   - client_id -> Client ID de l'application OAuth2
    echo   - client_secret -> Client Secret de l'application OAuth2
    echo.
)

REM Installer les dépendances
echo [ETAPe 2] Installation des dependances npm...
call npm install

if %errorlevel% neq 0 (
    echo.
    echo [ERREUR] L'installation des dependances a echoue !
    pause
    exit /b 1
)

echo.
echo [SUCCES] Installation terminee !
echo ========================================
echo.
echo ETAPe suivante :
echo   1. Editez le fichier .env et ajoutez vos credentials
echo   2. Lancez le bot avec: npm start
echo   Ou en direct avec cette commande: node index.js
echo.

REM S'ouvrir dans un navigateur pour configurer OAuth2 si besoin
if exist ".env" (
    echo [INFO] Configuration recommandee :
    echo - Allez sur https://discord.com/developers/applications
    echo - Créez une nouvelle application
    echo - Ajoutez le redirect URI : http://localhost:3000/auth/discord/callback
    echo.
)

echo Pour lancer le bot, tapez: npm start
pause
