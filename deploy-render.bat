@echo off
chcp 65001 >nul
echo ============================================================
echo   DEPLOIMENT RENDER AUTOMATIQUE
echo ============================================================
echo.

REM Attendre quelques secondes pour que la CLI soit disponible
timeout /t 3 /nobreak >nul

echo [1/4] Tentative de login Render via npx...
npx --yes --silent render login --prompt-auth=false 2>nul || (
    echo.
    echo !!! Authentification requise manuellement !!!
    echo.
    echo Rendez-vous sur https://dashboard.render.com/login et connectez-vous
    echo Puis revenez ici et relancez ce script avec:
    echo     render web up --name=discord-bot-panel
    echo.
)

echo [2/4] Verification de l'installation...
npx --yes render status 2>nul || (
    echo CLI non disponible, mode manuel requis...
    goto :EOF
)

echo [3/4] Deploiement de la Web Service...
npx --yes render web up --name=discord-bot-panel ^
    --repo=https://github.com/AnThOo5919/discord-bot-panel ^
    --branch=master ^
    --root-dir=/ ^
    --build-command="npm ci --production && node index.js" ^
    --start-command="node index.js"

if %errorlevel% equ 0 (
    echo.
    echo ============================================================
    echo   DEPLOIMENT REUSSISSANT !
    echo ============================================================
    echo Rendez-vous sur https://discord-bot-panel.onrender.com
    echo.
) else (
    echo Erreur de deploiement...
    echo Verifiez les logs dans le dashboard Render
)

pause
