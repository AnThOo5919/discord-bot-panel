import 'dotenv/config';
import fs from 'fs';
import path from 'path';

console.log('🔍 Vérification de la configuration du bot...\n');

// 1. Charger dotenv
const envPath = path.resolve('.env');
if (fs.existsSync(envPath)) {
  import('dotenv').then(({ config }) => {
    const vars = process.env;
    
    console.log('✅ Variables d\'environnement :');
    console.log(`   - CLIENT_ID: ${vars.CLIENT_ID || '(non défini)'}`);
    console.log(`   - DISCORD_TOKEN: ${vars.DISCORD_TOKEN ? 'Présent ✅' : '❌ MANQUANT !'}`);
    console.log(`   - CLIENT_SECRET: ${vars.CLIENT_SECRET ? 'Présent ✅' : '❌ MANQUANT !'}`);
    console.log(`   - OWNER_ID: ${vars.OWNER_ID || '(non défini)'}`);
    console.log(`   - SESSION_SECRET: ${vars.SESSION_SECRET ? 'Présent ✅' : '❌ MANQUANT !'}`);
    console.log(`   - PUBLIC_URL: ${vars.PUBLIC_URL || '(local/dev)'}`);
    
    // 2. Vérifications critiques
    const allRequired = vars.CLIENT_ID && 
                        vars.DISCORD_TOKEN && 
                        vars.CLIENT_SECRET && 
                        vars.SESSION_SECRET;
    
    if (allRequired) {
      console.log('\n✅ Toutes les variables requises sont présentes !');
      
      // 3. Vérifier que le token n'est pas "placeholder"
      const isPlaceholder = vars.DISCORD_TOKEN.includes('<') || 
                           vars.CLIENT_SECRET.includes('<');
      
      if (isPlaceholder) {
        console.log('❌ ATTENTION : Des placeholders sont encore présents !');
        process.exit(1);
      } else {
        console.log('✅ Tokens Discord remplis correctement !');
        
        // 4. Vérifier que les fichiers essentiels existent
        const essentialFiles = [
          'index.js',
          'package.json',
          '.env'
        ];
        
        const filesOk = essentialFiles.every(f => fs.existsSync(f));
        
        if (filesOk) {
          console.log('✅ Fichiers essentiels présents !');
          
          console.log('\n🚀 Le projet est prêt à être déployé sur WispByte !');
          console.log('\n⏭️  Prochaines étapes :');
          console.log('   1. Créer une instance sur WispByte (https://wispbyte.com)');
          console.log('   2. Upload du code ou Git push');
          console.out('   3. Configurer PUBLIC_URL avec l\'URL fournie par WispByte');
          console.log('   4. Lancer l\'instance et vérifier les logs');
          
        } else {
          console.log('❌ Certains fichiers essentiels manquent !');
          process.exit(1);
        }
        
      } else {
        console.log('✅ Configuration valide pour déployement local ou WispByte !');
      }
    } else {
      console.log('\n❌ Variables manquantes :');
      if (!vars.CLIENT_ID) console.log('   - CLIENT_ID');
      if (!vars.DISCORD_TOKEN) console.log('   - DISCORD_TOKEN');
      if (!vars.CLIENT_SECRET) console.log('   - CLIENT_SECRET');
      if (!vars.SESSION_SECRET) console.log('   - SESSION_SECRET');
      
      console.log('\n⚠️  Ne peux pas valider la configuration !');
    }
    
  }).catch(err => {
    console.error('Erreur lors du chargement de .env :', err);
  });
  
} else {
  console.log('❌ Le fichier .env n\'existe pas !');
  process.exit(1);
}
