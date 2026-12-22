// The Google Play listing's images (store/play/README.md), rendered in headless Chromium (Playwright):
//   icon-512.png                 the app icon: the launcher icon's tile and mark, full bleed (Play rounds it)
//   feature-graphic-1024x500.png the feature graphic, in the house style of the extension's promo tiles
//   screenshots/N-*.png          the emulator's captures of the play build (tools/shoot.sh), as 24-bit PNGs (no
//                                alpha, as Play asks), in the order the listing shows them
//   ../direct/screenshots/*.png  the direct download's captures (not for Google Play)
//
// Usage: node store/play/graphics.mjs [RAW_DIR]   (RAW_DIR: the captures; without it only the icon and the graphic)
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
const raw = process.argv[2];

// The brand: the launcher icon's colours (app/src/main/res/values/colors.xml: icon_background) and its mark
// (drawable/ic_launcher_foreground.xml: a receipt with one line highlighted; the metarepo's
// media/brand/receipt-mark-square.svg), on a 128-unit grid.
const BRAND = "#1c1c1a";
const MARK_PATHS = `<path d="M42 29 H86 V90 L80.5 96.5 L75 90 L69.5 96.5 L64 90 L58.5 96.5 L53 90 L47.5 96.5 L42 90 Z"
  fill="#fbfbf8" stroke="#fbfbf8" stroke-width="2" stroke-linejoin="round"/><rect x="49" y="38" width="30" height="10"
  fill="#ffd43b"/><path d="M50 59 H78 M50 70 H69" stroke="#1c1c1a" stroke-width="5"/>`;
// The tile, square and full bleed (no rounding: Play applies its own mask and shadow).
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128"
  fill="${BRAND}"/>${MARK_PATHS}</svg>`;
// The rounded tile, as on the website's press page.
const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect x="4" y="4" width="120" height="120"
  rx="28" fill="${BRAND}"/>${MARK_PATHS}</svg>`;
const svgUrl = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', 'DejaVu Sans', Arial, sans-serif";

// The emulator's captures (tools/shoot.sh) → the files. play-*: the play build, for Google Play; direct-*: the direct
// download's release build (its pause line and "Support Unfret" are about donating: never for Google Play).
const SCREENSHOTS = [
  ["play-home", "screenshots/1-home.png"],
  ["play-shared-page", "screenshots/2-shared-page.png"],
  ["play-level-4", "screenshots/3-level-4.png"],
  ["play-level-4-why", "screenshots/4-level-4-why.png"],
  ["play-level-3", "screenshots/5-level-3.png"],
  ["play-wrong-result", "screenshots/6-wrong-result.png"],
  ["play-level-2", "screenshots/7-level-2.png"],
  ["play-level-0", "screenshots/8-level-0.png"],
  ["direct-paused", "../direct/screenshots/1-paused.png"],
];

const featureGraphic = `<body style="margin:0;width:1024px;height:500px;display:flex;align-items:center;
  justify-content:center;gap:52px;background:#e4e4e0;font-family:${FONT};color:#1c1c1a">
  <img src="${svgUrl(MARK)}" width="200" height="200">
  <div><div style="font-size:104px;font-weight:700;letter-spacing:-0.02em;line-height:1">Unfret</div>
  <div style="font-size:40px;margin-top:20px;color:#1c1c1a">Check before you pay.</div>
  <div style="font-size:24px;margin-top:16px;color:#53534d;max-width:520px;line-height:1.35">Fake sellers, fake shops
  and fake discounts, spotted on your phone.</div></div></body>`;

const browser = await chromium.launch();
try {
  // Drawn on a canvas: its PNG keeps the alpha channel (Play asks for 32-bit PNG), where a screenshot of an opaque
  // page drops it.
  const icon = await browser.newPage();
  const iconPng = await icon.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    canvas.getContext("2d").drawImage(img, 0, 0, 512, 512);
    return canvas.toDataURL("image/png");
  }, svgUrl(ICON));
  writeFileSync(join(here, "icon-512.png"), Buffer.from(iconPng.split(",")[1], "base64"));
  await icon.close();

  const feature = await browser.newPage({ viewport: { width: 1024, height: 500 } });
  await feature.setContent(featureGraphic);
  await feature.screenshot({ path: join(here, "feature-graphic-1024x500.png") });
  await feature.close();

  if (raw) {
    for (const dir of ["screenshots", "../direct/screenshots"]) {
      rmSync(join(here, dir), { recursive: true, force: true });
      mkdirSync(join(here, dir), { recursive: true });
    }
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
    for (const [name, file] of SCREENSHOTS) {
      const source = join(raw, `${name}.png`);
      if (!existsSync(source)) throw new Error(`no capture ${source}`);
      const data = `data:image/png;base64,${readFileSync(source).toString("base64")}`;
      await page.setContent(`<body style="margin:0;background:#fff"><img src="${data}" width="1080" height="1920"
        style="display:block"></body>`);
      await page.screenshot({ path: join(here, file) });
    }
    await page.close();
    console.log(`screenshots: ${SCREENSHOTS.map(([, file]) => file).join(", ")}`);
  }
} finally {
  await browser.close();
}
console.log("rendered store/play/icon-512.png and store/play/feature-graphic-1024x500.png");
