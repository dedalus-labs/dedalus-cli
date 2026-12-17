"""Exercise the real picker against a pseudo-terminal after `npm run build`."""

import errno
import json
import os
import pty
import select
import subprocess
import time


SCRIPT = """
import { pickSSHMachine } from './dist/esm/custom/ssh-picker.js';
import { browseFleet } from './dist/esm/custom/tui.js';
const mode = process.argv[1];
let calls = 0;
const api = {listMachines: (_cursor, signal) => mode.endsWith('loading')
  ? new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  : mode === 'fleet-empty' ? Promise.resolve({items: null})
  : mode === 'fleet-refresh' && calls++ ? Promise.resolve({items: [
    {machine_id: '00000000-0000-4000-8000-000000000002', name: 'updated', phase: 'running'},
    {machine_id: '00000000-0000-4000-8000-000000000001', name: 'alpha', phase: 'running'},
  ]})
  : Promise.resolve({items: [
    {machine_id: '00000000-0000-4000-8000-000000000001', name: 'alpha', phase: 'running'},
    {machine_id: '00000000-0000-4000-8000-000000000002', name: 'beta', phase: 'sleeping'},
  ], next_cursor: null})};
const selected = await (mode.startsWith('fleet') ? browseFleet(api) : pickSSHMachine(api));
console.log('RESULT:' + JSON.stringify({selected: selected ?? null, raw: process.stdin.isRaw}));
"""


def scenario(name, mode, keys, expected):
    master, slave = pty.openpty()
    process = subprocess.Popen(
        ['node', '--input-type=module', '-e', SCRIPT, mode],
        stdin=slave, stdout=slave, stderr=slave,
    )
    os.close(slave)
    transcript = b''
    sent = False
    deadline = time.monotonic() + 5
    try:
        while time.monotonic() < deadline:
            if not select.select([master], [], [], 0.1)[0]:
                if process.poll() is not None:
                    break
                continue
            try:
                chunk = os.read(master, 65536)
            except OSError as error:
                if error.errno == errno.EIO:
                    break
                raise
            if not chunk:
                break
            transcript += chunk
            if mode.startswith('fleet'):
                if not sent and (b'beta' in transcript or b'No machines' in transcript or
                                 (mode == 'fleet-loading' and b'Loading machines' in transcript)):
                    os.write(master, keys)
                    sent = True
                if mode == 'fleet-refresh' and b'updated' in transcript:
                    os.write(master, b's')
                    mode = 'fleet-done'
            elif not sent and ((mode == 'loading' and b'Loading machines' in transcript) or
                               b'00000000-0000-4000-8000-000000000002' in transcript):
                os.write(master, keys)
                sent = True
        process.wait(timeout=1)
        assert process.returncode == 0, transcript.decode()
        assert sent, transcript.decode()
        result = transcript.decode().split('RESULT:', 1)[1].splitlines()[0]
        assert json.loads(result) == {'selected': expected, 'raw': False}, result
        assert b'\x1b[?25h\x1b[?1049l' in transcript, 'terminal not restored'
        print(f'{name}: passed')
        return transcript.decode()
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
        os.close(master)


scenario('search and Enter select stable ID', 'ready', b'beta\r', '00000000-0000-4000-8000-000000000002')
scenario('arrow keys select machine', 'ready', b'\x1b[B\x1b[A\x1b[B\r', '00000000-0000-4000-8000-000000000002')
scenario('Escape cancels', 'ready', b'\x1b', None)
scenario('Ctrl-C cancels', 'ready', b'\x03', None)
scenario('Escape aborts pending request', 'loading', b'\x1b', None)

fleet = scenario('fleet details and SSH', 'fleet', b'\x1b[B\rs', '00000000-0000-4000-8000-000000000002')
assert 'Autosleep' in fleet and 'sleeping' in fleet
scenario('fleet keeps selection across reorder', 'fleet-refresh', b'\x1b[B', '00000000-0000-4000-8000-000000000002')
scenario('empty fleet', 'fleet-empty', b'q', None)
scenario('quit during fleet load', 'fleet-loading', b'\x03', None)
