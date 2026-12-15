require('dotenv').config();

const { startBot, client } = require('./src/bot');
const { createDashboard } = require('./src/dashboard');

const PORT = process.env.PORT || 3000;

async function main() {
  if (!process.env.DISCORD_TOKEN) {
    console.warn('⚠️  DISCORD_TOKEN absent : le panel web démarrera mais le bot ne se connectera pas.');
    console.warn('   Copie .env.example en .env et remplis tes valeurs Discord.');
  }
  if (!process.env.CLIENT_SECRET) {
    console.warn('⚠️  CLIENT_SECRET absent : le login Discord (OAuth2) ne marchera pas. Ajoute-le dans .env (onglet OAuth2 du Developer Portal).');
  }
  if (!process.env.PUBLIC_URL) {
    console.warn('⚠️  PUBLIC_URL absent : utilisé pour les liens /setup. Ex: http://localhost:3000');
  }

  // Démarre le bot (ne bloque pas le web si le token est absent)
  startBot().catch(e => console.error('[Bot] Échec connexion:', e.message));

  const app = createDashboard(client);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`🌐 Panel web en ligne sur 0.0.0.0:${PORT}`);
    console.log(`   → http://localhost:${PORT}`);
    if (process.env.PUBLIC_URL) console.log(`   → ${process.env.PUBLIC_URL} (tes potes y accèdent via cette URL)`);
  });
}

main();
