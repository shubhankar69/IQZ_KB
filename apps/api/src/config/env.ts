import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

/**
 * Load the repository's `.env` file.
 *
 * The file lives at the repo root, but the API runs from `apps/api/dist`, so
 * the lookup walks up from this module until it finds it. That keeps the
 * same file working whether the app is started from `apps/api`, from the
 * repo root, or from a built `dist` bundle.
 */
export function loadEnvFile(): void {
  let dir = __dirname;

  for (let depth = 0; depth < 6; depth++) {
    const candidate = path.join(dir, '.env');

    if (fs.existsSync(candidate)) {
      dotenv.config({ path: candidate });
      return;
    }

    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  // Nothing found: fall back to the working directory. `loadConfig` will
  // then report exactly which variables are missing.
  dotenv.config();
}
