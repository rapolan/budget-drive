import base from './playwright.fit-the-screen.config';
export default { ...base, use: { ...base.use, launchOptions: { ...(base.use as any)?.launchOptions, executablePath: '/opt/pw-browsers/chromium' } } };
