import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { validateScanUrl } from './scanner-core.ts';
import type { LinkTagType } from '../types/linkpulse.ts';

const SPA_RENDER_TIMEOUT_MS = 8_000;
const SPA_NETWORK_IDLE_MS = 3_500;
const MAX_JS_FALLBACK_BUNDLES = 3;
const MAX_JS_BUNDLE_BYTES = 800_000;

function findBrowserExecutable(): string | null {
  const envCandidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    process.env.CHROME_PATH,
    process.env.PUPPETEER_EXECUTABLE_PATH,
  ].filter((v): v is string => Boolean(v && v.trim()));

  for (const candidate of envCandidates) {
    if (fs.existsSync(candidate.trim())) return candidate.trim();
  }

  const localAppData = process.env.LOCALAPPDATA || '';
  const systemCandidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          localAppData ? path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/google-chrome-stable',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/snap/bin/chromium',
          ];

  for (const candidate of systemCandidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }

  try {
    const pwPath = chromium.executablePath();
    if (pwPath && fs.existsSync(pwPath)) return pwPath;
  } catch {
    // Playwright browser binary not installed
  }

  return null;
}

export function isHeadlessBrowserAvailable(): boolean {
  return findBrowserExecutable() !== null;
}

/**
 * Renders a CSR/SPA page in headless Chromium/Chrome/Edge so JS-injected
 * <a> links and <img> tags become visible in the DOM. Returns null if no
 * browser binary is available or if rendering fails.
 */
export async function renderSpaHtml(targetUrl: string): Promise<string | null> {
  const executablePath = findBrowserExecutable();
  if (!executablePath) {
    return null;
  }

  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  try {
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
      ],
    });

    const context = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 800 },
    });

    const page = await context.newPage();

    // Anti-SSRF guard & bandwidth optimization for sub-requests inside headless browser
    await page.route('**/*', async (route) => {
      const req = route.request();
      const reqUrl = req.url();
      const resType = req.resourceType();

      if (resType === 'media' || resType === 'font') {
        await route.abort();
        return;
      }

      if (reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
        await route.continue();
        return;
      }

      const check = validateScanUrl(reqUrl);
      if (!check.ok) {
        await route.abort();
        return;
      }

      await route.continue();
    });

    await page.goto(targetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: SPA_RENDER_TIMEOUT_MS,
    });

    try {
      await page.waitForLoadState('networkidle', { timeout: SPA_NETWORK_IDLE_MS });
    } catch {
      // SPAs with polling/analytics may stay busy; brief extra hydration pause
      await page.waitForTimeout(600);
    }

    const renderedHtml = await page.content();
    await context.close();
    return renderedHtml;
  } catch (err) {
    console.warn('[SPA Renderer] No se pudo renderizar con navegador headless:', (err as Error).message);
    return null;
  } finally {
    if (browser) {
      try {
        await browser.close();
      } catch {
        // ignore close errors
      }
    }
  }
}

/**
 * Lightweight fallback when no headless browser is installed (e.g. Render Free):
 * inspects up to 3 same-origin JS bundles for explicit image URLs.
 */
export async function extractImageUrlsFromJsBundles(
  html: string,
  baseUrl: string,
): Promise<Array<{ url: string; tag_type: LinkTagType }>> {
  let origin: string;
  try {
    origin = new URL(baseUrl).origin;
  } catch {
    return [];
  }

  const scriptRegex = /<script\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  const bundleUrls: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = scriptRegex.exec(html)) !== null) {
    const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!raw) continue;
    try {
      const resolved = new URL(raw, baseUrl);
      if (resolved.origin === origin) {
        bundleUrls.push(resolved.toString());
      }
    } catch {
      // ignore invalid script src
    }
  }

  // Prioritize app/page/index/main bundles over vendor/webpack/polyfill chunks
  const prioritized = bundleUrls.sort((a, b) => {
    const score = (u: string) =>
      /(page|app|index|main|home)/i.test(u) ? 0 : /(webpack|polyfill|framework|vendor)/i.test(u) ? 2 : 1;
    return score(a) - score(b);
  });

  const found = new Set<string>();
  const results: Array<{ url: string; tag_type: LinkTagType }> = [];
  const imgUrlRegex = /(["'`])((?:https?:\/\/|\/)[^\s"'`<>\\]{4,240}\.(?:png|jpe?g|webp|svg|avif)(?:\?[^\s"'`<>\\]{1,120})?)\1/gi;

  await Promise.all(
    prioritized.slice(0, MAX_JS_FALLBACK_BUNDLES).map(async (jsUrl) => {
      try {
        const resp = await fetch(jsUrl, {
          method: 'GET',
          signal: AbortSignal.timeout(4_000),
        });
        if (!resp.ok) return;
        const text = (await resp.text()).slice(0, MAX_JS_BUNDLE_BYTES);
        let m: RegExpExecArray | null;
        while ((m = imgUrlRegex.exec(text)) !== null) {
          const rawImg = m[2];
          if (!rawImg || rawImg.startsWith('//')) continue;
          try {
            const abs = new URL(rawImg, baseUrl).toString();
            const check = validateScanUrl(abs);
            if (!check.ok) continue;
            if (found.has(abs)) continue;
            found.add(abs);
            results.push({ url: abs, tag_type: 'img' });
          } catch {
            // ignore malformed match
          }
        }
      } catch {
        // ignore bundle fetch failures
      }
    }),
  );

  return results.slice(0, 40);
}
