import { defineConfig } from 'vitest/config';

// Vitest ne lit que tests/ : les scénarios Playwright de e2e/ ont leur propre lanceur.
export default defineConfig({ test: { include: ['tests/**/*.test.js'] } });
