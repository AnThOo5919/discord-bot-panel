@echo off
title Mon Bot Discord + Panel
cd /d "%~dp0"
echo ==========================================
echo   MON BOT DISCORD - DEMARRAGE
echo ==========================================
echo.
if not exist node_modules (
  echo Installation en cours... premiere fois seulement, attends...
  call npm.cmd install
  echo.
)
echo Demarrage du bot et du panel...
echo Ouvre ensuite : http://localhost:3000
echo ^(Ne ferme pas cette fenetre tant que tu utilises le bot^)
echo.
node index.js
echo.
echo Le bot s'est arrete. Appuie sur une touche pour fermer.
pause
