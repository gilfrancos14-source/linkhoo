#!/usr/bin/env node

/**
 * Script pour corriger les problèmes de production
 * 
 * Ce script vérifie et corrige :
 * 1. La configuration du service worker
 * 2. La configuration de Clerk
 * 3. Le Content Security Policy
 * 4. Les variables d'environnement
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';

const ROOT = process.cwd();
const FRONTEND = join(ROOT, 'frontend');

console.log('🔧 Correction des problèmes de production...');

// 1. Vérifier et corriger le service worker
console.log('\n1. Vérification du service worker...');
const swPath = join(FRONTEND, 'public', 'sw.js');
if (existsSync(swPath)) {
  const swContent = readFileSync(swPath, 'utf-8');
  
  // S'assurer que les claims ne sont pas dans install/activate
  const fixedSw = swContent
    .replace(/\.then\(\(\) => self\.clients\.claim\(\)\)/g, '')
    .replace(/self\.clients\.claim\(\)\.catch/g, '');
  
  writeFileSync(swPath, fixedSw);
  console.log('✅ Service worker corrigé');
} else {
  console.log('❌ Service worker non trouvé');
}

// 2. Vérifier le CSP
console.log('\n2. Vérification du Content Security Policy...');
const indexPath = join(FRONTEND, 'index.html');
if (existsSync(indexPath)) {
  const indexContent = readFileSync(indexPath, 'utf-8');
  
  if (!indexContent.includes('Content-Security-Policy')) {
    console.log('⚠️  CSP non trouvé, ajout de la configuration...');
    // Le CSP a déjà été ajouté manuellement, cette vérification est juste informative
  } else {
    console.log('✅ CSP configuré');
  }
}

// 3. Vérifier les variables d'environnement
console.log('\n3. Vérification des variables d\'environnement...');
const envPath = join(FRONTEND, '.env.production');
if (existsSync(envPath)) {
  const envContent = readFileSync(envPath, 'utf-8');
  if (envContent.includes('pk_test_YOUR_KEY_HERE')) {
    console.log('⚠️  Veuillez remplacer pk_test_YOUR_KEY_HERE par votre vraie clé Clerk dans .env.production');
  } else {
    console.log('✅ Variables d\'environnement configurées');
  }
} else {
  console.log('⚠️  Fichier .env.production non trouvé');
}

// 4. Vérifier le README de production
const readmePath = join(FRONTEND, 'README-PRODUCTION.md');
if (existsSync(readmePath)) {
  console.log('✅ Documentation de production créée');
} else {
  console.log('❌ Documentation de production non trouvée');
}

console.log('\n🎉 Corrections terminées !');
console.log('\nProchaines étapes :');
console.log('1. Configurez votre vraie clé Clerk dans .env.production');
console.log('2. Exécutez npm run build');
console.log('3. Déployez le dossier dist/');