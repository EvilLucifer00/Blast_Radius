import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { createServer } from "vite";

const executable = process.argv[2];
if (!executable) throw new Error("Pass an installed Chromium browser executable as the first argument.");

async function until(action, label) {
  let last;
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const value = await action();
      if (value) return value;
    } catch (error) { last = error; }
    await pause(100);
  }
  throw new Error("Timed out waiting for " + label, { cause: last });
}

const profile = await mkdtemp(join(tmpdir(), "blastradius-browser-"));
const server = await createServer({ mode: "mock", server: { host: "127.0.0.1", port: 5187, strictPort: true } });
let browser;
let socket;
try {
  await server.listen();
  browser = spawn(executable, [
    "--headless=new", "--disable-gpu", "--disable-background-networking", "--no-first-run", "--no-default-browser-check",
    "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank",
  ], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let diagnostic = "";
  browser.stderr.on("data", data => { diagnostic = (diagnostic + data).slice(-2000); });
  browser.on("error", error => { diagnostic = String(error); });
  const port = await until(async () => {
    if (browser.exitCode !== null) throw new Error(diagnostic);
    return (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(/\r?\n/)[0];
  }, "Chromium DevTools port");
  const page = await until(async () => (await (await fetch("http://127.0.0.1:" + port + "/json/list")).json())
    .find(target => target.type === "page"), "browser page");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let sequence = 0;
  const requests = new Map();
  const exceptions = [];
  const externalRequests = [];
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.text);
    if (message.method === "Network.requestWillBeSent" && /^https?:/.test(message.params.request.url) &&
      !message.params.request.url.startsWith("http://127.0.0.1:5187/")) externalRequests.push(message.params.request.url);
    const request = requests.get(message.id);
    if (request) {
      requests.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    }
  });
  function call(method, params = {}) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      requests.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const value = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (value.exceptionDetails) throw new Error(value.exceptionDetails.exception?.description ?? value.exceptionDetails.text);
    return value.result.value;
  }
  const contains = text => until(() => evaluate("document.body.innerText.includes(" + JSON.stringify(text) + ")"), text);
  const click = text => until(() => evaluate(`(() => {
    const element = [...document.querySelectorAll('button, summary')]
      .find(item => item.textContent.trim() === ${JSON.stringify(text)} && item.getClientRects().length && !item.disabled);
    if (!element) return false;
    element.click();
    return true;
  })()`), "control " + text);

  await call("Runtime.enable");
  await call("Network.enable");
  await call("Emulation.setDeviceMetricsOverride", { width: 1200, height: 860, deviceScaleFactor: 1, mobile: false });
  await call("Page.navigate", { url: "http://127.0.0.1:5187/" });
  await contains("Local mock data");
  await click("Review proposal");
  await contains("total_amount");
  await contains("Removed");
  await click("Analyze impact");
  await contains("Checkout requires amount");
  await click("View path");
  await contains("Checkout → FinPay API");
  await contains("Directed impact paths");
  await click("Checkout requires amount");
  await click("Evidence");
  await click("Load finding evidence");
  await contains("Expected · amount: required number");
  await contains("Decision evaluation · VIOLATED");
  await contains("Older than candidate");
  await click("Simulate");
  await click("Run simulation");
  await contains("45 points lower risk");
  await contains("Deprecation review required");
  await contains("total_amount");
  await click("Review mitigation for this alternative");
  await click("Prepare mitigation tasks");
  await click("Select all tasks");
  await click("Review & create 2 Jira tasks");
  await contains("Confirm 2 Jira tasks");
  assert.equal(await evaluate("document.activeElement.textContent.trim()"), "Cancel");
  await click("Cancel");
  await until(() => evaluate("!document.querySelector('dialog[open]')"), "dialog to close");
  assert.equal(await evaluate("document.body.innerText.includes('MOCKTASK-1')"), false);
  await until(() => evaluate("document.activeElement.textContent.trim() === 'Review & create 2 Jira tasks'"), "dialog focus restoration");
  await click("Review & create 2 Jira tasks");
  await click("Create 2 tasks");
  await contains("MOCKTASK-1");
  await contains("MOCKTASK-2");
  await contains("2 created · 0 failed · 0 unknown");
  await click("Ask Radius");
  await contains("Native Radius is unavailable in local mock mode.");
  console.log("PASS FinPay review → evidence → simulation → cancel → confirmed simulated tasks → mock Radius");

  await click("Overview");
  await evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))");
  await contains("Directed impact paths");
  assert.equal(await evaluate("document.activeElement.textContent.trim()"), "Impact map");
  for (const width of [1200, 760, 420]) {
    await call("Emulation.setDeviceMetricsOverride", { width, height: 860, deviceScaleFactor: 1, mobile: false });
    assert.ok(await evaluate("document.documentElement.scrollWidth <= innerWidth"), "Page overflows at " + width + "px");
    assert.ok(await evaluate("document.querySelector('.graph-viewport').clientHeight >= 300"));
    await contains("Directed impact paths");
    console.log("PASS graph and path list at " + width + " CSS px");
  }
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  assert.equal(await evaluate("getComputedStyle(document.body).backgroundColor"), "rgb(29, 35, 44)");
  assert.deepEqual(exceptions, []);
  assert.deepEqual(externalRequests, []);
  console.log("PASS keyboard navigation, dark theme, no runtime exceptions or external requests");

  const harnessPath = "/@fs/" + resolve("tests/frontend/browserHarness.tsx").replaceAll("\\", "/");
  await evaluate("(async () => { const { mountHarness } = await import(" + JSON.stringify(harnessPath) + ");" +
    "const element = document.createElement('div'); document.querySelector('#root').hidden = true;" +
    "document.body.append(element); window.reviewHarness = mountHarness(element); })()");
  await contains("Open BlastRadius from a Jira issue");
  await evaluate("reviewHarness.enter()");
  await click("Retry issue context");
  await contains("FinPay payments response migration");
  await contains("Checkout requires amount");
  await click("Review proposal");
  await click("Edit candidate fields");
  await evaluate("(() => { const field = [...document.querySelectorAll('[aria-label=\"response field 1 name\"]')].find(input => input.getClientRects().length); " +
    "Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '__proto__');" +
    "field.dispatchEvent(new Event('input', { bubbles: true })); })()");
  await contains("Use valid, non-reserved field names.");
  assert.ok(await evaluate("[...document.querySelectorAll('button')].some(b => b.textContent === 'Analyze impact' && b.disabled && b.getClientRects().length)"));
  await click("Reset to source proposal");
  await evaluate("reviewHarness.hold('analyzeChange')");
  await evaluate("(() => { const button = [...document.querySelectorAll('button')].find(b => b.textContent === 'Analyze impact' && b.getClientRects().length); button.click(); button.click(); })()");
  assert.equal(await evaluate("reviewHarness.counts.analyzeChange"), 1);
  await evaluate("reviewHarness.switchIssue()");
  await contains("Second issue has no snapshot");
  await evaluate("reviewHarness.release('analyzeChange')");
  await contains("Proposal required");
  assert.equal(await evaluate("document.body.innerText.includes('Checkout requires amount')"), false);
  await evaluate("reviewHarness.switchIssue()");
  await contains("Checkout requires amount");
  await click("Evidence");
  await evaluate("reviewHarness.hold('getEvidence')");
  await click("Load finding evidence");
  await click("Impact map");
  await click("Refund requires amount");
  await evaluate("reviewHarness.release('getEvidence')");
  await click("Evidence");
  assert.equal(await evaluate("document.body.innerText.includes('Expected · amount: required number')"), false);
  await click("Load finding evidence");
  await contains("Expected · amount: required number");
  console.log("PASS context retry, draft validation and reset, duplicate analysis guard, issue and evidence races");

  await click("Mitigation");
  await evaluate("reviewHarness.hold('prepareMitigation')");
  await click("Prepare mitigation tasks");
  await click("Simulate");
  await click("Run simulation");
  await contains("45 points lower risk");
  await click("Review mitigation for this alternative");
  await evaluate("reviewHarness.release('prepareMitigation')");
  assert.equal(await evaluate("document.body.innerText.includes('Coordinate Checkout compatibility')"), false);
  await click("Prepare mitigation tasks");
  await contains("Task preview");
  assert.equal(await evaluate("document.body.innerText.includes('Coordinate Checkout compatibility')"), false);
  await evaluate("(() => { const select = [...document.querySelectorAll('select')].find(s => s.value === 'alternative' && s.getClientRects().length); select.value = 'original'; select.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await click("Prepare mitigation tasks");
  await contains("Coordinate Checkout compatibility");
  await click("Select all tasks");
  await click("Review & create 3 Jira tasks");
  await click("Cancel");
  assert.equal(await evaluate("reviewHarness.counts.createMitigationTasks ?? 0"), 0);
  await until(() => evaluate("!document.querySelector('dialog')"), "cancelled dialog to unmount");
  await click("Review & create 3 Jira tasks");
  await until(() => evaluate("!!document.querySelector('dialog[open]')"), "partial-result confirmation dialog");
  await evaluate("(() => { const button = [...document.querySelectorAll('dialog button')].find(b => b.textContent === 'Create 3 tasks'); button.click(); button.click(); })()");
  await contains("1 created · 1 failed · 1 unknown");
  assert.equal(await evaluate("reviewHarness.counts.createMitigationTasks"), 1);
  console.log("PASS preview race, exact candidate binding, cancellation, duplicate approval guard and partial results");

  await click("Impact map");
  await click("Mobile requires amount");
  await click("Evidence");
  await evaluate("reviewHarness.rejectEvidence()");
  await click("Load finding evidence");
  await contains("This review or source is unavailable");
  assert.equal(await evaluate("document.body.innerText.includes('FinPay payments response migration')"), false);
  assert.deepEqual(exceptions, []);
  assert.deepEqual(externalRequests, []);
  console.log("PASS access loss clears protected data");
} finally {
  socket?.close();
  if (browser && browser.exitCode === null) {
    const exited = new Promise(resolve => browser.once("exit", resolve));
    browser.kill();
    await Promise.race([exited, pause(3000)]);
  }
  await server.close();
  const temporaryDirectory = resolve(tmpdir());
  const profilePath = resolve(profile);
  if (dirname(profilePath) === temporaryDirectory && profilePath.startsWith(join(temporaryDirectory, "blastradius-browser-"))) {
    await rm(profilePath, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }).catch(() => undefined);
  }
}
