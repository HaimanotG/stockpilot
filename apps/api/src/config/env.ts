import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { config } from 'dotenv';

let loaded = false;

/**
 * Loads the first .env files found, without overriding values that are
 * already present in the process environment.
 */
export function loadEnv(): void {
  if (loaded) return;
  loaded = true;

  const candidates = [
    resolve(process.cwd(), '.env'),
    resolve(process.cwd(), '../../.env'),
    resolve(__dirname, '../../../../.env'),
  ];

  for (const path of candidates) {
    if (existsSync(path)) config({ path, override: false, quiet: true });
  }
}

loadEnv();
