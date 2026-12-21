#!/usr/bin/env node
// Script de déploiement sur Render pour Discord Bot Panel
// Télécharge le SDK, pousse les changes et redémarre l'application

const https = require('https');
const fs = require('fs');
const path = require('path');

const DEPLOY_URL = 'https://github.com/AnThOo5919/discord-bot-panel.git';
const BRANCH = 'master';

async function download(url, outputPath) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`Erreur de téléchargement: ${res.statusCode}`));
        return;
      }

      const file = fs.createWriteStream(outputPath);
      res.on('data', chunk => file.write(chunk));
      res.on('end', () => resolve(file.path));
      file.on('error', reject);
    }).on('error', reject);
  });
}

async function main() {
  console.log('🔴 Déploiement sur Render en cours...\n');

  try {
    // 1. Vérifier que les fichiers HTML existent
    const indexHtml = path.join(__dirname, 'src', 'public', 'index.html');
    const dashboardHtml = path.join(__dirname, 'src', 'public', 'dashboard.html');

    if (!fs.existsSync(indexHtml)) {
      throw new Error('Fichier src/public/index.html introuvable !');
    }
    if (!fs.existsSync(dashboardHtml)) {
      throw new Error('Fichier src/public/dashboard.html introuvable !');
    }

    console.log('✅ Fichiers HTML vérifiés\n');

    // 2. Commands GitHub CLI pour push + webhook si installé
    const gh = await import('gh cli');
    if (!gh || !gh.default.cliPath) {
      throw new Error('GitHub CLI (gh) requis. Installez-le depuis https://cli.github.com/');
    }

    // Commit avec message descriptif
    const commitMsg = 'Ajout dashboard & index.html - Fix SSL error ✅';
    await gh.default.exec(`commit -am "${commitMsg}"`);
    
    // Push automatique vers master
    await gh.default.exec('push origin master --force');

    console.log('\n✅ Commit et push réussis !');
    console.log('\n📝 Prochainement :');
    console.log('   - Webhook GitHub déclenchera le déploiement sur Render');
    console.log('   - Ou connectez-vous à https://app.render.com pour redémarrer manuellement');

  } catch (error) {
    console.error('❌ Erreur:', error.message);
    console.error('\n💡 Solutions :');
    console.error('   1. Installez GitHub CLI: https://cli.github.com/');
    console.error('   2. Ou faites git push manuellement dans PowerShell');
    
    if (!fs.existsSync(indexHtml)) {
      console.error('\n❌ src/public/index.html est absent ! Créez-le d\'abord.');
    }
    
    process.exit(1);
  }

  // Fin du script
}

main();
