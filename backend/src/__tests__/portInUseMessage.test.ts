import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

// The "port already in use" message (index.ts) used to tell everyone to run
// `taskkill /F /IM node.exe /T`: Windows only, and it ends EVERY Node process
// on the machine, not just the one holding the port. Production runs on
// Linux. The message now says what happened and what to do, on any system.

describe('port already in use message', () => {
  it('names the port and suggests nothing platform-specific', async () => {
    const { portInUseMessage } = await import('../utils/portInUseMessage');
    const text = portInUseMessage(4000);

    expect(text).toContain('4000');
    expect(text).not.toMatch(/taskkill|node\.exe|\/IM\b|lsof|kill -9|netstat/i);
    expect(text).toMatch(/PORT/);
  });

  it('index.ts uses it and no longer mentions taskkill', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../index.ts'), 'utf8');
    expect(source).toContain('portInUseMessage(');
    expect(source).not.toMatch(/taskkill/i);
  });
});
