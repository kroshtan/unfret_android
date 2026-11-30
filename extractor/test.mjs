// The bundle the app injects, run the way the app runs it (evaluate the file in the page, start, poll), over the
// extension's own fixture pages: it must give the extension's expected PageFacts, keep the visitor's details out,
// and give the shape the app's request builder reads.
//
//   node --test test.mjs     (needs extractor/.extension: ./fetch-extension.sh)
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { JSDOM } from "jsdom";

const here = dirname(fileURLToPath(import.meta.url));
const BUNDLE = readFileSync(join(here, "..", "app", "src", "main", "assets", "unfret-extract.js"), "utf8");
const FIXTURES = join(here, ".extension", "test", "fixtures");
const INDEX = JSON.parse(readFileSync(join(FIXTURES, "index.json"), "utf8"));

// The visitor's details planted in the fixtures (the extension's test/privacy.test.ts).
const PERSONAL = /Jane|jane\.doe|Kerkstraat|Elm Street|Springfield|0612345678|98765432|555-0142|3511 AB/u;

/** A reader name as the app picks one (PageReading.newReaderName). */
const randomName = () => `__unfret_${randomBytes(16).toString("hex")}`;

/** Evaluate the bundle the way the app does (PageReading.inject): under this check's own name. */
function inject(window, name = randomName()) {
  window.eval(`(function (__unfretReaderName) {\n${BUNDLE}\n})(${JSON.stringify(name)});`);
  return window[name];
}

/** Load a fixture as the WebView would show it, inject the bundle, run it and wait for the result. */
async function run(name, options, url = INDEX[name]) {
  const html = readFileSync(join(FIXTURES, `${name}.html`), "utf8");
  const dom = new JSDOM(html, { url, runScripts: "outside-only", pretendToBeVisual: true });
  try {
    const reader = inject(dom.window);
    reader.start(options);
    for (let i = 0; i < 200; i++) {
      const state = JSON.parse(reader.poll());
      if (state.status === "done") return state.result;
      if (state.status === "error") throw new Error(state.message);
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error("the extraction did not finish");
  } finally {
    dom.window.close();
  }
}

const PARITY = [
  "amazon-de",
  "bolcom",
  "shopify-glow",
  "logged-in-shop",
  "service-site-nl",
  "p2p-marktplaats-iphone",
  "p2p-ebay-camera",
  // The test shop: its review importer's, dropshipping app's and pop-up's traces are in the markup.
  "test-shop",
  "test-shop-sister",
];

describe("the bundled extractor", () => {
  it("defines nothing but its own entry point, under the name the app gave it", () => {
    const dom = new JSDOM("<p>x</p>", { url: "https://shop.test/", runScripts: "outside-only" });
    const before = new Set(Object.getOwnPropertyNames(dom.window));
    const name = randomName();
    const reader = inject(dom.window, name);
    const added = Object.getOwnPropertyNames(dom.window).filter((k) => !before.has(k));
    assert.deepEqual(added, [name]);
    assert.equal(JSON.parse(reader.poll()), null);
    dom.window.close();
  });

  it("can't be replaced by the page once it is there", () => {
    const dom = new JSDOM("<p>x</p>", { url: "https://shop.test/", runScripts: "outside-only" });
    const name = randomName();
    const reader = inject(dom.window, name);
    dom.window.eval(`window[${JSON.stringify(name)}] = { poll: () => "forged" };`);
    assert.throws(() =>
      dom.window.eval(`Object.defineProperty(window, ${JSON.stringify(name)}, { get: () => ({ poll: () => "forged" }) });`),
    );
    dom.window.eval(`window[${JSON.stringify(name)}].poll = () => "forged";`);
    assert.equal(dom.window[name], reader);
    assert.equal(JSON.parse(reader.poll()), null);
    dom.window.close();
  });

  it("won't run without a name from the app", () => {
    const dom = new JSDOM("<p>x</p>", { url: "https://shop.test/", runScripts: "outside-only" });
    assert.throws(() => dom.window.eval(BUNDLE));
    assert.throws(() => inject(dom.window, "__unfretAndroid"));
    dom.window.close();
  });

  it("sends the page's address as the extension does: no fragment, tracking, session or e-mail", async () => {
    const page = new URL(INDEX["shopify-glow"]);
    page.searchParams.set("variant", "42");
    page.searchParams.set("utm_source", "newsletter");
    page.searchParams.set("email", "someone@example.com");
    page.searchParams.set("token", "abc123");
    page.hash = "reviews";
    const { facts } = await run("shopify-glow", { live: true, timerWaitMs: 10 }, page.toString());
    const sent = new URL(facts.url);
    assert.equal(sent.hash, "");
    assert.equal(sent.searchParams.get("variant"), "42");
    for (const name of ["utm_source", "email", "token"]) assert.equal(sent.searchParams.has(name), false, name);
  });

  for (const name of PARITY) {
    it(`${name}: the extension's PageFacts`, async () => {
      const expected = JSON.parse(readFileSync(join(FIXTURES, `${name}.expected.json`), "utf8"));
      const { facts, text } = await run(name, { live: false });
      assert.deepEqual(facts, expected);
      assert.equal(typeof text, "string");
    });
  }

  for (const name of ["logged-in-shop", "service-site-nl", "service-site-us", "marktplaats-ad"]) {
    it(`${name}: nothing about the visitor in what is sent`, async () => {
      const { facts, text } = await run(name, { live: true, timerWaitMs: 10 });
      assert.doesNotMatch(JSON.stringify(facts), PERSONAL);
      assert.doesNotMatch(text, PERSONAL);
    });
  }

  it("reads the markup's names and the other sites, never values or queries", async () => {
    const { facts } = await run("test-shop", { live: true, timerWaitMs: 10 });
    assert.ok(facts.markup_names.length > 0 && facts.external_refs.length > 0);
    for (const name of facts.markup_names) assert.match(name, /^[A-Za-z_-][\w-]*$/u);
    for (const ref of facts.external_refs) assert.doesNotMatch(ref, /[?#=]/u);
    // A private seller's ad: no other sites at all.
    const ad = await run("p2p-marktplaats-iphone", { live: true, timerWaitMs: 10 });
    assert.deepEqual(ad.facts.external_refs, []);
  });

  it("runs live, as the app does, and reads the page address from the page", async () => {
    const { facts, text } = await run("shopify-glow", { live: true, timerWaitMs: 10 });
    assert.equal(facts.url, INDEX["shopify-glow"]);
    assert.ok(facts.title.length > 0);
    assert.ok(text.length > 0);
  });

  it("reports a failure instead of hanging", async () => {
    const dom = new JSDOM("<p>x</p>", { url: "https://shop.test/", runScripts: "outside-only" });
    const reader = inject(dom.window);
    // A page that broke the DOM API the extractor needs.
    dom.window.eval("Document.prototype.querySelectorAll = () => { throw new Error('broken page'); }");
    reader.start({ live: false });
    await new Promise((r) => setTimeout(r, 50));
    const state = JSON.parse(reader.poll());
    assert.equal(state.status, "error");
    dom.window.close();
  });
});
