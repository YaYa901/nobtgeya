import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';

export async function startApp(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'nobtgeya-'));
  const dbUrl = options.dbUrl ?? `file:${join(dir, 'test.db')}`;
  const app = await createApp({ dbUrl, limits: { signup: 500, login: 500, api: 5000, ...(options.limits ?? {}) } });
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    base: `http://127.0.0.1:${port}`,
    db: app.locals.db,
    async close() {
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

export function makeClient(base) {
  const jar = new Map();
  const absorb = (response) => {
    const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    for (const cookie of cookies) {
      const [pair] = cookie.split(';');
      const index = pair.indexOf('=');
      if (index > 0) jar.set(pair.slice(0, index).trim(), pair.slice(index + 1));
    }
  };
  const header = () => [...jar].map(([key, value]) => `${key}=${value}`).join('; ');

  const request = async (path, { method = 'GET', form, json, csrf } = {}) => {
    const headers = { cookie: header() };
    let body;
    if (json !== undefined) {
      headers['content-type'] = 'application/json';
      headers['x-csrf-token'] = csrf ?? jar.get('csrf') ?? '';
      body = JSON.stringify(json);
    } else if (form !== undefined) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      headers['x-csrf-token'] = csrf ?? jar.get('csrf') ?? '';
      body = new URLSearchParams(form).toString();
    }
    const response = await fetch(base + path, { method, headers, body, redirect: 'manual' });
    absorb(response);
    return response;
  };

  return {
    request,
    get: (path) => request(path),
    post: (path, json) => request(path, { method: 'POST', json }),
    csrf: () => jar.get('csrf'),
    async signup(name, email, password = 'correct-horse-9') {
      await request('/');
      const response = await request('/signup', { method: 'POST', form: { name, email, password } });
      return response;
    },
    async login(email, password = 'correct-horse-9') {
      await request('/');
      return request('/login', { method: 'POST', form: { email, password } });
    },
  };
}

export const json = (response) => response.json();

export async function createDistrict(client, overrides = {}) {
  const response = await client.post('/api/districts', { name: 'حي الجامعة', city: 'أسيوط', perNight: 1, ...overrides });
  const body = await response.json();
  if (response.status !== 201) throw new Error(`district failed: ${JSON.stringify(body)}`);
  return body.code;
}

export async function addPharmacy(client, code, { name = 'صيدلية النور', area = 'شارع الجمهورية', weight = 1 } = {}) {
  const response = await client.post(`/api/districts/${code}/pharmacies`, { name, area, weight });
  const body = await response.json();
  if (response.status !== 201) throw new Error(`pharmacy failed: ${JSON.stringify(body)}`);
  return body;
}

export async function districtState(client, code, month) {
  const query = month ? `?month=${month}` : '';
  const response = await client.get(`/api/districts/${code}${query}`);
  if (response.status !== 200) throw new Error(`state failed: ${response.status}`);
  return response.json();
}
