// node scripts/validate-mft-browser.mjs [local origin] [music folder] [audio filename]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { access, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const [origin = 'https://localhost:4198', suppliedFolder, suppliedTrack] = process.argv.slice(2);
const url = new URL(origin);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'Use a local production preview');
url.searchParams.set('mode', 'audio');
url.hash = 'asrc=mft&mftv=fan';
const demos = fileURLToPath(new URL('../public/demo/', import.meta.url));

async function musicFolder(scratch) {
  if (suppliedFolder) return path.resolve(suppliedFolder);
  const folder = path.join(scratch, 'music');
  const entries = unzipSync(await readFile(path.join(demos, 'mft/rite-excerpt.zip')));
  for (const [name, bytes] of Object.entries(entries)) {
    if (name.endsWith('/')) continue;
    const target = path.join(folder, name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  await copyFile(path.join(demos, 'library/rite-of-spring.mid'), path.join(folder, 'Rite of Spring.mid'));
  return folder;
}

async function chromiumPath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const name of ['chromium', 'google-chrome', 'chromium-browser', 'chrome.exe']) candidates.push(path.join(dir, name));
  }
  for (const file of candidates) {
    try { await access(file); return file; } catch { /* try the next install */ }
  }
  throw Error('Chromium was not found. Set CHROME_PATH to the browser executable.');
}

// Chromium’s debugger pipe belongs to this process and opens no network port.
function debuggerPipe(child) {
  const events = new EventEmitter();
  const pending = new Map();
  let id = 0, buffer = '';
  child.stdio[4].setEncoding('utf8');
  child.stdio[4].on('data', data => {
    buffer += data;
    let end;
    while ((end = buffer.indexOf('\0')) >= 0) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message.id) {
        const done = pending.get(message.id);
        pending.delete(message.id);
        if (done) message.error ? done.reject(Error(message.error.message)) : done.resolve(message.result);
      } else events.emit(message.method, message.params);
    }
  });
  const fail = error => { for (const wait of pending.values()) wait.reject(error); pending.clear(); };
  child.on('error', fail);
  child.on('exit', () => fail(Error('Chromium exited while the browser check was running')));
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const seq = ++id;
    pending.set(seq, { resolve, reject });
    child.stdio[3].write(JSON.stringify({ id: seq, method, params, sessionId }) + '\0', error => {
      if (error) { pending.delete(seq); reject(error); }
    });
  });
  return { send, events };
}

async function verify(debug, folder) {
  const { targetId } = await debug.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await debug.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => debug.send(method, params, sessionId);
  const errors = [];
  debug.events.on('Runtime.exceptionThrown', ({ exceptionDetails }) => errors.push(exceptionDetails.exception?.description || exceptionDetails.text));
  const js = async expression => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, userGesture: true, returnByValue: true });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const wait = async (condition, label, timeout = 20000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (errors.length) throw Error(errors.join('\n'));
      if (await js(condition)) return;
      await sleep(100);
    }
    throw Error('Timed out waiting for ' + label);
  };
  const element = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const folderInput = element('[data-spatial-section="Music folder"] input[webkitdirectory]');
  const trackSelect = element('select[aria-label="Audio file"]');
  const view = element('select[aria-label="MFT view"]');
  const audio = element('audio[aria-label="Timeline audio"]');
  const canvas = element('section canvas');
  const change = async (select, value) => {
    await js(`{const s=${select};s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change',{bubbles:true}))}`);
    await wait(`${select}?.value === ${JSON.stringify(value)}`, value);
  };
  const mouse = (type, x, y, buttons) => send('Input.dispatchMouseEvent', { type, x, y, buttons, button: 'left', clickCount: 1 });
  const position = subject => js(`(()=>{const r=${subject}.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,width:r.width,height:r.height}})()`);
  const seek = async time => {
    await js(`${audio}.pause();${audio}.currentTime=${time}`);
    await wait(`!${audio}.seeking && Math.abs(${audio}.currentTime-${time}) < .06`, 'recording seek');
  };
  // Sample the actual rendered pixels, independent of menus and transport text.
  // The app retains its WebGL drawing buffer for its own Save PNG action.
  const frame = async () => {
    await sleep(300);
    const data = await js(`(()=>{const c=document.createElement('canvas');c.width=128;c.height=80;
      const ctx=c.getContext('2d');ctx.drawImage(${canvas},0,0,128,80);
      return btoa(String.fromCharCode(...ctx.getImageData(0,0,128,80).data));})()`);
    return Buffer.from(data, 'base64');
  };
  const difference = (a, b) => {
    let sum = 0;
    for (let i = 0; i < a.length; i += 4) {
      for (let c = 0; c < 3; c++) sum += Math.abs(a[i+c] - b[i+c]);
    }
    return sum / (a.length * 0.75);
  };
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  // A tab surviving a deploy must be able to switch views without downloading a retired scene chunk.
  await send('Network.setBlockedURLs', { urls: ['*/assets/MftLandscape-*.js', '*/assets/MftStage-*.js', '*/assets/MftFlight-*.js'] });
  await send('Page.navigate', { url: url.href });
  await wait(`!!${folderInput}`, 'music folder input');
  await js(`${folderInput}.scrollIntoView({block:'center',behavior:'instant'})`);
  await sleep(250);
  const pick = await position(folderInput);
  assert.ok(await js(`document.elementFromPoint(${pick.x},${pick.y})===${folderInput}`), 'Folder chooser must be reachable by mouse');
  await send('Page.setInterceptFileChooserDialog', { enabled: true });
  const chooser = once(debug.events, 'Page.fileChooserOpened', { signal: AbortSignal.timeout(12000) });
  await mouse('mousePressed', pick.x, pick.y, 1); await mouse('mouseReleased', pick.x, pick.y, 0);
  const [{ backendNodeId }] = await chooser;
  await send('DOM.setFileInputFiles', { backendNodeId, files: [folder] });
  await send('Page.setInterceptFileChooserDialog', { enabled: false });
  await wait(`${trackSelect}?.options.length > 1`, 'folder track list');
  const track = suppliedTrack || await js(`${trackSelect}.options[1].value`);
  await change(trackSelect, track);
  await wait(`!!${view} && ${audio}.readyState >= 2`, 'verified folder recording', 180000);
  await js('document.activeElement.blur();window.scrollTo(0,0)');
  await seek(0);
  await change(view, 'landscape');
  const opening = await frame();
  let lit = 0;
  for (let i = 0; i < opening.length; i += 4) if (Math.max(opening[i], opening[i+1], opening[i+2]) > 100) lit++;
  assert.ok(lit > 80, 'Opening landscape must contain visible geometry');
  const when = Math.min(17.5, await js(`${audio}.duration`) / 2);
  await seek(when);
  const canonical = await frame();
  await change(view, 'fan');
  const fan = await frame();
  const box = await position(canvas);
  const dx = box.width * 0.14, dy = -box.height * 0.185;
  await mouse('mousePressed', box.x, box.y, 1);
  for (let step = 1; step <= 10; step++) {
    await mouse('mouseMoved', box.x+dx*step/10, box.y+dy*step/10, 1);
    await sleep(24);
  }
  await mouse('mouseReleased', box.x+dx, box.y+dy, 0);
  assert.ok(difference(fan, await frame()) > 1, 'The test must actually orbit the fan');
  await change(view, 'landscape');
  assert.ok(difference(canonical, await frame()) < 1, 'Switching from the orbited fan must restore the above-ground landscape camera');
  await js(`${audio}.play()`);
  await wait(`${audio}.currentTime > ${when} + .5`, 'real audio playback');
  await js(`${audio}.pause()`);
  const playing = await frame();
  assert.ok(difference(canonical, playing) > 0.05, 'The landscape must move with the recording');
  await seek(0);
  assert.ok(difference(opening, await frame()) < 1, 'Seeking to the start must restore the measured opening preview');
  await change(view, 'flight');
  await seek(when);
  const flight = await frame();
  assert.ok(difference(canonical, flight) > 2, 'Prism flight must render a distinct scene');
  await seek(when * 0.6);
  assert.ok(difference(flight, await frame()) > 0.05, 'Prism flight must respond to the recording’s playhead');
  await seek(when);
  assert.ok(difference(flight, await frame()) < 1, 'Returning to the same instant must reconstruct the flight');
  assert.deepEqual(errors, []);
  console.log(`PASS ${await js('document.title')} · ${track} · folder chooser, opening preview, orbit reset, playback, rewind and Prism flight`);
}

const scratch = await mkdtemp(path.join(tmpdir(), 'mft-browser-'));
let browser;
try {
  const folder = await musicFolder(scratch);
  browser = spawn(await chromiumPath(), ['--headless=new', '--remote-debugging-pipe', '--allow-insecure-localhost',
    '--no-first-run', '--no-default-browser-check', `--user-data-dir=${path.join(scratch,'chrome')}`, '--window-size=1440,900', 'about:blank'],
    { stdio: ['ignore','ignore','ignore','pipe','pipe'] });
  const debug = debuggerPipe(browser);
  const timeout = AbortSignal.timeout(240000);
  try {
    await Promise.race([verify(debug, folder), once(timeout, 'abort').then(() => { throw Error('Browser validation timed out'); })]);
  } finally {
    if (browser.pid && browser.exitCode === null && browser.signalCode === null) {
      const closed = once(browser, 'exit');
      const watchdog = setTimeout(() => browser.kill('SIGKILL'), 3000);
      try {
        await debug.send('Browser.close').catch(() => {});
        await closed;
      } finally { clearTimeout(watchdog); }
    }
  }
} finally {
  await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
}
