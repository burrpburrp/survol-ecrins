import { defineConfig } from 'vite';

// Deux sites construits à part, chacun autonome : npm run build → dist/ecrins et dist/france.
// base './' : chaque site fonctionne dans un sous-dossier comme à la racine.
const SITES = ['ecrins', 'france'];

export default defineConfig(({ mode }) => {
  if (!SITES.includes(mode)) {
    // Aperçu des deux sites construits (npx vite preview --outDir dist).
    return { base: './', build: { outDir: 'dist' } };
  }
  return {
    root: `sites/${mode}`,
    base: './',
    publicDir: mode === 'ecrins' ? 'public' : false,
    server: { fs: { allow: ['../..'] } },
    build: { outDir: `../../dist/${mode}`, emptyOutDir: true, target: 'es2022' },
  };
});
