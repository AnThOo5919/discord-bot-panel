#!/usr/bin/env node

import { spawn } from 'child_process';
import readline from 'readline';
import { fileURLToPath } from 'url';
import path from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log('🚀 Install Render CLI...\n');

const process = spawn('npm', ['install', '-g', '@render-cloud/cli'], {
  shell: true,
  stdio: 'inherit'
});

process.on('close', (code) => {
  if (code === 0) {
    console.log('\n✅ Render CLI installé avec succès !');
    console.log('\nPour déployer sur Render, vous devrez :');
    console.log('1. Vous authentifier avec: render login');
    console.log('2. Créer une application Web avec votre repo GitHub');
  } else {
    console.error('\n❌ Erreur lors de l\'installation');
  }
});
