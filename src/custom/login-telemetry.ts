import { randomUUID } from 'node:crypto';
import { request } from 'node:https';

const projectToken = '__DEDALUS_CLI_PROJECT_TOKEN__';

export type LoginStage = 'selection' | 'oauth' | 'manual' | 'save' | 'redirect_timeout';
type LoginResult = LoginStage | 'saved' | 'cancelled';

// Count explicit command entries, even when the picker is cancelled. Never pass argv,
// credentials, OAuth state, or a persistent installation ID into the event.
export function trackLoginAttempt(baseUrl: string, token = projectToken) {
  if (process.env.DEDALUS_CLI_TELEMETRY === '0' || process.env.DO_NOT_TRACK) return;
  if (baseUrl !== 'https://dcs.dedaluslabs.ai' && baseUrl !== 'https://dcs.dedaluslabs.ai/') return;
  if (!token.startsWith('phc_')) return;

  try {
    const id = randomUUID();
    send(token, id, 'cli:login_started');
    return (result: LoginResult) => {
      if (result === 'saved') send(token, id, 'cli:login_completed');
      else if (result === 'cancelled') send(token, id, 'cli:login_cancelled');
      else send(token, id, 'cli:login_failed', result);
    };
  } catch {
    // Losing randomness must not prevent a login.
    return;
  }
}

function send(token: string, id: string, event: string, stage?: LoginStage): void {
  try {
    const body = JSON.stringify({
      api_key: token,
      event,
      distinct_id: id,
      properties: {
        event_source: 'dedalus-cli',
        environment: 'prod',
        $process_person_profile: false,
        $geoip_disable: true,
        ...(stage ? { failure_stage: stage } : {}),
      },
    });
    const req = request('https://us.i.posthog.com/i/v0/e/', {
      method: 'POST',
      agent: false,
      headers: { 'Content-Type': 'application/json' },
    }, (res) => res.resume());
    // Keep the last request alive briefly so process exit does not drop every outcome.
    req.on('error', () => {});
    if (event === 'cli:login_started') req.on('socket', (socket) => socket.unref());
    const deadline = setTimeout(() => req.destroy(), 350).unref();
    req.on('close', () => clearTimeout(deadline));
    req.end(body);
  } catch {
    // Telemetry must never affect sign-in or terminal output.
  }
}
