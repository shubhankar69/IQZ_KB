import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';

/**
 * Load the API's `.env` file.
 *
 * The file belongs to this app alone, at `backend/.env`. The lookup walks
 * up from this module until it finds it, so the same file is found whether
 * the app is started from `backend`, from `backend/dist`, or from a built
 * `dist` bundle, and it stops at the app's own root rather than wandering
 * into whatever happens to sit above it.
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

    // The app's own root. The `.env` is here, and it is not above here.
    if (fs.existsSync(path.join(parent, 'package.json'))) {
      const own = path.join(parent, '.env');
      if (fs.existsSync(own)) {
        dotenv.config({ path: own });
      } else {
        dotenv.config();
      }
      return;
    }

    dir = parent;
  }

  // Nothing found: fall back to the working directory. `loadConfig` will
  // then report exactly which variables are missing.
  dotenv.config();
}
