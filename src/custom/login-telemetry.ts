import { randomUUID } from 'node:crypto';
import { request } from 'node:https';

const projectToken = '__DEDALUS_CLI_PROJECT_TOKEN__';

// Count explicit command entries, even when the picker is cancelled. Never pass argv,
// credentials, OAuth state, or a persistent installation ID into the event.
export function trackLoginAttempt(baseUrl: string, token = projectToken): void {
  if (process.env.DEDALUS_CLI_TELEMETRY === '0' || process.env.DO_NOT_TRACK) return;
  if (baseUrl !== 'https://dcs.dedaluslabs.ai' && baseUrl !== 'https://dcs.dedaluslabs.ai/') return;
  if (!token.startsWith('phc_')) return;

  try {
    const body = JSON.stringify({
      api_key: token,
      event: 'cli:login_started',
      distinct_id: randomUUID(),
      properties: {
        event_source: 'dedalus-cli',
        environment: 'prod',
        $process_person_profile: false,
        $geoip_disable: true,
      },
    });
    const req = request('https://us.i.posthog.com/i/v0/e/', {
      method: 'POST',
      agent: false,
      headers: { 'Content-Type': 'application/json' },
    }, (res) => res.resume());
    // No redirects, retries or waiting on exit. Include DNS and TLS in the deadline.
    req.on('error', () => {});
    req.on('socket', (socket) => socket.unref());
    const deadline = setTimeout(() => req.destroy(), 800).unref();
    req.on('close', () => clearTimeout(deadline));
    req.end(body);
  } catch {
    // Telemetry must never affect sign-in or terminal output.
  }
}
