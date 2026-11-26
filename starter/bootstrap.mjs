#!/usr/bin/env node
// Bootstraps a fresh self-hosted Flagsmith with no clicking: admin user, organisation, project,
// environment, admin API key and the "Flagsmith database" events store. Writes ./.env.
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const apiUrl = (process.env.FLAGSMITH_API_URL || 'http://localhost:8000').replace(/\/+$/, '');
const envFile = resolve(process.argv[2] || '.env');

if (existsSync(envFile)) {
  console.log(`${envFile} already exists; nothing to do. Delete it to bootstrap again.`);
  process.exit(0);
}

async function api(path, body, authorization) {
  const res = await fetch(`${apiUrl}/api/v1/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(authorization ? { Authorization: authorization } : {}) },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`POST ${path} -> ${res.status}: ${JSON.stringify(data)}`);
  return data;
}

const email = process.env.ADMIN_EMAIL || 'admin@example.com';
const password = randomBytes(18).toString('base64url');

let signup;
try {
  signup = await api('auth/users/', {
    email,
    password,
    re_password: password,
    first_name: 'Local',
    last_name: 'Admin',
    superuser: true,
  });
} catch (err) {
  console.error(`Could not create the first admin user (does this instance already have users?).\n${err.message}`);
  process.exit(1);
}

const token = `Token ${signup.key}`;
const org = await api('organisations/', { name: process.env.ORGANISATION_NAME || 'My Organisation' }, token);
const project = await api('projects/', { name: process.env.PROJECT_NAME || 'My Project', organisation: org.id }, token);
const environment = await api('environments/', { name: 'Development', project: project.id }, token);
const master = await api(`organisations/${org.id}/master-api-keys/`, { name: 'bootstrap', is_admin: true }, token);
const warehouse = await api(
  `environments/${environment.api_key}/warehouse-connections/`,
  { warehouse_type: 'postgres', config: { source: 'flagsmith_database' } },
  `Api-Key ${master.key}`,
);

writeFileSync(
  envFile,
  [
    `FLAGSMITH_API_URL=${apiUrl}`,
    `FLAGSMITH_API_KEY=${master.key}`,
    `FLAGSMITH_ENVIRONMENT_KEY=${environment.api_key}`,
    `FLAGSMITH_ADMIN_EMAIL=${email}`,
    `FLAGSMITH_ADMIN_PASSWORD=${password}`,
    '',
  ].join('\n'),
  { mode: 0o600 },
);
console.log(`Bootstrapped organisation ${org.id}, project ${project.id}, environment "${environment.name}".`);
console.log(`Events store: ${warehouse.name} (${warehouse.status}).`);
console.log(`Keys and the dashboard login were written to ${envFile}.`);
