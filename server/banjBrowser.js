import { chromium } from "playwright-core";

const SITE_ORIGIN = "https://banj.ht";
const MAX_PAGE_BYTES = 2_000_000;
const MAX_PAGE_TEXT = 28_000;
let browserPromise;

function parseBanjUrl(input) {
  if (typeof input !== "string" || !input.trim() || input.length > 2_000) {
    throw new TypeError("The BANJ URL must contain 1–2,000 characters.");
  }
  const url = new URL(input, SITE_ORIGIN);
  if (url.protocol !== "https:" || url.hostname !== "banj.ht" || url.port || url.username || url.password) {
    throw new Error("Agents may only visit public HTTPS pages on banj.ht.");
  }
  return url;
}

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = chromium.launch({
      executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome",
      headless: true,
    }).catch((error) => {
      browserPromise = undefined;
      throw error;
    });
  }
  return browserPromise;
}

export async function visitBanjPage(input) {
  const url = parseBanjUrl(input);
  const browser = await getBrowser();
  const page = await browser.newPage({ serviceWorkers: "block" });
  try {
    await page.route("**/*", (route) => {
      let requestUrl;
      try {
        requestUrl = new URL(route.request().url());
      } catch {
        return route.abort();
      }
      if (route.request().method() !== "GET"
          || requestUrl.protocol !== "https:"
          || requestUrl.hostname !== "banj.ht"
          || requestUrl.port) {
        return route.abort();
      }
      return route.continue();
    });
    const response = await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 25_000 });
    if (!response?.ok()) throw new Error(`BANJ returned HTTP ${response?.status() ?? "no response"}.`);
    const finalUrl = parseBanjUrl(page.url());
    await page.locator("main").waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForTimeout(750);
    const anchor = finalUrl.hash.slice(1);
    const rendered = await page.evaluate((targetAnchor) => {
      const main = document.querySelector("main");
      if (!main) return null;
      const headings = [...main.querySelectorAll("h1, h2, h3, h4, h5, h6")]
        .map((heading) => `${heading.tagName}: ${heading.innerText.trim()}`)
        .filter((heading) => !heading.endsWith(":"));
      const internalLinks = (links) => links.map((link) => ({
        label: link.innerText.trim() || link.getAttribute("aria-label") || "Lien",
        href: link.href,
      })).filter((link) => {
        try {
          const linkUrl = new URL(link.href);
          return linkUrl.protocol === "https:" && linkUrl.hostname === "banj.ht" && !linkUrl.port;
        } catch {
          return false;
        }
      });
      let focusText = "";
      if (targetAnchor) {
        const target = document.getElementById(targetAnchor);
        if (target) {
          let section = target;
          while (section && !["SECTION", "ARTICLE"].includes(section.tagName)) section = section.parentElement;
          focusText = (section || target.parentElement || target).innerText.trim();
        }
      }
      return {
        title: document.title,
        headings,
        navigation: internalLinks([...document.querySelectorAll("nav a[href]")]).slice(0, 100),
        links: internalLinks([...main.querySelectorAll("a[href]")]).slice(0, 60),
        focusText,
        mainText: main.innerText.trim(),
      };
    }, anchor);
    if (!rendered?.mainText) throw new Error("The rendered page has no readable main content.");
    const text = [
      `Rendered page title: ${rendered.title}`,
      `Heading hierarchy:\n${rendered.headings.join("\n") || "No headings detected."}`,
      `Navigation links:\n${rendered.navigation.map((link) => `${link.label} → ${link.href}`).join("\n") || "No navigation links detected."}`,
      `Page links and calls to action:\n${rendered.links.map((link) => `${link.label} → ${link.href}`).join("\n") || "No links detected."}`,
      anchor ? `Target section #${anchor}:\n${rendered.focusText || "The target section was not found in the rendered page."}` : "",
      `Visible main content:\n${rendered.mainText}`,
    ].filter(Boolean).join("\n\n");
    if (Buffer.byteLength(text, "utf8") > MAX_PAGE_BYTES) throw new Error(`Rendered page exceeds ${MAX_PAGE_BYTES} bytes.`);
    return {
      url: finalUrl.href,
      title: rendered.title,
      headings: rendered.headings,
      links: rendered.links,
      navigation: rendered.navigation,
      text: text.slice(0, MAX_PAGE_TEXT),
    };
  } finally {
    await page.close();
  }
}

export async function closeBanjBrowser() {
  if (!browserPromise) return;
  const browser = await browserPromise;
  browserPromise = undefined;
  await browser.close();
}
