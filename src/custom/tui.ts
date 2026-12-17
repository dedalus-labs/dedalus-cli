import { emitKeypressEvents, type Key } from 'node:readline';
import type { MachineAPI } from './machines.js';
import { loadFleet, type FleetMachine } from './ssh-picker.js';

const clean = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/gu, '')
    : '—';

export const renderFleet = (
  machines: FleetMachine[],
  cursor: number,
  details: boolean,
  rows: number,
  columns: number,
): string => {
  const width = Math.max(1, columns - 1);
  const selected = machines[cursor];
  const lines = [`Dedalus  /  Machines    ${machines.length}`, ''];
  if (!selected) {
    lines.push('No machines. Run dedalus machines create.');
  } else if (details) {
    const m = selected.details;
    if (rows < 14) {
      lines.pop();
      lines.push(
        clean(selected.id),
        `${clean(selected.status)} → ${clean(m.desired_state)}`,
        `${clean(m.vcpu)} vCPU   ${clean(m.memory_mib)} MiB   ${clean(m.storage_gib)} GiB`,
        `Autosleep   ${clean(m.autosleep_seconds)} s`,
        `Created     ${clean(m.created_at)}`,
      );
    } else {
      lines.push(clean(selected.name || selected.id));
      if (selected.name) lines.push(clean(selected.id));
      lines.push(
        '',
        `Phase       ${clean(selected.status)}`,
        `Desired     ${clean(m.desired_state)}`,
        `CPU         ${clean(m.vcpu)} vCPU`,
        `Memory      ${clean(m.memory_mib)} MiB`,
        `Storage     ${clean(m.storage_gib)} GiB`,
        `Autosleep   ${clean(m.autosleep_seconds)} s`,
        `Created     ${clean(m.created_at)}`,
      );
    }
  } else {
    const count = Math.max(1, rows - 5);
    const start = Math.max(0, cursor - count + 1);
    const column = width >= 76 ? 38 : Math.max(8, width - 21);
    const row = (name: string, phase: string, cpu: string, memory: string) =>
      name.slice(0, column - 1).padEnd(column) +
      phase.padEnd(19) +
      (width >= 76 ? cpu.padEnd(7) + memory : '');
    lines.push('  ' + row('MACHINE', 'PHASE', 'VCPU', 'MEM MiB'));
    for (const [i, machine] of machines.slice(start, start + count).entries()) {
      lines.push(
        (start + i === cursor ? '> ' : '  ') +
          row(
            clean(machine.name || machine.id),
            clean(machine.status),
            clean(machine.details.vcpu),
            clean(machine.details.memory_mib),
          ),
      );
    }
  }
  const footer =
    width < 42
      ? details
        ? 'Esc back  q quit'
        : '↑↓  Enter  s SSH  q quit'
      : details
        ? 'Esc back   s SSH   q quit'
        : '↑↓ select   Enter details   s SSH   q quit';
  return [...lines.slice(0, Math.max(0, rows - 2)), '', footer]
    .map((line, index) => {
      const clipped = line.slice(0, width);
      if (process.env.NO_COLOR) return clipped;
      if (index === 0) return `\x1b[1;36m${clipped}\x1b[0m`;
      if (!details && line.startsWith('> ')) return `\x1b[7m${clipped.padEnd(width)}\x1b[0m`;
      if (line === footer) return `\x1b[36m${clipped}\x1b[0m`;
      return clipped;
    })
    .join('\n');
};

export const browseFleet = (api: MachineAPI, initial?: string): Promise<string | undefined> => {
  const input = process.stdin;
  const output = process.stderr;
  const controller = new AbortController();
  const wasRaw = input.isRaw;
  const wasFlowing = input.readableFlowing;
  return new Promise((resolve, reject) => {
    let timer: NodeJS.Timeout | undefined;
    let machines: FleetMachine[] = [];
    let selected = initial;
    let details = false;
    let loading = true;
    const cursor = () => machines.findIndex((machine) => machine.id === selected);
    const render = () => {
      const view = loading
        ? 'Loading machines…   q quit'
        : renderFleet(machines, cursor(), details, output.rows || 24, output.columns || 80);
      output.write('\x1b[H\x1b[2J' + view);
    };
    const finish = (id?: string, error?: unknown) => {
      if (controller.signal.aborted) return;
      controller.abort();
      clearTimeout(timer);
      input.off('keypress', onKey);
      input.off('end', onEnd);
      input.off('error', onError);
      output.off('resize', render);
      process.off('SIGTERM', onEnd);
      process.off('SIGINT', onEnd);
      input.setRawMode(wasRaw);
      if (!wasFlowing) input.pause();
      output.write('\x1b[?25h\x1b[?1049l');
      if (error) reject(error);
      else resolve(id);
    };
    const onEnd = () => finish();
    const onError = (error: unknown) => finish(undefined, error);
    const onKey = (text: string, key: Key) => {
      if (text === 'q' || (key.ctrl && key.name === 'c')) return finish();
      if (key.name === 'escape') {
        if (!details) return finish();
        details = false;
      } else if (loading || !selected) return;
      else if (text === 's') return finish(selected);
      else if (key.name === 'return') details = !details;
      else if (!details && (key.name === 'up' || key.name === 'down')) {
        selected = machines[cursor() + (key.name === 'up' ? -1 : 1)]?.id ?? selected;
      }
      render();
    };
    const refresh = async () => {
      machines = await loadFleet(api, controller.signal);
      if (controller.signal.aborted) return;
      if (cursor() < 0) {
        details = false;
        selected = machines[0]?.id;
      }
      loading = false;
      render();
      timer = setTimeout(() => void refresh().catch(onError), 3000);
    };
    emitKeypressEvents(input);
    input.setRawMode(true);
    input.on('keypress', onKey);
    input.once('end', onEnd);
    input.once('error', onError);
    output.on('resize', render);
    process.once('SIGTERM', onEnd);
    process.once('SIGINT', onEnd);
    input.resume();
    output.write('\x1b[?1049h\x1b[?25l');
    render();
    void refresh().catch(onError);
  });
};
