import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createApp } from '../src/app';
import { pool } from '../src/db/pool';
import { signToken } from '../src/lib/jwt';
import { request } from './request';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET ?? 'unit-test-secret-that-is-long-enough';
process.env.GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID ?? 'test-google-client-id';
process.env.APPLE_BUNDLE_ID = process.env.APPLE_BUNDLE_ID ?? 'com.jimgreco.stufftracker';

test('validation failures retain the 400 error and client-readable detail paths and messages', async (t) => {
  const previousSkipRevocation = process.env.SKIP_TOKEN_REVOCATION_CHECKS;
  process.env.SKIP_TOKEN_REVOCATION_CHECKS = 'true';
  t.after(() => restoreEnv('SKIP_TOKEN_REVOCATION_CHECKS', previousSkipRevocation));

  const response = await request(createApp(), '/homes', {
    method: 'POST',
    headers: { Authorization: `Bearer ${signToken({
      userId: '11111111-1111-4111-8111-111111111111', email: 'validation@example.com',
    })}` },
    body: { name: '' },
  });
  assert.equal(response.status, 400);
  const body = JSON.parse(response.text);
  assert.equal(body.error, 'Validation error');
  assert.equal(body.details.length, 1);
  assert.deepEqual(body.details[0].path, ['name']);
  assert.equal(typeof body.details[0].message, 'string');
  assert.ok(body.details[0].message.length > 0);
});

test('unreadable request bodies are client errors, not server failures', async (t) => {
  const server = await listen();
  t.after(() => close(server));
  const send = (path: string, body: string) => fetch(`${serverBaseUrl(server)}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
  });

  for (const body of ['{', 'null', '"text"', '{"name":']) {
    const response = await send('/homes', body);
    assert.equal(response.status, 400, body);
    assert.deepEqual(await response.json(), { error: 'Invalid request' });
  }
  assert.equal((await send('/auth/refresh', '{')).status, 400);

  const oversized = await send('/homes', JSON.stringify({ name: 'x'.repeat(3 * 1024 * 1024) }));
  assert.equal(oversized.status, 413);
  assert.deepEqual(await oversized.json(), { error: 'Request body too large' });
});

test('App Store notifications that are not signed payloads are rejected as bad requests', async (t) => {
  const server = await listen();
  t.after(() => close(server));

  for (const signedPayload of ['not-a-jws', 'a.b.c', 'a..c', `a.${Buffer.from('null').toString('base64url')}.c`]) {
    const response = await fetch(`${serverBaseUrl(server)}/app-store/notifications`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ signedPayload }),
    });
    assert.equal(response.status, 400, signedPayload);
  }
});

test('app echoes valid request ids on responses', async (t) => {
  const server = await listen();
  t.after(() => close(server));

  const response = await fetch(`${serverBaseUrl(server)}/health/live`, {
    headers: { 'x-request-id': 'test-request-1' },
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-request-id'), 'test-request-1');
});

test('app generates request ids when incoming ids are invalid', async (t) => {
  const server = await listen();
  t.after(() => close(server));

  const response = await fetch(`${serverBaseUrl(server)}/health/live`, {
    headers: { 'x-request-id': 'not valid' },
  });

  assert.equal(response.status, 200);
  assert.match(response.headers.get('x-request-id') ?? '', /^[a-f0-9-]{36}$/);
});

test('app allows OAuth popups to return credentials to the web shell', async (t) => {
  const server = await listen();
  t.after(() => close(server));

  const response = await fetch(`${serverBaseUrl(server)}/`);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
});

test('app serves the mobile web shell at root, /web, and item links', async (t) => {
  const server = await listen();
  t.after(() => close(server));

  for (const path of ['/', '/web/', '/items/home-1/item-1']) {
    const response = await fetch(`${serverBaseUrl(server)}${path}`);
    const body = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /text\/html/);
    assert.match(body, /<title>CubbyLog \| Friendly Home Inventory<\/title>/);
  }
});

test('app serves the admin web surface at /admin', async (t) => {
  const server = await listen();
  t.after(() => close(server));

  for (const path of ['/admin', '/admin/']) {
    const response = await fetch(`${serverBaseUrl(server)}${path}`);
    const body = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /text\/html/);
    assert.match(body, /<title>CubbyLog Admin<\/title>/);
  }
});

test('app serves public support and privacy pages for App Store metadata URLs', async (t) => {
  const server = await listen();
  t.after(() => close(server));

  const pages = [
    { path: '/support.html', title: 'CubbyLog Support' },
    { path: '/privacy.html', title: 'CubbyLog Privacy Policy' },
  ];

  for (const page of pages) {
    const response = await fetch(`${serverBaseUrl(server)}${page.path}`);
    const body = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /text\/html/);
    assert.match(body, new RegExp(`<title>${escapeRegExp(page.title)}</title>`));
  }
});

test('public item links never query or expose private item metadata', async (t) => {
  const homeId = '11111111-1111-4111-8111-111111111111';
  const itemId = '22222222-2222-4222-8222-222222222222';
  const originalQuery = pool.query;
  let queries = 0;
  pool.query = (async () => {
    queries++;
    return { rows: [{ item_name: 'Private synthetic item', home_name: 'Private synthetic home', location_id: null }] };
  }) as typeof pool.query;
  t.after(() => { pool.query = originalQuery; });

  for (const prefix of ['/items', '/web/items']) {
    const response = await request(createApp(), `${prefix}/${homeId}/${itemId}`);
    assert.equal(response.status, 200);
    assert.match(response.text, /<title>CubbyLog \| Friendly Home Inventory<\/title>/);
    assert.doesNotMatch(response.text, /Private synthetic/);
  }
  assert.equal(queries, 0, 'public link previews must not read home data');
});

test('app serves Apple app site association for item universal links', async (t) => {
  const server = await listen();
  t.after(() => close(server));

  const response = await fetch(`${serverBaseUrl(server)}/.well-known/apple-app-site-association`);
  const body = await response.json() as {
    applinks: {
      details: Array<{
        appID: string;
        paths: string[];
      }>;
    };
  };

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /application\/json/);
  assert.equal(body.applinks.details[0].appID, 'V6JPQCD336.com.jimgreco.stufftracker');
  assert.deepEqual(body.applinks.details[0].paths, ['/items/*']);
});

test('auth config exposes public web sign-in client ids only', async (t) => {
  const previousGoogleWebClientId = process.env.GOOGLE_WEB_CLIENT_ID;
  const previousAppleWebClientId = process.env.APPLE_WEB_CLIENT_ID;
  const previousAppStoreAppAppleId = process.env.APP_STORE_APP_APPLE_ID;
  const previousIosAppStoreUrl = process.env.IOS_APP_STORE_URL;
  process.env.GOOGLE_WEB_CLIENT_ID = 'web-google-client-id.apps.googleusercontent.com';
  process.env.APPLE_WEB_CLIENT_ID = 'com.example.stuff.web';
  process.env.APP_STORE_APP_APPLE_ID = '1234567890';
  delete process.env.IOS_APP_STORE_URL;

  const server = await listen();
  t.after(() => {
    restoreEnv('GOOGLE_WEB_CLIENT_ID', previousGoogleWebClientId);
    restoreEnv('APPLE_WEB_CLIENT_ID', previousAppleWebClientId);
    restoreEnv('APP_STORE_APP_APPLE_ID', previousAppStoreAppAppleId);
    restoreEnv('IOS_APP_STORE_URL', previousIosAppStoreUrl);
    return close(server);
  });

  const response = await fetch(`${serverBaseUrl(server)}/auth/config`);
  const body = await response.json() as {
    google_client_id: string | null;
    apple_client_id: string | null;
    ios_app_store_url: string | null;
  };

  assert.equal(response.status, 200);
  assert.equal(body.google_client_id, 'web-google-client-id.apps.googleusercontent.com');
  assert.equal(body.apple_client_id, 'com.example.stuff.web');
  assert.equal(body.ios_app_store_url, 'https://apps.apple.com/app/id1234567890');
  assert.equal('jwt_secret' in body, false);
});

async function listen(): Promise<http.Server> {
  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  return server;
}

function close(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => err ? reject(err) : resolve());
  });
}

function serverBaseUrl(server: http.Server): string {
  const address = server.address() as net.AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key];
    return;
  }

  process.env[key] = value;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
