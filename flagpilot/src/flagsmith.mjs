// Thin client for the Flagsmith Admin API and SDK API. One method per endpoint we use.

export class FlagsmithError extends Error {
  constructor(method, path, status, body) {
    const detail = typeof body === 'string' ? body.slice(0, 300) : JSON.stringify(body);
    super(`Flagsmith ${method} ${path} -> ${status}: ${detail}`);
    this.status = status;
    this.body = body;
  }
}

export function loadConfig(env = process.env) {
  const config = {
    apiUrl: (env.FLAGSMITH_API_URL || 'http://localhost:8000').replace(/\/+$/, ''),
    apiKey: env.FLAGSMITH_API_KEY,
    environmentKey: env.FLAGSMITH_ENVIRONMENT_KEY,
  };
  const missing = ['apiKey', 'environmentKey'].filter((k) => !config[k]);
  if (missing.length) {
    throw new Error(
      'Missing FLAGSMITH_API_KEY and/or FLAGSMITH_ENVIRONMENT_KEY. Run scripts/bootstrap.mjs or set them in .env.',
    );
  }
  return config;
}

export function createClient({ apiUrl, apiKey, environmentKey, authorization }) {
  const auth = authorization || `Api-Key ${apiKey}`;

  async function request(method, path, { body, headers, retryAfter } = {}) {
    const res = await fetch(`${apiUrl}/api/v1/${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(headers || { Authorization: auth }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON body, keep the text */
    }
    if (!res.ok) {
      const err = new FlagsmithError(method, path, res.status, data);
      if (retryAfter) err.retryAfterSeconds = Number(res.headers.get('retry-after')) || null;
      throw err;
    }
    return data;
  }

  const admin = (method, path, body) => request(method, path, { body });
  const sdk = (method, path, body) =>
    request(method, path, { body, headers: { 'X-Environment-Key': environmentKey } });
  const env = `environments/${environmentKey}`;

  async function listAll(path) {
    const out = [];
    let page = 1;
    for (;;) {
      const data = await admin('GET', `${path}${path.includes('?') ? '&' : '?'}page=${page}&page_size=100`);
      if (Array.isArray(data)) return data;
      out.push(...data.results);
      if (!data.next) return out;
      page += 1;
    }
  }

  return {
    environmentKey,
    request,
    admin,
    getEnvironment: () => admin('GET', `${env}/`),
    listWarehouseConnections: () => admin('GET', `${env}/warehouse-connections/?exclude_event_stats=true`),
    createWarehouseConnection: () =>
      admin('POST', `${env}/warehouse-connections/`, {
        warehouse_type: 'postgres',
        config: { source: 'flagsmith_database' },
      }),
    listFeatures: (projectId) => listAll(`projects/${projectId}/features/`),
    createFeature: (projectId, body) => admin('POST', `projects/${projectId}/features/`, body),
    listMvOptions: (projectId, featureId) => listAll(`projects/${projectId}/features/${featureId}/mv-options/`),
    createMvOption: (projectId, featureId, body) =>
      admin('POST', `projects/${projectId}/features/${featureId}/mv-options/`, { feature: featureId, ...body }),
    listMetrics: () => listAll(`${env}/experiment-metrics/`),
    createMetric: (body) => admin('POST', `${env}/experiment-metrics/`, body),
    listExperiments: () => listAll(`${env}/experiments/`),
    getExperiment: (id) => admin('GET', `${env}/experiments/${id}/`),
    createExperiment: (body) => admin('POST', `${env}/experiments/`, body),
    startExperiment: (id) => admin('POST', `${env}/experiments/${id}/start/`),
    completeExperiment: (id) => admin('POST', `${env}/experiments/${id}/complete/`),
    refreshResults: (id) => request('POST', `${env}/experiments/${id}/results/refresh/`, { retryAfter: true }),
    getResults: (id) => admin('GET', `${env}/experiments/${id}/results/`),
    // With `feature` set, Flagsmith returns that single flag state rather than a list.
    getIdentityFlag: (identifier, feature) =>
      sdk('GET', `identities/?identifier=${encodeURIComponent(identifier)}&feature=${encodeURIComponent(feature)}`),
    sendEvents: (events) => sdk('POST', 'events/', { events }),
  };
}
