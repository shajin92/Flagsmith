// Loads the nearest .env (walking up from the working directory) without overriding real env vars.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function loadDotEnv(start = process.cwd()) {
  for (let dir = start; ; dir = dirname(dir)) {
    const candidate = join(dir, '.env');
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      // Proposals and approvals live next to the .env, so the CLI and the MCP server agree on them.
      process.env.FLAGPILOT_HOME ??= join(dir, '.flagpilot');
      return candidate;
    }
    if (dir === dirname(dir)) return null;
  }
}
