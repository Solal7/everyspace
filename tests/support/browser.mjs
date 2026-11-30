// Set E2E_BROWSER to chromium, webkit, or firefox before running npm run e2e.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
function loadPlaywright() {
  try { return require('playwright'); } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    const globalModules = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
    return createRequire(path.join(globalModules, 'package.json'))('playwright');
  }
}

export const browserName = process.env.E2E_BROWSER || 'chromium';
if (!['chromium', 'webkit', 'firefox'].includes(browserName)) {
  throw new Error(`Unknown E2E_BROWSER "${browserName}". Use chromium, webkit, or firefox.`);
}

export const launchBrowser = () => loadPlaywright()[browserName].launch();

// Safari uses Option–Tab to visit links and controls with its default keyboard settings.
export const tabKey = (backwards = false) =>
  `${browserName === 'webkit' ? 'Alt+' : ''}${backwards ? 'Shift+' : ''}Tab`;

// Verify the downloads themselves. Some engines do not log an aborted module
// request to the console, even though loading the module failed.
export async function blockHostHelpers(page) {
  const modules = ['/core/advisor.js', '/core/data/channel-capabilities.js', '/core/listing-kit.js'];
  const failed = [];
  page.on('requestfailed', (request) => failed.push(new URL(request.url()).pathname));
  await page.route((url) => modules.some((file) => url.pathname.endsWith(file)), (route) => route.abort());
  return {
    failed,
    // Every blocked module failed, and nothing else did. A module may fail more than once: other helper modules import it too.
    allFailed: () => failed.every((url) => modules.some((file) => url.endsWith(file))) && modules.every((file) => failed.some((url) => url.endsWith(file))),
  };
}
