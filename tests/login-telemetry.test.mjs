import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { test } from 'node:test';

const require = createRequire(resolve(process.env.CLI_PACKAGE_ROOT ?? '.', 'dist/cjs/index.js'));
const prod = 'https://dcs.dedaluslabs.ai';
const token = 'phc_unit_test_only';

function setup(t) {
  const old = process.env;
  process.env = { DEDALUS_API_KEY: 'never-send-this' };
  t.after(() => { process.env = old; });
  const sent = [];
  const transport = t.mock.method(https, 'request', (url, options) => {
    const req = new EventEmitter();
    req.end = (body) => {
      sent.push({ url, options, body: JSON.parse(body) });
      req.emit('error', new Error('offline'));
      req.emit('close');
    };
    return req;
  });
  const telemetry = require('./custom/login-telemetry.js');
  return { sent, transport, telemetry };
}

test('one start by default per invocation, including early errors, with no caller data', async (t) => {
  const { sent, telemetry } = setup(t);
  const send = telemetry.trackLoginAttempt;
  t.mock.method(telemetry, 'trackLoginAttempt', (url) => send(url, token));
  const { runLogin } = require('./cli/login.js');
  for (const url of [prod, prod + '/']) {
    await assert.rejects(runLogin({ methods: [] }, url, 'sensitive-input', 'login'), /Unknown sign-in flow/);
  }
  assert.equal(sent.length, 4);
  const events = sent.map(({ body }) => body.event);
  assert.deepEqual(events, ['cli:login_started', 'cli:login_failed', 'cli:login_started', 'cli:login_failed']);
  for (const { url, options, body } of sent) {
    assert.equal(url, 'https://us.i.posthog.com/i/v0/e/');
    assert.equal(options.method, 'POST');
    assert.deepEqual(options.headers, { 'Content-Type': 'application/json' });
    assert.match(body.distinct_id, /^[a-f0-9-]{36}$/);
    assert.deepEqual(body, {
      api_key: token, event: body.event, distinct_id: body.distinct_id,
      properties: { environment: 'prod', event_source: 'dedalus-cli',
        $process_person_profile: false, $geoip_disable: true,
        ...(body.event === 'cli:login_failed' ? { failure_stage: 'selection' } : {}) },
    });
  }
  assert.equal(sent[0].body.distinct_id, sent[1].body.distinct_id);
  assert.equal(sent[2].body.distinct_id, sent[3].body.distinct_id);
  assert.notEqual(sent[0].body.distinct_id, sent[2].body.distinct_id);
});

test('no requests on opt-out, with DNT, without configuration or outside production', (t) => {
  const { transport, telemetry: { trackLoginAttempt } } = setup(t);
  trackLoginAttempt(prod, '');
  trackLoginAttempt(prod, 'phx_private');
  trackLoginAttempt('https://other.invalid', token);
  trackLoginAttempt(prod + '?secret=x', token);
  process.env.DO_NOT_TRACK = '1';
  trackLoginAttempt(prod, token);
  process.env.DEDALUS_CLI_TELEMETRY = '1';
  trackLoginAttempt(prod, token);
  delete process.env.DO_NOT_TRACK;
  process.env.DEDALUS_CLI_TELEMETRY = '0';
  trackLoginAttempt(prod, token);
  assert.equal(transport.mock.callCount(), 0);
});

test('unavailable transport cannot throw into login', (t) => {
  const { transport, telemetry } = setup(t);
  transport.mock.mockImplementation(() => { throw new Error('offline'); });
  telemetry.trackLoginAttempt(prod, token);
  assert.equal(transport.mock.callCount(), 1);
});

test('a local save is required for completion and a failed save stays a failure', async (t) => {
  const { sent, telemetry } = setup(t);
  const send = telemetry.trackLoginAttempt;
  t.mock.method(telemetry, 'trackLoginAttempt', (url) => send(url, token));
  const { runLogin } = require('./cli/login.js');
  const credentials = require('./cli/credentials.js');
  const save = t.mock.method(credentials, 'writeProfile', () => 'file');
  const auth = { methods: [{ kind: 'token', name: 'api-key', prompt: '', clientKey: 'key' }],
    requirements: [], storeName: 'test', storeEnv: 'TEST', backend: 'file' };
  const input = process.stdin;
  const tty = Object.getOwnPropertyDescriptor(input, 'isTTY');
  const raw = Object.getOwnPropertyDescriptor(input, 'setRawMode');
  t.after(() => {
    if (tty) Object.defineProperty(input, 'isTTY', tty);
    else delete input.isTTY;
    if (raw) Object.defineProperty(input, 'setRawMode', raw);
    else delete input.setRawMode;
  });
  Object.defineProperty(input, 'isTTY', { configurable: true, value: true });
  Object.defineProperty(input, 'setRawMode', { configurable: true, value() {} });
  t.mock.method(input, 'resume', () => input);
  t.mock.method(input, 'pause', () => input);
  t.mock.method(input, 'setEncoding', () => input);
  const login = (data) => {
    const result = runLogin(auth, prod, 'api-key', 'login');
    queueMicrotask(() => input.emit('data', data));
    return result;
  };
  await assert.rejects(login('\u0003'), /Cancelled/);
  assert.equal(sent[1].body.event, 'cli:login_cancelled');
  assert.equal(save.mock.callCount(), 0);
  await login('secret-material\n');
  assert.equal(sent[3].body.event, 'cli:login_completed');
  save.mock.mockImplementation(() => { throw new Error('secret-material'); });
  await assert.rejects(login('secret-material\n'), /secret-material/);
  assert.equal(sent[5].body.event, 'cli:login_failed');
  assert.equal(sent[5].body.properties.failure_stage, 'save');
  assert.equal(sent.length, 6);
  assert.ok(!JSON.stringify(sent).includes('secret-material'));
});
