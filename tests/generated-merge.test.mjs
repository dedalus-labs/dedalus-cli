import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

test('regeneration preserves customizations and carries the generated parent forward', () => {
  execFileSync('python3', ['tests/fixtures/generated-merge.py'], { timeout: 15000 });
});
