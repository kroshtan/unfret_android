/**
 * The page reader the app injects into its WebView: the browser extension's own extractor
 * (kroshtan/unfret_extension, src/extract, bundled by build.mjs), behind a small polling interface.
 *
 * `evaluateJavascript` can't wait for a promise, so `start()` begins the extraction (the same call the
 * extension makes, `extractPage(document, checkedUrl(location.href), { live: true })`) and `poll()` answers, as a
 * JSON string, whether it is still running, its result (`{facts, text}`, the extension's `Extraction`), or why it
 * failed. Nothing is sent from here: the app reads the result and sends it to the Unfret API itself. The page is
 * never changed (the extractor and the sanitiser work on a copy).
 *
 * The page's address goes through the extension's `checkedUrl` (src/shared/urls.ts at the same commit): no
 * fragment, user name or password, and no tracking, session or e-mail parameters, exactly as the extension sends it.
 *
 * The reader's name on `window` is new for every check: the app picks a random one and evaluates this bundle inside
 * `(function (__unfretReaderName) { … })("<name>")` (PageReading.inject). It is defined read-only and
 * non-configurable, so the page can't replace it once it is there, and a page can't define a fake reader ahead of
 * time under a name it doesn't know. The app also rejects a reading whose address isn't on the WebView's own host.
 * What remains: this runs in the page's own JavaScript world, so a page that patches built-ins (`JSON.stringify`,
 * `Promise`, the DOM) before the check can still change what is read; the host check limits that to its own site.
 */

import { extractPage } from "@unfret/extract";
import { checkedUrl } from "@unfret/urls";

type State = { status: "running" } | { status: "done"; result: unknown } | { status: "error"; message: string };

interface UnfretAndroid {
  start(options?: { live?: boolean; timerWaitMs?: number }): void;
  poll(): string;
}

/** The name the app gave this check's reader (the wrapper function's parameter, see above). */
declare const __unfretReaderName: string;

let state: State | null = null;

const androidReader: UnfretAndroid = {
  start(options = { live: true }) {
    state = { status: "running" };
    extractPage(document, checkedUrl(location.href), options).then(
      (result) => {
        state = { status: "done", result };
      },
      (error: unknown) => {
        state = { status: "error", message: error instanceof Error ? error.message : String(error) };
      },
    );
  },
  poll() {
    return JSON.stringify(state);
  },
};

if (typeof __unfretReaderName !== "string" || !/^__unfret_[0-9a-f]{32}$/u.test(__unfretReaderName)) {
  throw new Error("the page reader needs its name (PageReading.inject)");
}
Object.defineProperty(window, __unfretReaderName, {
  value: Object.freeze(androidReader),
  writable: false,
  configurable: false,
  enumerable: false,
});
