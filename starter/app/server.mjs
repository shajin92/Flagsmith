#!/usr/bin/env node
// Minimal shop page wired for a Flagsmith experiment, with no dependencies. Each visitor gets a
// stable id (cookie), the flag decides the button text, the page view records the exposure and a
// click records the conversion. Reads FLAGSMITH_API_URL and FLAGSMITH_ENVIRONMENT_KEY.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const apiUrl = (process.env.FLAGSMITH_API_URL || 'http://localhost:8000').replace(/\/+$/, '');
const environmentKey = process.env.FLAGSMITH_ENVIRONMENT_KEY;
const FLAG = process.env.EXPERIMENT_FLAG || 'checkout_button';
const EVENT = process.env.CONVERSION_EVENT || 'purchase';
const DEFAULT_TEXT = 'Buy now';
const port = Number(process.env.PORT || 3000);

if (!environmentKey) {
  console.error('FLAGSMITH_ENVIRONMENT_KEY is not set. Run starter/up.sh, then: node --env-file=.env starter/app/server.mjs');
  process.exit(1);
}

const headers = { 'Content-Type': 'application/json', 'X-Environment-Key': environmentKey };

// Remote evaluation for one identity. Falls back to the default text if the flag is missing or
// Flagsmith is unreachable, so the shop never breaks because of an experiment.
async function evaluate(identifier) {
  try {
    const res = await fetch(
      `${apiUrl}/api/v1/identities/?identifier=${encodeURIComponent(identifier)}&feature=${encodeURIComponent(FLAG)}`,
      { headers, signal: AbortSignal.timeout(2000) },
    );
    if (!res.ok) return { text: DEFAULT_TEXT };
    const flag = await res.json();
    return {
      text: flag.enabled && flag.feature_state_value ? String(flag.feature_state_value) : DEFAULT_TEXT,
      variant: flag.variant,
      experiment: flag.metadata?.experiment?.in_experiment ? flag.metadata.experiment.id : null,
    };
  } catch {
    return { text: DEFAULT_TEXT };
  }
}

async function track(events) {
  try {
    await fetch(`${apiUrl}/api/v1/events/`, { method: 'POST', headers, body: JSON.stringify({ events }), signal: AbortSignal.timeout(2000) });
  } catch (err) {
    console.error(`Could not send events: ${err.message}`);
  }
}

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function visitorId(req, res) {
  const match = /(?:^|;\s*)visitor=([0-9a-f-]{36})/.exec(req.headers.cookie || '');
  if (match) return match[1];
  const id = randomUUID();
  res.setHeader('Set-Cookie', `visitor=${id}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`);
  return id;
}

const page = (body) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Toggle Shop</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:28rem;margin:4rem auto;padding:0 1rem}
button{font:inherit;padding:.75rem 1.5rem;border:0;border-radius:.5rem;background:#6633ff;color:#fff;cursor:pointer}
small{color:#666}</style>${body}</html>`;

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/') {
    const identifier = visitorId(req, res);
    const flag = await evaluate(identifier);
    if (flag.experiment) {
      // Exposures are deduplicated per identity by Flagsmith, so recording on every view is safe.
      track([{ event: '$flag_exposure', feature_name: FLAG, identifier, value: flag.variant, metadata: { experiment_id: flag.experiment }, timestamp: Date.now() }]);
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(
      page(`<h1>Mechanical keyboard</h1><p>Hot-swappable, 75% layout. $89.</p>
<form method="post" action="/buy"><button>${escapeHtml(flag.text)}</button></form>
<p><small>${flag.experiment ? `In experiment #${flag.experiment}, variation "${escapeHtml(String(flag.variant))}"` : 'Not in an experiment'}</small></p>`),
    );
  }
  if (req.method === 'POST' && url.pathname === '/buy') {
    const identifier = visitorId(req, res);
    await track([{ event: EVENT, feature_name: null, identifier, value: '1', timestamp: Date.now() }]);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(page('<h1>Thanks for your order</h1><p><a href="/">Back to the shop</a></p>'));
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
}).listen(port, () => console.log(`Toggle Shop on http://localhost:${port} (flag "${FLAG}", conversion event "${EVENT}")`));
