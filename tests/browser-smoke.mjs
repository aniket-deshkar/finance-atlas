import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {selectLockedPdf} from "./pdf-fixture.mjs";

const out = fileURLToPath(new URL("../out/", import.meta.url));
const chrome = process.env.ATLAS_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const scratch = mkdtempSync(resolve(tmpdir(), "atlas-next-smoke-"));
const config = JSON.parse(readFileSync(new URL("../firebase.release.json", import.meta.url), "utf8"));
const hostingHeaders = Object.fromEntries(config.hosting.headers[0].headers.map(header => [header.key, header.value]));
let browser, socket, recoveryServer, completeRecoveryServer, interruptedRecoveryServer;
async function syntheticLedger(archive, password) {
  const envelope = JSON.parse(archive), salt = Buffer.from(envelope.salt, "base64"), iv = Buffer.from(envelope.iv, "base64");
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({name:"PBKDF2", salt, iterations:600000, hash:"SHA-256"}, material, {name:"AES-GCM", length:256}, false, ["decrypt"]);
  const bytes = await crypto.subtle.decrypt({name:"AES-GCM", iv, additionalData:new TextEncoder().encode("finance-atlas-web-vault-v1")}, key, Buffer.from(envelope.ciphertext,"base64"));
  return JSON.parse(new TextDecoder().decode(bytes));
}
const mime = { html: "text/html; charset=utf-8", js: "application/javascript", mjs: "application/javascript", css: "text/css", json: "application/json", ico: "image/x-icon" };
const server = createServer((request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  let file = resolve(out, "." + pathname);
  if (!file.toLowerCase().startsWith(out.toLowerCase()) && file.toLowerCase() !== resolve(out).toLowerCase()) {
    response.writeHead(404).end();
    return;
  }
  if (existsSync(file) && statSync(file).isDirectory()) file = resolve(file, "index.html");
  if (!existsSync(file)) { response.writeHead(404).end(); return; }
  response.writeHead(200, { ...hostingHeaders, "Content-Type": mime[file.split(".").at(-1)] || "text/plain" });
  createReadStream(file).pipe(response);
});

async function main() {
  assert.ok(existsSync(resolve(out, "index.html")), "Run npm run build first.");
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  assert.equal((await fetch(origin + "/favicon.ico")).status, 200, "The app icon is included in the static export");
  browser = spawn(chrome, ["--headless=new", "--disable-extensions", "--disable-background-networking",
    "--no-first-run", "--remote-debugging-port=0", "--user-data-dir=" + scratch, "about:blank"],
    {windowsHide: true, stdio: ["ignore", "ignore", "pipe"]});
  const address = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error("Chrome did not start.")), 10000);
    browser.on("error", reject);
    browser.stderr.on("data", chunk => {
      const match = String(chunk).match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timeout); resolve(new URL(match[1])); }
    });
  });
  const pages = await (await fetch("http://127.0.0.1:" + address.port + "/json/list")).json();
  socket = new WebSocket(pages.find(page => page.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, {once: true});
    socket.addEventListener("error", reject, {once: true});
  });
  let sequence = 0;
  const pending = new Map(), errors = [], remote = [];
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(Error(message.error.message)); else resolve(message.result);
    }
    if (message.method === "Runtime.exceptionThrown")
      errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    if (message.method === "Network.requestWillBeSent" && /^https?:/.test(message.params.request.url) &&
        new URL(message.params.request.url).origin !== origin) remote.push(message.params.request.url);
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(Error("Chrome did not respond to " + method));
      }, 12000);
      pending.set(id, {
        resolve: result => {clearTimeout(timeout);resolve(result);},
        reject: error => {clearTimeout(timeout);reject(Error(method + ": " + error.message));}
      });
      socket.send(JSON.stringify({id, method, params}));
    });
  }
  async function evaluate(expression) {
    let answer;
    try {answer = await send("Runtime.evaluate", {expression, returnByValue: true, awaitPromise: true});}
    catch (error) {throw Error(String(error) + " · expression: " + expression.slice(0, 100));}
    if (answer.exceptionDetails) throw Error(answer.exceptionDetails.exception?.description || answer.exceptionDetails.text);
    return answer.result.value;
  }
  async function until(expression) {
    for (let attempt = 0; attempt < 80; attempt++) {
      if (await evaluate(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 75));
    }
    throw Error("Timed out: " + expression + " · " + await evaluate("document.body.innerText.slice(0, 420)"));
  }
  const click = label => evaluate("Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === " +
    JSON.stringify(label) + " || b.getAttribute('aria-label') === " + JSON.stringify(label) + ").click()");
  const key = async (key, code, windowsVirtualKeyCode) => {
    const options = {key, code, windowsVirtualKeyCode};
    await send("Input.dispatchKeyEvent", {type:key === "Enter" ? "keyDown" : "rawKeyDown", ...options, ...(key === "Enter" ? {text:"\r"} : {})});
    await send("Input.dispatchKeyEvent", {type:"keyUp", ...options});
  };
  const set = (selector, value) => evaluate(`(() => {
    const el = document.querySelector('dialog[open]')?.querySelector(${JSON.stringify(selector)}) ?? document.querySelector(${JSON.stringify(selector)});
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', {bubbles: true}));
    el.dispatchEvent(new Event('change', {bubbles: true}));
  })()`);
  const submit = () => evaluate("(document.querySelector('dialog[open] form') ?? document.querySelector('form')).requestSubmit()");
  const reload = async () => {
    const loaded = new Promise(resolve => {
      const listener = event => {
        if (JSON.parse(event.data).method === "Page.loadEventFired") {
          socket.removeEventListener("message", listener);
          resolve();
        }
      };
      socket.addEventListener("message", listener);
    });
    await send("Page.reload");
    await loaded;
  };
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Network.enable");
  await send("Emulation.setDeviceMetricsOverride", {width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await send("Page.navigate", {url: origin});
  await until("!!document.querySelector('[name=confirm]')");
  assert.equal(await evaluate("document.querySelector('.atlas-welcome h1').textContent"), "Create a workspace");
  const cloudConfigured = Boolean(process.env.NEXT_PUBLIC_ATLAS_FIREBASE_API_KEY && process.env.NEXT_PUBLIC_ATLAS_FIREBASE_AUTH_DOMAIN &&
    process.env.NEXT_PUBLIC_ATLAS_FIREBASE_PROJECT && process.env.NEXT_PUBLIC_ATLAS_ORIGIN);
  if (cloudConfigured) assert.equal(await evaluate("document.querySelector('.atlas-welcome-cloud button')?.textContent.includes('Continue with Google')"), true,
    "Google sign-in is offered separately from the local passphrase when the private cloud is configured");
  await send("Emulation.setEmulatedMedia", {features:[{name:"prefers-color-scheme", value:"dark"}]});
  assert.equal(await evaluate("getComputedStyle(document.body).colorScheme === 'dark' && getComputedStyle(document.body).backgroundColor === 'rgb(17, 27, 26)'"), true, "Entry follows a dark system theme before workspace unlock");
  if (process.env.ATLAS_SCREENSHOT_LOGIN_DARK) {
    const shot = await send("Page.captureScreenshot", {format:"png"});
    writeFileSync(process.env.ATLAS_SCREENSHOT_LOGIN_DARK, Buffer.from(shot.data, "base64"));
  }
  await send("Emulation.setEmulatedMedia", {features:[{name:"prefers-color-scheme", value:"light"}]});
  await send("Emulation.setEmulatedMedia", {features:[{name:"prefers-reduced-motion", value:"reduce"}]});
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.atlas-login-lights'), '::before').animationDuration === '0s' && [...document.querySelectorAll('.atlas-login-lights i')].every(el => getComputedStyle(el).animationDuration === '0s')"), true, "Entry background motion respects reduced-motion preferences");
  await send("Emulation.setEmulatedMedia", {features:[]});
  for (const [width, height] of [[1440,900], [1024,500], [800,400], [768,1024], [390,540], [320,360], [740,360]]) {
    await send("Emulation.setDeviceMetricsOverride", {width,height,deviceScaleFactor:1,mobile:false});
    const fit = await evaluate("(() => {const bounds = [...document.querySelectorAll('.atlas-welcome-entry input, .atlas-welcome-submit, .atlas-welcome-cloud button')].map(el => el.getBoundingClientRect());return document.documentElement.scrollHeight <= innerHeight + 1 && bounds.every(rect => rect.top >= 0 && rect.bottom <= innerHeight);})()");
    assert.ok(fit, `Create workspace fits ${width} × ${height}`);
  }
  await send("Emulation.setDeviceMetricsOverride", {width:1440,height:900,deviceScaleFactor:1,mobile:false});
  if (process.env.ATLAS_SCREENSHOT_LOGIN) {
    const shot = await send("Page.captureScreenshot", {format:"png"});
    writeFileSync(process.env.ATLAS_SCREENSHOT_LOGIN, Buffer.from(shot.data, "base64"));
  }
  await click("Show passphrase");
  assert.equal(await evaluate("document.querySelector('[name=passphrase]').type"), "text");
  await click("Hide passphrase");
  await set("[name=passphrase]", "only-fictional-test-secret-123");
  await set("[name=confirm]", "only-fictional-test-secret-123");
  await submit();
  await until("document.querySelector('h1')?.textContent === 'Dashboard'");
  await click("Choose reporting period");
  await until("!!document.querySelector('.period-popover')");
  await evaluate("document.querySelector('h1').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))");
  await until("!document.querySelector('.period-popover')");
  assert.equal(await evaluate("Boolean(document.querySelector('.profile-menu'))"), false);
  await click("Settings");
  if (process.env.ATLAS_SCREENSHOT_SETTINGS) {
    await until("!!document.querySelector('.atlas-preference-body')");
    const shot = await send("Page.captureScreenshot", {format:"png"});
    writeFileSync(process.env.ATLAS_SCREENSHOT_SETTINGS, Buffer.from(shot.data, "base64"));
  }
  await click("Reporting & budgets");
  await until("!!document.querySelector('[name=rolloverMonths]') && !document.querySelector('[name=idleMinutes]')");
  await click("Reminders");
  await until("document.querySelector('[role=tabpanel]')?.textContent.includes('In-app due reminders')");
  await click("Transaction tools");
  await until("document.querySelector('[role=tabpanel]')?.textContent.includes('Statement automation')");
  await click("Reports & exports");
  await until("document.querySelector('[role=tabpanel]')?.textContent.includes('Export transactions CSV')");
  await click("Security & backups");
  await until("document.body.innerText.includes('No device library records were found for this vault on this device.')");
  assert.equal(await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Prepare device library backup').disabled"), true);
  await send("Browser.setDownloadBehavior", {behavior:"deny"});
  await click("Prepare ledger backup");
  await until("document.body.innerText.includes('Download prepared. Check that your browser saved the file.')");
  assert.equal(await evaluate("[...document.querySelectorAll('label')].some(l=>l.textContent.includes('I have saved the ledger file'))"), true);
  assert.equal(await evaluate("[...document.querySelectorAll('label')].find(l=>l.textContent.includes('I have saved the ledger file')).querySelector('input').checked"), false, "Preparing a download does not assert it was saved");
  await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Prepare ledger backup').focus()");
  await key("Tab", "Tab", 9);
  assert.equal(await evaluate("document.activeElement.closest('label')?.textContent.includes('I have saved the ledger file')"), true, "Backup acknowledgement is keyboard reachable");
  assert.equal(await evaluate("document.body.innerText.includes('Cloud ledger sync does not include the device library.')"), true);
  if (process.env.ATLAS_RECOVERY_SHOTS) {
    mkdirSync(process.env.ATLAS_RECOVERY_SHOTS, {recursive:true});
    for (const width of [1440, 768, 390, 320]) for (const theme of ["light", "dark"]) {
      await send("Emulation.setDeviceMetricsOverride", {width, height:900, deviceScaleFactor:1, mobile:false});
      await evaluate(`document.documentElement.dataset.theme = '${theme}'; document.querySelector('.workspace').dataset.theme = '${theme}'; [...document.querySelectorAll('.panel h2')].find(h=>h.textContent==='Back up this workspace')?.scrollIntoView()`);
      await evaluate("window.scrollBy(0, -90)");
      await new Promise(resolve => setTimeout(resolve, 500));
      assert.equal(await evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"), true, `Recovery layout must fit at ${width}px`);
      const contrast = await evaluate(`(() => {
        const h = [...document.querySelectorAll('.panel h2')].find(x => x.textContent === 'Back up this workspace');
        const panel = h.closest('.panel'), texts = [h, ...panel.querySelectorAll('p, strong, label')];
        const rgba = value => { const c=document.createElement('canvas'), x=c.getContext('2d'); c.width=c.height=1; x.fillStyle=value; x.fillRect(0,0,1,1); return [...x.getImageData(0,0,1,1).data]; };
        const bg=rgba(getComputedStyle(panel).backgroundColor), canvas=rgba(getComputedStyle(document.documentElement).getPropertyValue('--paper').trim());
        const alpha=bg[3]/255;
        const surface=bg.slice(0,3).map((v,i)=>v*alpha+canvas[i]*(1-alpha));
        const l = rgb => {const p=rgb.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4); return .2126*p[0]+.7152*p[1]+.0722*p[2]};
        const b=l(surface); return Math.min(...texts.filter(t=>t.getClientRects().length).map(t=>{const a=l(rgba(getComputedStyle(t).color).slice(0,3));return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)}));
      })()`);
      assert.ok(contrast >= 4.5, `Recovery primary text contrast ${theme} ${width}px: ${contrast}`);
      const shot = await send("Page.captureScreenshot", {format:"png"});
      writeFileSync(resolve(process.env.ATLAS_RECOVERY_SHOTS, `recovery-${theme}-${width}.png`), Buffer.from(shot.data, "base64"));
    }
    await send("Emulation.clearDeviceMetricsOverride");
    await evaluate("document.documentElement.dataset.theme = 'light'; document.querySelector('.workspace').dataset.theme = 'light'");
  }
  await send("Emulation.setEmulatedMedia", {features:[{name:"prefers-reduced-motion", value:"reduce"}]});
  await until("getComputedStyle([...document.querySelectorAll('button')].find(b=>b.textContent==='Prepare ledger backup')).transitionDuration === '0s'");
  await send("Emulation.setEmulatedMedia", {features:[{name:"prefers-reduced-motion", value:"no-preference"}]});
  await evaluate("[...document.querySelectorAll('label')].find(l=>l.textContent.includes('I have saved the ledger file')).querySelector('input').click()");
  await click("Save vault preferences");
  await until("![...document.querySelectorAll('label')].some(l=>l.textContent.includes('I have saved the ledger file'))");
  await evaluate("document.querySelector('.atlas-legacy-settings summary').click()");
  const sampleDate = new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date());
  const sample = {state: {
    app: "Finance Atlas", version: 1,
    accounts: [
      {id: "bank", name: "Synthetic cash", type: "bank", opening: 400, openingDate: "2020-01-01"},
      {id: "card", name: "Synthetic card", type: "credit", opening: 0, openingDate: "2020-01-01", limit: 100000},
      {id: "card2", name: "Second test card", type: "credit", opening: 0, openingDate: "2020-01-01", limit: 75000}
    ],
    transactions: Array.from({length: 6}, (_, i) => {
      const point = new Date(sampleDate.slice(0, 7) + "-01T12:00:00Z");
      point.setUTCMonth(point.getUTCMonth() - 5 + i);
      const date = point.toISOString().slice(0, 10);
      return [
        {id: "salary-" + i, type: "income", date, accountId: "bank", amount: [45000, 47500, 46000, 51000, 48000, 52000][i], category: "Paycheck", note: "Salary"},
        {id: "expense-" + i, type: "expense", date, accountId: "bank", amount: [18000, 23000, 16500, 21500, 19000, 24000][i], category: "Food", note: "Monthly expenses"}
      ];
    }).flat(),
    loans: [
      {id: "personal-loan", title: "Synthetic bank loan", kind: "bank", emi: 1000, financed: 3000, installments: 3, previouslyPaid: 0, firstDue: sampleDate, category: "Debt", bankId: "bank", cardId: ""},
      {id: "lent-loan", title: "Synthetic money lent", kind: "credit", emi: 500, financed: 1500, installments: 3, previouslyPaid: 0, firstDue: sampleDate, category: "Money Given", bankId: "bank", cardId: "card2"}
    ],
    categories: {expense: ["Food", "Utilities", "Debt", "Money Given", "Subscriptions", "Insurance", "Clothing", "Other Expenses"], income: ["Paycheck", "Other"]},
    settings: {emiBudget: 0}, budgets: {},
    goals: [{id: "house", name: "My house", saved: 125000, target: 1000000}, {id: "travel", name: "Travel fund", saved: 35000, target: 80000}],
    sampleExtension: {preserve: true}
  }};
  await evaluate("(() => { const d = new DataTransfer(); d.items.add(new File([" + JSON.stringify(JSON.stringify(sample)) +
    "], 'test.json', {type:'application/json'})); const input=document.querySelector('[name=localBackup]');input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true})); })()");
  await until("document.body.innerText.includes('Ready to import')");
  assert.equal(await evaluate("document.body.innerText.includes('Existing documents and Assistant history remain in this vault and may belong to a different ledger.')"), true);
  await click("Replace local workspace");
  await until("document.body.innerText.includes('Saved to this device')");
  await click("Dashboard");
  await click("Open Assistant");
  await until("document.querySelector('[role=dialog]')?.innerText.includes('Dashboard')");
  assert.equal(await evaluate("(() => {const dialog=document.querySelector('[role=dialog]');const send=dialog.querySelector('[aria-label=\"Send question\"]');return dialog.getBoundingClientRect().top >= 0 && send.getBoundingClientRect().bottom <= innerHeight && document.querySelector('aside nav').offsetWidth === document.querySelector('aside nav').clientWidth;})()"), true);
  await click("Plan a trip");
  await until("document.querySelector('[name=assistantQuestion]')?.value.includes('international trip')");
  assert.equal(await evaluate("!!document.querySelector('[name=assistantModel]')"), false);
  assert.equal(await evaluate("Boolean(document.querySelector('[role=dialog]'))"), true);
  await key("Escape", "Escape", 27);
  await until("!document.querySelector('[role=dialog]')");
  await until("document.activeElement?.getAttribute('aria-label') === 'Open Assistant'");
  await click("Open Assistant");
  await until("!!document.querySelector('[role=dialog]')");
  await evaluate(`(() => {const input=document.querySelector('.atlas-chat textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'What are my savings?');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click("Send question");
  await until("document.querySelector('[role=log]')?.textContent.includes('Net savings')");
  await click("Open full Assistant");
  await until("document.querySelector('h1')?.textContent === 'Assistant'");
  assert.equal(await evaluate("document.querySelector('.atlas-chat').getBoundingClientRect().width <= 1216"), true);
  assert.equal(await evaluate("(() => {const chat = document.querySelector('.atlas-chat[data-mode=page]'), input = chat.querySelector('.assistant-composer').getBoundingClientRect(), history = chat.querySelector('.atlas-chat-history').getBoundingClientRect(); return input.top >= history.bottom - 1;})()"), true, "The composer follows the conversation");
  assert.match(await evaluate("document.querySelector('[role=log]').innerText"), /28,000\.00/);
  if (process.env.ATLAS_SCREENSHOT_ASSISTANT) {
    await until("document.querySelector('.atlas-chat').getAnimations({subtree:true}).every(a => a.playState === 'finished')");
    const shot = await send("Page.captureScreenshot", {format: "png"});
    writeFileSync(process.env.ATLAS_SCREENSHOT_ASSISTANT, Buffer.from(shot.data, "base64"));
  }
  await click("Documents");
  await evaluate(selectLockedPdf);
  await until("document.body.innerText.includes('Password required for test-locked.pdf')");
  assert.equal(await evaluate("document.activeElement === document.querySelector('.atlas-unlock-dialog[open] [name=password]')"), true);
  await set("[name=password]", "incorrect-fixture");
  await click("Unlock PDF");
  await until("document.body.innerText.includes('Incorrect password. Try again')");
  await set("[name=password]", "atlas-fixture");
  await click("Unlock PDF");
  await until("document.querySelector('.atlas-document-preview')?.textContent.includes('Synthetic Atlas statement')");
  assert.equal(await evaluate("!!document.querySelector('[name=password]')"), false);
  await click("Dashboard");
  await click("Reminders and suggestions");
  await until("document.querySelector('dialog[open]')?.textContent.includes('Confirm outstanding loan balances')");
  await evaluate("Array.from(document.querySelectorAll('dialog[open] .atlas-brief-item')).find(item => item.textContent.includes('Confirm outstanding loan balances')).querySelector('button:nth-child(2)').click()");
  await until("!document.querySelector('dialog[open]').textContent.includes('Confirm outstanding loan balances')");
  await click("Reminder");
  await set("[name=reminderTitle]", "Synthetic renewal reminder");
  await click("Save reminder");
  await until("document.querySelector('dialog[open]')?.textContent.includes('Synthetic renewal reminder')");
  await click("Close editor");
  await reload();
  await until("document.querySelector('h1')?.textContent === 'Dashboard'");
  await click("Reminders and suggestions");
  await until("document.querySelector('dialog[open]')?.textContent.includes('Synthetic renewal reminder')");
  await evaluate("Array.from(document.querySelectorAll('dialog[open] .atlas-brief-item')).find(item => item.textContent.includes('Synthetic renewal reminder')).querySelector('button:last-child').click()");
  await until("!document.querySelector('dialog[open]').textContent.includes('Synthetic renewal reminder')");
  await click("Close editor");
  await until("!document.querySelector('dialog[open]')");
  await click("+ New transaction");
  await until("!!document.querySelector('dialog[open] [name=account]')");
  await set("[name=account]", "bank");
  await set("[name=amount]", "18.75");
  await set("[name=note]", "Fictional receipt");
  await set("[name=person]", "Synthetic person");
  await set("[name=collection]", "Birthday test");
  await submit();
  await until("!document.querySelector('dialog[open]')");
  await click("Transactions");
  await until("document.querySelector('tbody')?.textContent.includes('Fictional receipt')");
  assert.equal(await evaluate("document.querySelector('.atlas-filter-disclosure')?.open"), false);
  await click("Expense");
  await until("document.querySelector('[aria-label=\"Filter transactions by type\"] button[aria-pressed=true]')?.textContent === 'Expense'");
  await click("All activity");
  await click("Payment calendar");
  await until("!!document.querySelector('[aria-label=\"Calendar event status\"]')");
  await click("Everything");
  await until("document.querySelector('[aria-label=\"Calendar event status\"] button[aria-pressed=true]')?.textContent === 'Everything'");
  assert.equal(await evaluate("!!document.querySelector('.calendar-day[aria-label]')"), true);
  await click("Assistant");
  const ask = async question => {
    await evaluate("(() => {const input=document.querySelector('[name=assistantQuestion]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input," +
      JSON.stringify(question) + ");input.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await click("Send question");
  };
  await ask("How much did I spend on #birthday-test this month?");
  await until("document.querySelector('[role=log]')?.textContent.includes('#birthday-test net spending') && document.querySelector('[role=log]')?.textContent.includes('18.75')");
  await ask("Can I save ₹20,000 monthly for my international trip?");
  await until("document.querySelector('[role=log]')?.textContent.includes('recent completed months') && document.querySelector('[role=log]')?.textContent.includes('Synthetic cash')");
  await reload();
  await until("document.querySelector('h1')?.textContent === 'Assistant' && document.querySelector('[role=log]')?.textContent.includes('#birthday-test net spending')");
  await until("document.querySelector('.atlas-memory-badge')?.textContent.includes('messages')");
  assert.equal(await evaluate("new Promise((resolve,reject)=>{const r=indexedDB.open('finance-atlas-web-v1');r.onsuccess=()=>{const db=r.result;const tx=db.transaction(['workspace','deviceRecords']);const vault=tx.objectStore('workspace').get('ledger'), records=tx.objectStore('deviceRecords').getAll();tx.oncomplete=()=>{db.close();const sealed=records.result;resolve(vault.result.ciphertext instanceof ArrayBuffer && sealed.length>=3 && sealed.every(item=>item.iv.length===12 && item.data instanceof ArrayBuffer && !('text' in item) && !('name' in item)));};tx.onerror=()=>reject(tx.error);};r.onerror=()=>reject(r.error);})"), true);
  await click("Search workspace");
  await evaluate("(() => {const el=document.querySelector('.atlas-command input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'Fictional receipt');el.dispatchEvent(new Event('input',{bubbles:true}));})()");
  await key("Enter", "Enter", 13);
  await until("document.querySelector('h1')?.textContent === 'Transactions' && document.querySelector('tbody')?.textContent.includes('Fictional receipt')");
  await click("Clear search");
  await click("Card statements");
  await set("[name=due]", await evaluate("document.querySelector('[name=issued]').value"));
  await set("[name=billed]", "80.00");
  await submit();
  await until("document.querySelector('table tbody')?.innerText.includes('80.00')");
  await click("+ New transaction");
  await evaluate("(() => { const input = document.querySelector('[name=type]'); input.value = 'cardPayment'; input.dispatchEvent(new Event('change', {bubbles:true})); })()");
  await until("document.querySelector('[name=statement]')?.options.length === 2");
  await set("[name=account]", "bank");
  await set("[name=statement]", await evaluate("document.querySelector('[name=statement]').options[1].value"));
  await set("[name=amount]", "32.75");
  await submit();
  await until("!document.querySelector('[name=statement]')");
  await click("Card statements");
  assert.match(await evaluate("document.querySelector('table tbody').innerText"), /32\.75.*47\.25/s);
  assert.deepEqual(await evaluate("Object.keys(localStorage)"), ["atlas-appearance"], "Only the nonfinancial theme preference is stored outside the encrypted vault.");
  await reload();
  await until("document.querySelector('h1')?.textContent === 'Card statements'");
  assert.match(await evaluate("location.hash"), /statements/);
  assert.equal(await evaluate("new Promise((resolve,reject)=>{const r=indexedDB.open('finance-atlas-web-v1');r.onsuccess=()=>{const db=r.result,token=JSON.parse(sessionStorage.getItem('atlas-tab-session')).token,q=db.transaction('preferences').objectStore('preferences').get('session/'+token);q.onsuccess=()=>{resolve(q.result.wrapped instanceof ArrayBuffer && !q.result.key);db.close()};q.onerror=()=>reject(q.error)}})"), true, "Refresh storage contains a wrapped key");
  await click("Accounts");
  await evaluate("history.back()");
  await until("document.querySelector('h1')?.textContent === 'Card statements'");
  await evaluate("history.forward()");
  await until("document.querySelector('h1')?.textContent === 'Accounts'");
  await click("Go back");
  await until("document.querySelector('h1')?.textContent === 'Card statements'");
  await click("Lock workspace");
  await reload();
  await until("document.querySelector('.atlas-welcome h1')?.textContent === 'Unlock your workspace'");
  await click("Show passphrase");
  await set("[name=passphrase]", "wrong-passphrase");
  await submit();
  await until("document.body.innerText.includes('Could not unlock')");
  assert.equal(await evaluate("document.querySelector('[name=passphrase]').type"), "password", "Failed unlock masks the passphrase");
  await set("[name=passphrase]", "only-fictional-test-secret-123");
  await submit();
  await until("document.querySelector('h1')?.textContent === 'Dashboard'");
  assert.equal(await evaluate("document.body.innerText.includes('Fictional receipt')"), true);
  await evaluate("document.querySelector('[aria-label=\"Next card\"]').click()");
  await until("document.querySelector('.atlas-mini-card > span')?.textContent === 'Second test card'");
  await evaluate("document.querySelector('[aria-label=\"Previous card\"]').click()");
  await until("document.querySelector('.atlas-mini-card > span')?.textContent === 'Synthetic card'");
  await click("Bills & policies");
  await click("+ Add bill or policy");
  await until("!!document.querySelector('dialog[open] [name=name]')");
  await set("dialog [name=name]", "Synthetic subscription");
  await set("dialog [name=amount]", "99.50");
  await set("dialog [name=category]", "Subscriptions");
  await set("dialog [name=accountId]", "bank");
  await evaluate("document.querySelector('dialog form').requestSubmit()");
  await until("!document.querySelector('dialog[open]')");
  await evaluate("Array.from(document.querySelectorAll('tr')).find(r => r.innerText.includes('Synthetic subscription')).querySelector('button').click()");
  await until("!!document.querySelector('dialog[open] [name=initiatedDate]')");
  await evaluate("document.querySelector('dialog form').requestSubmit()");
  await until("!document.querySelector('dialog[open]')");
  assert.match(await evaluate("Array.from(document.querySelectorAll('tr')).find(r => r.innerText.includes('Synthetic subscription')).innerText"), /Paid/);
  await click("Payment calendar");
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.agenda-entry')).some(el => el.innerText.includes('Synthetic subscription'))"), false);
  await click("EMIs & recoveries");
  assert.equal(await evaluate("Array.from(document.querySelectorAll('tr')).some(el => el.innerText.includes('Synthetic money lent'))"), false);
  await evaluate("Array.from(document.querySelectorAll('tr')).find(r => r.innerText.includes('Synthetic bank loan')).querySelector('button').click()");
  await until("!!document.querySelector('dialog[open]')");
  await evaluate("Array.from(document.querySelectorAll('dialog button')).find(b => b.textContent === 'Record payment').click()");
  await until("!!document.querySelector('dialog[open] [name=initiatedDate]')");
  await evaluate("document.querySelector('dialog form').requestSubmit()");
  await until("!document.querySelector('dialog[open]')");
  await click("Monthly budget");
  assert.match(await evaluate("Array.from(document.querySelectorAll('.feature-stat')).find(el => el.innerText.startsWith('Bank EMIs paid')).innerText"), /1,000\.00/);
  await click("Edit budget");
  await set("[name=expense-0]", "30000");
  await click("Save budget");
  await until("document.body.innerText.includes('Saved to this device')");
  await click("EMIs & recoveries");
  await click("Money lent & recoveries");
  await click("Record recovery");
  await until("!!document.querySelector('dialog[open] [name=accountId]')");
  await set("dialog [name=amount]", "300");
  await set("dialog [name=accountId]", "bank");
  await evaluate("document.querySelector('dialog form').requestSubmit()");
  await until("!document.querySelector('dialog[open]')");
  assert.match(await evaluate("Array.from(document.querySelectorAll('.feature-stat')).find(el => el.innerText.startsWith('Recovered')).innerText"), /300\.00/);
  await evaluate("Array.from(document.querySelectorAll('tr')).find(r => r.innerText.includes('Synthetic money lent')).querySelector('button').click()");
  await until("!!document.querySelector('dialog[open]')");
  await evaluate("Array.from(document.querySelectorAll('dialog button')).find(b => b.textContent === 'Record charge').click()");
  await until("!!document.querySelector('dialog[open] [name=initiatedDate]')");
  await evaluate("document.querySelector('dialog form').requestSubmit()");
  await until("!document.querySelector('dialog[open]')");
  await click("Monthly budget");
  assert.match(await evaluate("Array.from(document.querySelectorAll('.feature-stat')).find(el => el.innerText.startsWith('Card EMIs posted')).innerText"), /0\.00/);
  const screens = ["Daily hub", "Transactions", "Accounts", "Card statements", "Bills & policies", "EMIs & recoveries", "Monthly budget", "Payment calendar", "Salary & transfers", "Goals", "12-month plan", "Insights", "Debt & credit", "Reconciliation", "Cashback", "Receipts", "Monthly report", "Documents", "Investments", "Vehicles", "Tax", "Assistant", "Settings", "Dashboard"];
  for (const view of screens) {
    await click(view);
    await until("document.querySelector('h1')?.textContent === " + JSON.stringify(view));
  }
  await evaluate("new Promise((resolve,reject) => { const request=indexedDB.open('finance-atlas-web-v1');request.onsuccess=()=>{const db=request.result,tx=db.transaction('workspace','readwrite'),store=tx.objectStore('workspace'),get=store.get('ledger');get.onsuccess=()=>store.put({...get.result,revision:crypto.randomUUID()},'ledger');tx.oncomplete=()=>{db.close();resolve(true)};tx.onabort=()=>reject(tx.error)};request.onerror=()=>reject(request.error) })");
  await click("+ New transaction");
  await set("[name=account]", "bank");
  await set("[name=amount]", "1");
  await set("[name=note]", "Stale write must fail");
  await submit();
  await until("document.body.innerText.includes('changed in another tab')");
  await click("Lock workspace");
  await until("!!document.querySelector('[name=passphrase]')");
  await set("[name=passphrase]", "only-fictional-test-secret-123");
  await submit();
  await until("document.querySelector('h1')?.textContent === 'Dashboard'");
  await click("Monthly budget");
  await click("Edit budget");
  assert.equal(await evaluate("document.querySelector('[name=expense-0]').value"), "30000.00");
  await click("Close editor");
  await click("Receipts");
  await evaluate("(() => {const original=File.prototype.arrayBuffer;window.__originalFileRead=original;File.prototype.arrayBuffer=function(){if(this.name==='deferred.pdf'){window.__attachmentStarted=true;return new Promise(resolve=>{window.__finishAttachment=()=>resolve(new Uint8Array([1,2,3]).buffer)})}return original.call(this)};const d=new DataTransfer();d.items.add(new File([new Uint8Array([1,2,3])],'deferred.pdf',{type:'application/pdf'}));const input=document.querySelector('input[type=file]');input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until("window.__attachmentStarted === true");
  await click("Lock workspace");
  await until("!!document.querySelector('[name=passphrase]')");
  await evaluate("window.__finishAttachment();File.prototype.arrayBuffer=window.__originalFileRead;new Promise(resolve=>setTimeout(resolve,100))");
  assert.equal(await evaluate("document.querySelector('.atlas-welcome h1')?.textContent"), "Unlock your workspace");
  await set("[name=passphrase]", "only-fictional-test-secret-123");
  await submit();
  await until("document.querySelector('h1')?.textContent === 'Dashboard'");
  await click("Receipts");
  await evaluate("(() => {const d=new DataTransfer();d.items.add(new File(['fictional receipt bytes'], 'fictional-recovery.pdf',{type:'application/pdf'}));const input=document.querySelector('input[type=file]');input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until("document.querySelector('tbody')?.textContent.includes('fictional-recovery.pdf')");
  await click("Settings");
  await click("Security & backups");
  const portable = await evaluate("new Promise((resolve,reject)=>{const r=indexedDB.open('finance-atlas-web-v1');r.onsuccess=()=>{const db=r.result,q=db.transaction('workspace').objectStore('workspace').get('ledger');q.onsuccess=()=>{const e=q.result,b64=a=>btoa(String.fromCharCode(...new Uint8Array(a)));db.close();resolve(JSON.stringify({format:'finance-atlas-web-enc-v1',version:1,revision:e.revision,salt:b64(e.salt),iv:b64(e.iv),ciphertext:b64(e.ciphertext)}))};q.onerror=()=>reject(q.error)}})");
  await click("Settings");
  await evaluate("(() => {const d=new DataTransfer();d.items.add(new File([" + JSON.stringify(portable) + "], 'restore.atlasenc',{type:'application/json'}));const input=Array.from(document.querySelectorAll('input[type=file]')).find(i=>i.accept.startsWith('.atlasenc'));input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until("!!document.querySelector('dialog[open] [name=passphrase]')");
  await set("dialog [name=passphrase]", "only-fictional-test-secret-123");
  await evaluate("document.querySelector('dialog form').requestSubmit()");
  await until("document.body.innerText.includes('Ready to import')");
  await click("Replace local workspace");
  await until("!document.body.innerText.includes('Ready to import')");
  await click("Monthly budget");
  await click("Edit budget");
  assert.equal(await evaluate("document.querySelector('[name=expense-0]').value"), "30000.00");
  await click("Close editor");
  await click("Transactions");
  assert.equal(await evaluate("Array.from(document.querySelectorAll('tr')).some(el=>el.innerText.includes('Stale write must fail'))"), false);
  await click("Dashboard");
  for (const [width, height, deviceScaleFactor] of [[1440, 900, 1], [1536, 864, 1.25], [1280, 720, 1.5], [1366, 768, 1], [1024, 768, 1], [768, 1024, 1], [430, 932, 1], [390, 844, 1], [320, 700, 1]]) {
    await send("Emulation.setDeviceMetricsOverride", {width, height, deviceScaleFactor, mobile: false});
    assert.equal(await evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"), true, width + "px layout");
    assert.equal(await evaluate("document.querySelector('.balance-hero').getBoundingClientRect().top < innerHeight"), true, "Liquid balance visible at " + width);
    assert.equal(await evaluate("document.querySelectorAll('.atlas-kpi').length"), 4);
    if (width === 1440 && process.env.ATLAS_SCREENSHOT) {
      await until("getComputedStyle(document.querySelector('.atlas-kpi:last-child')).opacity === '1'");
      const shot = await send("Page.captureScreenshot", {format: "png"});
      writeFileSync(process.env.ATLAS_SCREENSHOT, Buffer.from(shot.data, "base64"));
    }
    if (width === 390 && process.env.ATLAS_SCREENSHOT_MOBILE) {
      await until("document.querySelector('.atlas-mobile-dock').getAnimations().every(a => a.playState === 'finished')");
      const shot = await send("Page.captureScreenshot", {format: "png"});
      writeFileSync(process.env.ATLAS_SCREENSHOT_MOBILE, Buffer.from(shot.data, "base64"));
    }
    if (width === 390) {
      const dock = "document.querySelector('.atlas-mobile-dock')";
      assert.equal(await evaluate(dock + ".querySelector('[aria-current=page]').textContent"), "Home");
      assert.equal(await evaluate(dock + ".getBoundingClientRect().bottom <= innerHeight"), true);
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.assistant-floating')).position"), "fixed");
      assert.equal(await evaluate("document.querySelector('.assistant-floating').getBoundingClientRect().bottom < " + dock + ".getBoundingClientRect().top"), true);
      await evaluate("document.querySelector('main.content').scrollTop = 240");
      await until("parseFloat(document.querySelector('.atlas-atmosphere').style.getPropertyValue('--atlas-drift')) > 0");
      await evaluate("document.querySelector('main.content').scrollTop = 0");
      await click("Quick add");
      await until("document.activeElement === document.querySelector('dialog[open] [name=amount]')");
      await key("Escape", "Escape", 27);
      await until("!document.querySelector('dialog[open]')");
      await click("Open Assistant");
      await until("!!document.querySelector('[role=dialog] .assistant-composer')");
      assert.equal(await evaluate("(() => {const box=document.querySelector('[role=dialog]').getBoundingClientRect(), send=document.querySelector('[aria-label=\"Send question\"]').getBoundingClientRect();return box.top>=0 && box.left>=0 && box.right<=innerWidth && send.bottom<=innerHeight;})()"), true);
      await click("Close Assistant");
      await until("!document.querySelector('[role=dialog]')");
      await evaluate("document.querySelector('[aria-label=\"Open navigation\"]').focus()");
      await key("Enter", "Enter", 13);
      await until("document.activeElement.getAttribute('aria-label') === 'Close navigation' && document.querySelector('main').inert && " + dock + ".inert");
      await key("Tab", "Tab", 9);
      assert.equal(await evaluate("document.activeElement.closest('#workspace-sidebar') !== null"), true);
      await key("Escape", "Escape", 27);
      await until("document.activeElement.getAttribute('aria-label') === 'Open navigation' && !document.querySelector('main').inert");
      await click("Hide amounts");
      await until("document.querySelector('.workspace').dataset.private === 'true'");
      assert.equal(await evaluate("document.querySelector('.atlas-history') === null && !document.querySelector('.atlas-overview').textContent.includes('₹')"), true);
      await click("Find a page");
      await until("document.querySelector('.atlas-command input')?.placeholder === 'Find a page…'");
      await key("Escape", "Escape", 27);
      await click("Show amounts");
      await until("document.querySelector('.workspace').dataset.private === 'false' && !!document.querySelector('.atlas-history')");
      await click("Open navigation");
      await click("Payments tools");
      await until("(() => {const child=document.querySelector('#atlas-nav-payments button:last-child'), nav=document.querySelector('#workspace-navigation');return child.getClientRects().length > 0 && child.getBoundingClientRect().bottom <= nav.getBoundingClientRect().bottom + 1;})()");
      if (process.env.ATLAS_DRAWER_SCREENSHOT) {
        await until("document.querySelector('#workspace-sidebar').getAnimations({subtree:true}).every(a => a.playState === 'finished')");
        const shot = await send("Page.captureScreenshot", {format: "png"});
        writeFileSync(process.env.ATLAS_DRAWER_SCREENSHOT, Buffer.from(shot.data, "base64"));
      }
      await click("Close navigation");
      assert.equal(await evaluate("document.querySelector('.atlas-search-trigger').getBoundingClientRect().width <= 41"), true, "Mobile search starts as an icon");
      await click("Search workspace");
      await until("document.activeElement === document.querySelector('.atlas-command input')");
      assert.ok(await evaluate("document.querySelector('.atlas-command input').getBoundingClientRect().width >= 240"));
      await key("Escape", "Escape", 27);
      await until("!document.querySelector('dialog[open]')");
    }
  }
  await send("Emulation.setDeviceMetricsOverride", {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false});
  await send("Emulation.setEmulatedMedia", {features: [{name: "prefers-reduced-motion", value: "no-preference"}]});
  await send("Input.dispatchKeyEvent", {type:"rawKeyDown", key:"k", code:"KeyK", modifiers:2, windowsVirtualKeyCode:75});
  await until("document.activeElement === document.querySelector('.atlas-command input')");
  await key("Escape", "Escape", 27);
  await until("innerWidth === 1440 && document.querySelector('.atlas-chart-draw').getAnimations().every(a=>a.playState === 'finished')");
  await click("3-month balance history");
  await until("document.querySelectorAll('.atlas-chart-hit button').length === 3");
  await evaluate("document.querySelector('.atlas-chart-hit button').focus()");
  assert.equal(await evaluate("document.querySelector('.atlas-chart-hit button').getAttribute('aria-pressed')"), "true");
  await click("12-month balance history");
  await until("document.querySelectorAll('.atlas-chart-hit button').length === 12");
  await click("Accounts");
  await until("document.querySelector('.atlas-nav-group button[aria-current=page]')?.getAttribute('aria-label') === 'Accounts'");
  await until("document.querySelector('.atlas-nav-selection').getAnimations().length === 0");
  assert.equal(await evaluate("Math.abs(document.querySelector('.atlas-nav-selection').getBoundingClientRect().top - document.querySelector('.atlas-nav-group button[aria-current=page]').getBoundingClientRect().top) < 1"), true);
  await click("Go back");
  await until("document.querySelector('h1')?.textContent === 'Dashboard'");
  await click("Collapse sidebar");
  await until("document.querySelector('.workspace').dataset.collapsed === 'true'");
  assert.equal(await evaluate("document.querySelector('[aria-label=\"Accounts\"]').getAttribute('title')"), "Accounts");
  await click("Settings");
  await click("Display & navigation");
  await evaluate("document.querySelector('.atlas-setting-switch input').click()");
  await until("document.querySelector('.workspace').dataset.motion === 'reduced'");
  await evaluate("document.querySelector('.atlas-setting-switch input').click()");
  await until("document.querySelector('.workspace').dataset.motion === 'full'");
  await click("Use dark theme");
  await until("document.documentElement.dataset.theme === 'dark'");
  await click("Dashboard");
  await until("getComputedStyle(document.querySelector('.atlas-brief')).backgroundColor === 'rgb(27, 44, 40)'");
  if (process.env.ATLAS_DARK_SCREENSHOT) {
    await send("Emulation.setDeviceMetricsOverride", {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false});
    await evaluate("new Promise(resolve=>setTimeout(resolve, 650))");
    const shot = await send("Page.captureScreenshot", {format: "png", captureBeyondViewport: true});
    writeFileSync(process.env.ATLAS_DARK_SCREENSHOT, Buffer.from(shot.data, "base64"));
  }
  await send("Emulation.setEmulatedMedia", {features: [{name: "prefers-reduced-motion", value: "reduce"}]});
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.atlas-chart-draw')).animationName"), "none");
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.atlas-nav-selection')).transitionDuration"), "0s");
  await click("Expand sidebar");
  await until("document.querySelector('.workspace').dataset.collapsed === 'false'");
  for (const width of [1440, 390]) {
    await send("Emulation.setDeviceMetricsOverride", {width, height: 900, deviceScaleFactor: 1, mobile: false});
    if (width === 390) {
      await click("Open navigation");
      await until("document.querySelector('aside').dataset.drawer === 'true'");
      await click("Close navigation");
      await until("document.querySelector('aside').dataset.drawer === 'false'");
    }
    for (const view of screens) {
      if (width === 390 && view !== "Settings") await click("Open navigation");
      await click(view);
      await until("document.querySelector('h1')?.textContent === " + JSON.stringify(view));
      assert.equal(await evaluate("document.querySelector('.workspace').dataset.theme"), "dark", view + " retains dark theme");
      assert.equal(await evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"), true, view + " dark at " + width);
    }
  }
  await send("Emulation.setDeviceMetricsOverride", {width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await click("Collapse sidebar");
  await until("document.querySelector('.workspace').dataset.collapsed === 'true'");
  await reload();
  await until("!!document.querySelector('.workspace')");
  assert.equal(await evaluate("document.documentElement.dataset.theme"), "dark", "Refresh retains the theme");
  assert.equal(await evaluate("document.querySelector('.workspace').dataset.collapsed"), "true", "Sidebar preference persists");
  await click("Expand sidebar");
  await until("document.querySelector('.workspace').dataset.collapsed === 'false'");
  await click("Settings");
  await click("Display & navigation");
  await click("Use light theme");
  await until("document.documentElement.dataset.theme === 'light'");
  for (const placement of ["right", "top-centered", "bottom-wide", "left"]) {
    await set("[name=layout]", placement);
    await click("Save navigation preferences");
    await until("document.querySelector('.workspace').dataset.nav === " + JSON.stringify(placement));
    assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true, placement + " navigation fits desktop");
    if (placement === "bottom-wide") {
      await send("Emulation.setDeviceMetricsOverride", {width: 390, height: 844, deviceScaleFactor: 1, mobile: false});
      await until("document.querySelector('.atlas-mobile-dock').getClientRects().length === 1 && !document.querySelector('#workspace-sidebar').getClientRects().length");
      await click("Open navigation");
      await until("document.activeElement.getAttribute('aria-label') === 'Close navigation'");
      await click("Close navigation");
      await send("Emulation.setDeviceMetricsOverride", {width: 1440, height: 900, deviceScaleFactor: 1, mobile: false});
    }
  }
  await click("Dashboard");
  await send("Emulation.setEmulatedMedia", {features: []});
  await send("Emulation.setDeviceMetricsOverride", {width: 390, height: 844, deviceScaleFactor: 1, mobile: false});
  await send("Emulation.setEmulatedMedia", {media: "print"});
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.atlas-mobile-dock')).display === 'none' && getComputedStyle(document.querySelector('main')).overflowY === 'visible'"), true);
  await send("Emulation.setEmulatedMedia", {media: ""});
  await send("Emulation.setDeviceMetricsOverride", {width: 390, height: 790, deviceScaleFactor: 1, mobile: false});
  for (const [width, height] of [[1440, 900], [390, 790]]) {
    await send("Emulation.setDeviceMetricsOverride", {width, height, deviceScaleFactor: 1, mobile: false});
    for (const view of screens) {
      if (width === 390 && view !== "Settings") await click("Open navigation");
      await click(view);
      await until("document.querySelector('h1')?.textContent === " + JSON.stringify(view));
      assert.equal(await evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"), true, view + " at " + width + "px");
      if (width === 1440 && view === "Payment calendar" && process.env.ATLAS_CALENDAR_SCREENSHOT) {
        const shot = await send("Page.captureScreenshot", {format: "png", captureBeyondViewport: true});
        writeFileSync(process.env.ATLAS_CALENDAR_SCREENSHOT, Buffer.from(shot.data, "base64"));
      }
    }
  }
  if (process.env.ATLAS_MOBILE_SCREENSHOT) {
    await until("getComputedStyle(document.querySelector('.atlas-kpi:last-child')).opacity === '1'");
    const shot = await send("Page.captureScreenshot", {format: "png", captureBeyondViewport: true});
    writeFileSync(process.env.ATLAS_MOBILE_SCREENSHOT, Buffer.from(shot.data, "base64"));
  }
  assert.equal(await evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"), true,
    JSON.stringify(await evaluate("Array.from(document.querySelectorAll('body *')).filter(el => el.getBoundingClientRect().right > innerWidth + 1).map(el => [el.tagName, el.className, Math.round(el.getBoundingClientRect().width)]).slice(0, 10)")));
  await click("Dashboard");
  await click("+ New transaction");
  await click("Paste alert");
  await evaluate("(() => {const e=document.querySelector('.atlas-alert-review textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'INR 1,234.50 debited from A/c XX1234 on 10-11-2026. Available balance INR 9,000.00');e.dispatchEvent(new Event('input',{bubbles:true}));})()");
  await click("Review alert");
  await until("document.body.innerText.includes('1234.50')");
  await click("Use these suggestions");
  assert.equal(await evaluate("document.querySelector('[name=amount]').value"), "1234.50");
  await click("Paste alert");
  assert.equal(await evaluate("document.querySelector('.atlas-alert-review textarea').value"), "");
  await click("Close editor");
  await click("Settings");
  await click("Security & backups");
  await set("[name=idleMinutes]", "5");
  await click("Save vault preferences");
  await until("document.querySelector('.atlas-status-island')?.textContent.includes('Saved to this device')");
  await evaluate("window.__realNow = Date.now; Date.now = () => window.__realNow() + 360001; document.dispatchEvent(new Event('visibilitychange'))");
  await until("document.querySelector('.atlas-welcome h1')?.textContent === 'Unlock your workspace'");
  await evaluate("Date.now = window.__realNow");
  await set("[name=passphrase]", "only-fictional-test-secret-123");
  await submit();
  await until("document.querySelector('h1')?.textContent === 'Dashboard'");
  await click("Accounts");
  assert.equal(await evaluate("document.body.innerText.includes('Synthetic cash')"), true, "Auto-lock preserves the saved vault");
  await evaluate("[...document.querySelectorAll('button')].find(button => button.textContent === 'Edit / confirm balance').focus()");
  await key("Enter", "Enter", 13);
  await until("document.querySelector('dialog[open]')?.getAttribute('aria-labelledby')");
  assert.match(await evaluate("document.getElementById(document.querySelector('dialog[open]').getAttribute('aria-labelledby')).textContent"), /Account & balance/);
  await key("Escape", "Escape", 27);
  await until("document.activeElement.textContent === 'Edit / confirm balance'");

  await send("Browser.setDownloadBehavior", {behavior:"allow", downloadPath:scratch});
  await click("Settings");
  await click("Security & backups");
  await until("document.body.innerText.includes('A separate device library backup is needed.')");
  await click("Download device backup");
  const deviceFile = resolve(scratch, "Finance_Atlas_Device_" + sampleDate + ".atlasdevice");
  for (let attempt = 0; attempt < 80 && !existsSync(deviceFile); attempt++)
    await new Promise(resolve => setTimeout(resolve, 100));
  const backup = readFileSync(deviceFile, "utf8");
  assert.equal(JSON.parse(backup).format, "finance-atlas-device-backup-v1");
  assert.ok(!backup.includes("What are my savings?") && !backup.includes("test-locked.pdf"));
  await until("document.body.innerText.includes('Local recovery copy saved.')");
  await click("Card statements");
  await click("Import card transactions");
  await until("document.querySelector('[name=statementAccount]')?.value === 'card'");
  await evaluate(`(() => {
    const data = new DataTransfer();
    data.items.add(new File([${JSON.stringify("Date,Description,Debit,Credit\n" + sampleDate + ",Synthetic card purchase,123.45,\n" + sampleDate + ",Card payment,,90\n" + sampleDate + ",Unreadable amount,abc,")}], 'card.csv'));
    const input = document.querySelector('[name=statementFile]');
    input.files = data.files;
    input.dispatchEvent(new Event('input', {bubbles:true}));
  })()`);
  await until("document.querySelector('.atlas-mapping strong')?.textContent === 'card.csv'");
  await until("!!document.querySelector('[aria-label=\"Include row 2\"]')");
  assert.equal(await evaluate("document.querySelector('.atlas-mapping details').open"), false, "Confident mappings keep advanced inputs out of the way");
  assert.match(await evaluate("document.querySelector('.statement-row-issues summary').textContent"), /1 row was skipped/);
  assert.equal(await evaluate("document.querySelector('[aria-label=\"Include row 2\"]').checked"), false);
  await click("Import reviewed statement");
  await until("document.body.innerText.includes('1 row imported or matched')");
  await click("Transactions");
  await until("document.body.innerText.includes('Synthetic card purchase')");
  await click("Documents");
  await evaluate(`(() => {
    const bank = Array.from(document.querySelectorAll('.atlas-intake-options select')).find(select => select.querySelector('option[value=bank]'));
    bank.value = 'bank';
    bank.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await evaluate(`(() => {
    const data = new DataTransfer();
    data.items.add(new File([${JSON.stringify("Date,Description,Debit,Credit\n" + sampleDate + ",Synthetic birthday party,29.50,0")}], 'birthday.csv'));
    const input = document.querySelector('[aria-label="Add financial documents"]');
    input.files = data.files;
    input.dispatchEvent(new Event('input', {bubbles:true}));
  })()`);
  await until("[...document.querySelectorAll('button')].some(button=>button.textContent === 'Add to #birthday')");
  await click("Add to #birthday");
  await click("Select ready rows");
  await click("Post selected rows");
  await until("document.body.innerText.includes('Reconciliation finished')");
  await click("Transactions");
  await until("[...document.querySelectorAll('tbody tr')].some(row=>row.textContent.includes('Synthetic birthday party') && row.textContent.includes('#birthday'))");
  assert.deepEqual(errors, []);
  assert.deepEqual(remote, []);

  recoveryServer = createServer(server.listeners("request")[0]);
  await new Promise(resolve => recoveryServer.listen(0, "127.0.0.1", resolve));
  await send("Page.navigate", {url:"http://127.0.0.1:" + recoveryServer.address().port});
  await until("!!document.querySelector('[name=confirm]')");
  await set("[name=passphrase]", "synthetic-destination-secret");
  await set("[name=confirm]", "synthetic-destination-secret");
  await submit();
  await until("document.querySelector('h1')?.textContent === 'Dashboard'");
  await click("Settings");
  await click("Security & backups");
  await evaluate("(() => {const data = new DataTransfer();data.items.add(new File([" +
    JSON.stringify(backup) + "], 'test.atlasdevice'));const input = document.querySelector('[name=deviceBackup]');input.files = data.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until("!!document.querySelector('dialog[open]')");
  await set("dialog [name=passphrase]", "invalid-test-passphrase");
  await click("Restore device library");
  await until("document.querySelector('dialog').textContent.includes('passphrase is incorrect')");
  await set("dialog [name=passphrase]", "only-fictional-test-secret-123");
  await click("Restore device library");
  await until("document.body.innerText.includes('encrypted device records restored') && !document.querySelector('dialog[open]')");
  assert.equal(await evaluate("document.body.innerText.includes('device records restored. Check the restored documents')"), true);
  await click("Assistant");
  await until("document.querySelector('[role=log]')?.textContent.includes('What are my savings?')");
  await click("Accounts");
  assert.equal(await evaluate("document.body.innerText.includes('Synthetic cash')"), false, "Device-library restore does not overwrite the destination ledger");
  completeRecoveryServer = createServer(server.listeners("request")[0]);
  await new Promise(resolve => completeRecoveryServer.listen(0, "127.0.0.1", resolve));
  await send("Page.navigate", {url:"http://127.0.0.1:" + completeRecoveryServer.address().port});
  await until("!!document.querySelector('[name=confirm]')");
  await set("[name=passphrase]", "synthetic-complete-destination-secret");
  await set("[name=confirm]", "synthetic-complete-destination-secret");
  await submit();
  await until("document.querySelector('h1')?.textContent === 'Dashboard'");
  await click("Settings");await click("Security & backups");
  await evaluate("new Promise((resolve,reject)=>{const r=indexedDB.open('finance-atlas-web-v1');r.onsuccess=()=>{const db=r.result,tx=db.transaction('workspace','readwrite'),store=tx.objectStore('workspace'),get=store.get('ledger');get.onsuccess=()=>store.put({...get.result,revision:crypto.randomUUID()},'ledger');tx.oncomplete=()=>{db.close();resolve(true)};tx.onabort=()=>reject(tx.error)};r.onerror=()=>reject(r.error)})");
  await evaluate("(() => {const d=new DataTransfer();d.items.add(new File([" + JSON.stringify(backup) + "], 'library.atlasdevice'));const input=document.querySelector('[name=deviceBackup]');input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until("!!document.querySelector('dialog[open] [name=passphrase]')");
  await set("dialog [name=passphrase]", "only-fictional-test-secret-123");
  await click("Restore device library");
  await until("document.querySelector('dialog[open]')?.textContent.includes('vault changed during restore')");
  await click("Close editor");await click("Lock workspace");
  await until("!!document.querySelector('[name=passphrase]')");
  await set("[name=passphrase]", "synthetic-complete-destination-secret");await submit();
  await until("document.querySelector('h1')?.textContent === 'Dashboard'");
  await click("Settings");await click("Security & backups");
  await evaluate("(() => {const d=new DataTransfer();d.items.add(new File(['{invalid'], 'damaged.atlasenc',{type:'application/json'}));const input=[...document.querySelectorAll('input[type=file]')].find(i=>i.accept.startsWith('.atlasenc'));input.focus();input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until("!!document.querySelector('dialog[open] [name=passphrase]')");
  await set("dialog [name=passphrase]", "only-fictional-test-secret-123");
  await evaluate("document.querySelector('dialog form').requestSubmit()");
  await until("!!document.querySelector('dialog[open] [role=alert]')");
  await click("Close editor");
  await until("document.activeElement?.matches('input[accept^=\".atlasenc\"]')");
  await evaluate("(() => {const d=new DataTransfer();d.items.add(new File([" + JSON.stringify(portable) + "], 'ledger.atlasenc',{type:'application/json'}));const input=[...document.querySelectorAll('input[type=file]')].find(i=>i.accept.startsWith('.atlasenc'));input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until("!!document.querySelector('dialog[open] [name=passphrase]')");
  await set("dialog [name=passphrase]", "incorrect-fictional-passphrase");
  await evaluate("document.querySelector('dialog form').requestSubmit()");
  try {await until("!!document.querySelector('dialog[open] [role=alert]')");}
  catch (error) {throw Error(String(error) + " · dialog: " + await evaluate("document.querySelector('dialog[open]')?.innerText || 'closed'"));}
  await click("Close editor");
  await until("!document.querySelector('dialog[open]')");
  assert.equal(await evaluate("document.body.innerText.includes('Ready to import')"), false, "Cancelling an invalid backup leaves no replacement preview");
  await evaluate("(() => {const d=new DataTransfer();d.items.add(new File([" + JSON.stringify(portable) + "], 'ledger.atlasenc',{type:'application/json'}));const input=[...document.querySelectorAll('input[type=file]')].find(i=>i.accept.startsWith('.atlasenc'));input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until("!!document.querySelector('dialog[open] [name=passphrase]')");
  await set("dialog [name=passphrase]", "only-fictional-test-secret-123");
  await evaluate("document.querySelector('dialog form').requestSubmit()");
  await until("document.body.innerText.includes('Ready to import')");
  await click("Replace local workspace");
  await until("document.body.innerText.includes('Ledger restored. Review the ledger')");
  await evaluate("(() => {const d=new DataTransfer();d.items.add(new File([" + JSON.stringify(backup) + "], 'library.atlasdevice'));const input=document.querySelector('[name=deviceBackup]');input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until("!!document.querySelector('dialog[open] [name=passphrase]')");
  await set("dialog [name=passphrase]", "only-fictional-test-secret-123");
  await click("Restore device library");
  await until("document.body.innerText.includes('device records restored. Check the restored documents')");
  await evaluate("(() => {const d=new DataTransfer();d.items.add(new File([" + JSON.stringify(backup) + "], 'library.atlasdevice'));const input=document.querySelector('[name=deviceBackup]');input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until("!!document.querySelector('dialog[open] [name=passphrase]')");
  await set("dialog [name=passphrase]", "only-fictional-test-secret-123");
  await click("Restore device library");
  await until("document.querySelector('dialog[open]')?.textContent.includes('empty device library')");
  await click("Close editor");
  await click("Lock workspace");
  await until("!!document.querySelector('[name=passphrase]')");
  await set("[name=passphrase]", "synthetic-complete-destination-secret");await submit();
  await until("document.querySelector('h1')?.textContent === 'Dashboard'");
  await click("Settings");await click("Security & backups");
  assert.equal(await evaluate("document.body.innerText.includes('Not confirmed in this session.')"), true, "Restore status resets after locking");
  await click("Accounts");
  assert.equal(await evaluate("document.body.innerText.includes('Synthetic cash')"), true, "Ledger survives the subsequent device-library restore");
  const restoredArchive = await evaluate("new Promise((resolve,reject)=>{const r=indexedDB.open('finance-atlas-web-v1');r.onsuccess=()=>{const db=r.result,q=db.transaction('workspace').objectStore('workspace').get('ledger');q.onsuccess=()=>{const e=q.result,b64=a=>btoa(String.fromCharCode(...new Uint8Array(a)));db.close();resolve(JSON.stringify({salt:b64(e.salt),iv:b64(e.iv),ciphertext:b64(e.ciphertext)}))};q.onerror=()=>reject(q.error)}})");
  const sourceLedger = await syntheticLedger(portable, "only-fictional-test-secret-123");
  const restoredLedger = await syntheticLedger(restoredArchive, "synthetic-complete-destination-secret");
  for (const field of ["accounts", "transactions", "loans", "budgets", "receipts"]) assert.deepEqual(restoredLedger[field], sourceLedger[field], field + " survives recovery unchanged");
  await click("Receipts");
  await until("document.querySelector('tbody')?.textContent.includes('fictional-recovery.pdf')");
  await click("Documents");
  await until("document.body.innerText.includes('test-locked.pdf')");
  await click("Assistant");
  await until("document.querySelector('[role=log]')?.textContent.includes('What are my savings?')");
  await evaluate("window.__originalIndexedDbOpen = indexedDB.open; indexedDB.open = () => {throw Error('Synthetic storage failure')}");
  await click("Settings");await click("Security & backups");
  await until("document.body.innerText.includes('Could not check this device library.')");
  await evaluate("indexedDB.open = window.__originalIndexedDbOpen");
  interruptedRecoveryServer = createServer(server.listeners("request")[0]);
  await new Promise(resolve => interruptedRecoveryServer.listen(0, "127.0.0.1", resolve));
  await send("Page.navigate", {url:"http://127.0.0.1:" + interruptedRecoveryServer.address().port});
  await until("!!document.querySelector('[name=confirm]')");
  await set("[name=passphrase]", "synthetic-interrupted-secret");
  await set("[name=confirm]", "synthetic-interrupted-secret");await submit();
  await until("document.querySelector('h1')?.textContent === 'Dashboard'");
  await click("Settings");await click("Security & backups");
  await evaluate(`(() => {
    const original = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete');
    window.__recoveryOnComplete = original;
    Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {...original, set(handler) {
      if (typeof handler === 'function' && this.objectStoreNames.contains('workspace') && this.objectStoreNames.contains('deviceRecords')) {
        return original.set.call(this, function(event) {
          window.__interruptedRecoveryCommits = (window.__interruptedRecoveryCommits || 0) + 1;
          [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Lock workspace').click();
          // Simulate a completion result lost after the database commit.
        });
      }
      return original.set.call(this, handler);
    }});
  })()`);
  await evaluate("(() => {const d=new DataTransfer();d.items.add(new File([" + JSON.stringify(backup) + "], 'library.atlasdevice'));const input=document.querySelector('[name=deviceBackup]');input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await until("!!document.querySelector('dialog[open] [name=passphrase]')");
  await set("dialog [name=passphrase]", "only-fictional-test-secret-123");await click("Restore device library");
  await until("!!document.querySelector('[name=passphrase]') && !document.querySelector('dialog[open]')");
  await evaluate("Object.defineProperty(IDBTransaction.prototype, 'oncomplete', window.__recoveryOnComplete); true");
  assert.equal(await evaluate("window.__interruptedRecoveryCommits"), 1, "The completed restore was not automatically retried");
  await set("[name=passphrase]", "synthetic-interrupted-secret");await submit();
  await until("document.querySelector('h1')?.textContent === 'Dashboard'");
  await click("Settings");await click("Security & backups");
  assert.equal(await evaluate("document.body.innerText.includes('Not confirmed in this session. If a previous restore was interrupted')"), true);
  await click("Assistant");await until("document.querySelector('[role=log]')?.textContent.includes('What are my savings?')");
  assert.deepEqual(errors, []);
  console.log("Production build verified on desktop and mobile. Keyboard navigation, privacy, local ledger, encrypted device recovery, and stale-write rejection passed with fictional records.");
}

try { await main(); }
finally {
  socket?.close();
  browser?.kill();
  server.close();
  recoveryServer?.close();
  completeRecoveryServer?.close();
  interruptedRecoveryServer?.close();
  if (scratch.startsWith(resolve(tmpdir()) + sep)) {
    try { rmSync(scratch, {recursive: true, force: true, maxRetries: 5, retryDelay: 150}); } catch {}
  }
}
