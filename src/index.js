// Fichier principal qui lance le bot Discord et le serveur web (Dashboard)
const client = require('./bot'); // charge le client Discord
const { createDashboard } = require('./dashboard'); // crée l'Express server

// Lancer le serveur web après que Discord soit prêt
setTimeout(() => {
  const app = createDashboard(client);
  const port = process.env.PORT || 3000;
  
  console.log('🚀 Serveur Express sur https://' + (process.env.PUBLIC_URL?.replace(/\/+$/, '') || 'app.discord-bot-panel.onrender.com') + ':' + port);
  
  app.listen(port, () => {
    console.log(`✅ Bot Discord prêt + Dashboard web accessible`);
  });
}, 2000); // délai court pour s'assurer que le client Discord est chargé
