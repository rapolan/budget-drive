/**
 * The message printed when the backend can't start because its port is
 * taken (index.ts, EADDRINUSE). The same on every system: it used to suggest
 * `taskkill /F /IM node.exe /T`, a Windows-only command that also ends every
 * other Node process on the machine. Production runs on Linux.
 */
export const portInUseMessage = (port: number | string): string =>
  [
    `Port ${port} is already in use, so the server could not start.`,
    'Another copy of the backend (or another program) is probably still running on it.',
    `Stop that process, or set PORT to a free port (for example in backend/.env), then start the server again.`,
  ].join('\n');
