import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { resolveApiUrl } from './api.ts';

test('resolveApiUrl preserves relative /api routes when no external base URL is configured', () => {
  assert.equal(resolveApiUrl('/api/auth/login'), '/api/auth/login');
  assert.equal(resolveApiUrl('https://example.com/api/health'), 'https://example.com/api/health');
});

test('Vite config sets relative base "./" for subpath GitHub Pages compatibility', () => {
  const viteConfig = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');
  assert.match(viteConfig, /base:\s*['"]\.\/['"]/);
});

test('AuthScreens uses a single unified login flow and relative ./src/assets hero path', () => {
  const authScreens = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/auth/AuthScreens.tsx'),
    'utf8'
  );
  assert.match(authScreens, /src="\.\/src\/assets\/images\/audit_firm_architecture_1796663035105\.jpg"/);
  assert.doesNotMatch(authScreens, /Tech Advisor Portal/);
  assert.doesNotMatch(authScreens, /Firm Staff Sign In/);
});
