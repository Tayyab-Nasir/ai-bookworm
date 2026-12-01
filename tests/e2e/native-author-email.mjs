/** Test a real invited author's email links against a disposable GoTrue and Mailpit. */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { childEnvironment, localFetch, localStatus, nativeWebEnvironment, requireNativeAuthorRunner } from './native-author-files-guard.mjs';

requireNativeAuthorRunner();
assert.equal(process.env.NODE_ENV, 'production');
const [stack, network] = process.argv.slice(2);
assert.match(network, /^[a-f0-9]{64}$/);
function command(executable, args) {
  return execFileSync(executable, args, { env: childEnvironment(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

const [details] = JSON.parse(command('docker', ['network', 'inspect', network]));
const ids = Object.keys(details.Containers ?? {});
assert.ok(ids.length >= 4);
for (const id of ids) {
  const [container] = JSON.parse(command('docker', ['inspect', id]));
  assert.equal(container.Config.Labels['com.supabase.cli.project'], 'bookworm-author-email-ci');
  for (const bindings of Object.values(container.NetworkSettings.Ports ?? {})) {
    for (const binding of bindings ?? []) assert.equal(binding.HostIp, '127.0.0.1');
  }
}

const setup = localStatus(command('supabase', ['status', '--workdir', stack, '-o', 'json']));
const webOrigin = 'http://127.0.0.1:4398';
const mailOrigin = 'http://127.0.0.1:55324';
const origins = new Set([setup.url, webOrigin, mailOrigin]);
globalThis.fetch = localFetch(origins);
Object.assign(process.env, { APP_URL: webOrigin, SUPABASE_URL: setup.url, SUPABASE_ANON_KEY: setup.anonKey,
  SUPABASE_SERVICE_ROLE_KEY: setup.serviceKey, REDIS_URL: 'redis://127.0.0.1:59998',
  QDRANT_URL: 'http://127.0.0.1:59999', LOG_LEVEL: 'error' });
const { buildApp } = await import('../../services/api/src/app.ts');
const api = await buildApp();
const apiOrigin = await api.listen({ host: '127.0.0.1', port: 0 });
origins.add(apiOrigin);
const web = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', 'apps/web', '-H', '127.0.0.1', '-p', '4398'],
  { env: nativeWebEnvironment(setup, webOrigin, apiOrigin), stdio: 'ignore' });
const webStopped = new Promise(resolve => web.once('close', resolve));
const email = randomUUID() + '@bookworm.local.test';
const originalPassword = 'Original-' + randomUUID();
const newPassword = 'Recovered-' + randomUUID();
const options = { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } };

async function seedInvitation() {
  const ownerEmail = randomUUID() + '@bookworm.local.test';
  const ownerPassword = randomUUID();
  const service = createClient(setup.url, setup.serviceKey, options);
  const owner = createClient(setup.url, setup.anonKey, options);
  const created = await service.auth.admin.createUser({ email: ownerEmail, email_confirm: true, password: ownerPassword });
  assert.ok(!created.error, 'Owner fixture creation failed');
  const login = await owner.auth.signInWithPassword({ email: ownerEmail, password: ownerPassword });
  assert.ok(login.data.session, 'Owner sign-in failed');
  async function post(path, body) {
    const response = await fetch(apiOrigin + '/v1' + path, { method: 'POST',
      headers: { authorization: 'Bearer ' + login.data.session.access_token, 'content-type': 'application/json' },
      body: JSON.stringify(body) });
    assert.equal(response.status, 201);
    return response.json();
  }
  const workspace = await post('/workspaces', { name: 'Pilot authors', slug: 'pilot-' + randomUUID() });
  const invitation = await post('/workspaces/' + workspace.id + '/invitations', { email, role: 'writer' });
  const url = new URL(invitation.acceptanceUrl);
  assert.ok(url.origin === webOrigin && url.pathname === '/team/accept' && url.hash.startsWith('#token='));
  return { url, workspaceId: workspace.id };
}

async function readMailLink(type) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const listing = await fetch(mailOrigin + '/api/v1/messages');
    assert.equal(listing.status, 200);
    for (const message of (await listing.json()).messages) {
      if (!message.To.some(contact => contact.Address === email)) continue;
      const detail = await fetch(mailOrigin + '/api/v1/message/' + encodeURIComponent(message.ID));
      assert.equal(detail.status, 200);
      const { HTML } = await detail.json();
      for (const [, href] of HTML.matchAll(/href=["']([^"']+)["']/gi)) {
        const link = new URL(href.replaceAll('&amp;', '&'), webOrigin);
        if (link.pathname !== '/auth/v1/verify' || link.searchParams.get('type') !== type) continue;
        assert.ok(link.origin === setup.url && !link.username && !link.password, 'Unexpected verification origin');
        const target = new URL(link.searchParams.get('redirect_to'));
        assert.ok(target.origin === webOrigin && target.pathname === '/auth/callback', 'Unexpected email callback');
        return link.href;
      }
    }
    await delay(300);
  }
  throw new Error('Expected test email did not arrive');
}

let browser;
let stage = 'production web startup';
function checking(label) {
  stage = label;
  console.log('CHECK ' + label);
}
async function freshContext() {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  context.on('response', response => {
    const url = new URL(response.url());
    if ([webOrigin, setup.url].includes(url.origin) && [
      '/api/auth/signup', '/auth/v1/verify', '/auth/callback', '/api/auth/forgot-password',
      '/api/auth/reset-password', '/api/auth/login', '/api/backend/v1/workspaces/invitations/accept',
    ].includes(url.pathname)) console.log('HTTP ' + response.status() + ' ' + url.pathname);
  });
  await context.route('**/*', route => {
    const origin = new URL(route.request().url()).origin;
    return [webOrigin, setup.url].includes(origin) ? route.continue() : route.abort();
  });
  return context;
}
async function verifyWriter(page, id) {
  // Chromium owns the Secure loopback cookies used by the production web app.
  const identity = await page.evaluate(async workspaceId => {
    const session = await fetch('/api/auth/session');
    if (!session.ok) return { sessionStatus: session.status };
    const { user } = await session.json();
    const result = await fetch('/api/backend/v1/workspaces/' + workspaceId + '/members');
    const rows = result.ok ? (await result.json()).members : [];
    return { sessionStatus: session.status, membersStatus: result.status, id: user.id, email: user.email,
      roles: rows.filter(row => row.user_id === user.id).map(row => row.role) };
  }, id);
  assert.equal(identity.sessionStatus, 200);
  assert.equal(identity.membersStatus, 200);
  assert.ok(identity.email === email);
  assert.deepEqual(identity.roles, ['writer']);
  return identity.id;
}
try {
  await expect.poll(async () => {
    try { return (await fetch(webOrigin + '/login')).status; } catch { return 0; }
  }, { timeout: 60_000 }).toBe(200);
  checking('owner creates a workspace invitation');
  const invitation = await seedInvitation();
  browser = await chromium.launch({ channel: 'chromium' });
  const context = await freshContext();
  const page = await context.newPage();
  checking('new author submits signup from the invitation');
  await page.goto(invitation.url.href);
  await page.getByRole('link', { name: 'Sign in to continue' }).click();
  await page.getByRole('link', { name: 'Create an account', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Pilot author');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(originalPassword);
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  const resume = page.getByRole('link', { name: 'Continue to your invitation' });
  await expect(resume).toBeVisible();
  assert.equal(await page.evaluate(async () => (await fetch('/api/auth/session')).status), 401);
  checking('author opens delivered confirmation in a second tab');
  const callback = await context.newPage();
  await callback.goto(await readMailLink('signup'));
  await expect(callback.getByText(/Open the original invitation link again/)).toBeVisible();
  checking('author accepts in the original tab and receives writer membership');
  await resume.click();
  await page.getByRole('button', { name: 'Accept and join workspace' }).click();
  await expect(page.getByRole('link', { name: 'Open the team workspace' })).toBeVisible();
  const authorId = await verifyWriter(page, invitation.workspaceId);
  await context.close();

  checking('signed-out author requests password recovery');
  const recovery = await freshContext();
  const request = await recovery.newPage();
  await request.goto(webOrigin + '/login?next=%2Fteam%2Faccept');
  await request.getByRole('link', { name: 'Forgot?' }).click();
  const send = request.getByRole('button', { name: 'Send reset email' });
  await expect(send).toBeVisible();
  await request.getByLabel('Email', { exact: true }).fill(email);
  await send.click();
  await expect(request.getByRole('status').filter({ hasText: /password-reset email/ })).toBeVisible();
  checking('author opens delivered recovery and saves new password');
  const reset = await recovery.newPage();
  await reset.goto(await readMailLink('recovery'));
  await expect(reset.getByRole('button', { name: 'Update password' })).toBeVisible();
  await reset.getByLabel('Password', { exact: true }).fill(newPassword);
  await reset.getByLabel('Confirm new password').fill(newPassword);
  await reset.getByRole('button', { name: 'Update password' }).click();
  await expect(reset.getByText(/Open the original invitation link again/)).toBeVisible();
  await recovery.close();

  checking('fresh sign-in with changed password retains the same membership');
  const signedIn = await freshContext();
  const login = await signedIn.newPage();
  await login.goto(webOrigin + '/login?next=%2Fteam%2Faccept');
  await login.getByLabel('Email', { exact: true }).fill(email);
  await login.getByLabel('Password', { exact: true }).fill(newPassword);
  await login.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(login.getByText(/Open the original invitation link again/)).toBeVisible();
  assert.equal(await verifyWriter(login, invitation.workspaceId), authorId);
  console.log('PASS delivered signup and recovery links, workspace invitation, same writer after fresh login');
} catch (error) {
  // Navigation errors and Playwright call traces may contain single-use email links.
  const status = error?.operator === 'strictEqual' && typeof error.actual === 'number' ? ' (HTTP ' + error.actual + ')' : '';
  console.error('FAIL ' + stage + status);
  process.exitCode = 1;
} finally {
  await browser?.close();
  web.kill('SIGTERM');
  await webStopped;
  await api.close();
}
