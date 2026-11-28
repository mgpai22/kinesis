import type { Browser, BrowserType } from 'playwright';

// Playwright drives Chromium over --remote-debugging-pipe (child stdio fds 3/4). Bun on Windows
// before 1.4.4 never delivers data on those extra fds, so chromium.launch() hangs until its timeout;
// its node:http client also reports a 101 as 'response' instead of 'upgrade', so the
// --remote-debugging-port + connectOverCDP route hangs as well. Fail fast with the fix instead.
const MIN_WINDOWS_BUN = '1.4.4';

export async function launchChromium(chromium: BrowserType, args: string[] = []): Promise<Browser> {
  if (process.platform === 'win32' && typeof Bun !== 'undefined' && Bun.semver.order(Bun.version, MIN_WINDOWS_BUN) < 0) {
    throw new Error(`kinesis needs Bun >= ${MIN_WINDOWS_BUN} on Windows (found ${Bun.version}): older Bun cannot talk to Chromium there and the launch hangs. Run: bun upgrade`);
  }
  return chromium.launch({ headless: true, args });
}
