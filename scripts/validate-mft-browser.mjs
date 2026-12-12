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
import { build } from 'esbuild';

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
  const control = label => element('[aria-label=' + JSON.stringify(label) + ']');
  const driver = control('Visual driver');
  const companion = control('Companion MIDI');
  const shape = control('Prism trail shape');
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
  const recording = await js(`${audio}.currentSrc`);
  const score = await js(`${companion}?.options[1]?.value`);
  if (await js(`${companion}?.value`)) await change(companion, '');
  await wait(`${driver}.querySelector('[value="both"]').disabled`, 'MFT with no companion score');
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
  await wait(`!!${shape}`, 'shared Prism studio for a recording with no score');
  await wait(`!${element('[data-spatial-menu="Flight preparation"]')}`, 'measured flight events');
  // Exercise the actual desktop-to-XR adapter against the production DOM.
  const spatial = await build({ entryPoints: [fileURLToPath(new URL('../src/lib/spatialMenu.ts', import.meta.url))],
    bundle: true, write: false, format: 'iife', globalName: 'spatialQA' });
  await js(spatial.outputFiles[0].text);
  const xrItem = label => `spatialQA.readSpatialMenus(document).flatMap(s=>s.items).find(i=>i.label===${JSON.stringify(label)})`;
  const xrClick = async label => {
    const item = xrItem(label);
    assert.ok(await js(`!!(${item}) && !${item}.disabled`), 'Missing or disabled control: ' + label);
    await js(`${item}.element.click()`);
  };
  const xrSet = async (label, value) => {
    const item = xrItem(label);
    assert.ok(await js(`!!(${item}) && !${item}.disabled`), 'Missing or disabled control: ' + label);
    await js(`spatialQA.setMenuValue(${item}, ${JSON.stringify(value)})`);
    await wait(`${control(label)}.value === ${JSON.stringify(value)}`, label + ' ' + value);
  };
  const checkTransport = async expectedDriver => {
    assert.equal(await js(`${control('Audio source')}.value`), 'mft');
    assert.equal(await js(`${trackSelect}.value`), track);
    assert.equal(await js(`${audio}.currentSrc`), recording);
    assert.equal(await js(`${driver}.value`), expectedDriver);
  };
  const studioOptions = () => js(`JSON.stringify({
    showcases:[...document.querySelectorAll('[data-spatial-section="Scenes"] .scene-grid button[aria-label]')].map(b=>b.ariaLabel),
    effects:[...document.querySelectorAll('[data-spatial-section="Flight FX"] input')].map(i=>[i.ariaLabel,i.min,i.max,i.step]),
    shapes:[...${shape}.options].map(o=>o.value),
    finishes:[...${control('Prism surface')}.options].map(o=>o.value),
    cameras:[...${control('Camera follow style')}.options].map(o=>o.value)
  })`);
  const measuredStudio = JSON.parse(await studioOptions());
  assert.equal(measuredStudio.showcases.length, 18);
  assert.ok(measuredStudio.effects.length >= 13);
  assert.deepEqual(measuredStudio.shapes, ['spectrum','sphere','crystal','torus','knot','rosette','shell','mesh','glb','mixed']);
  for (const label of [...measuredStudio.showcases, ...measuredStudio.effects.map(([label]) => label)]) {
    assert.ok(await js(`!!(${xrItem(label)})`), 'Missing from VR menu: ' + label);
  }
  const showTab = async (tab, visibleLabel) => {
    const button = `[...document.querySelectorAll('.studio-nav button')].find(b=>b.textContent===${JSON.stringify(tab)})`;
    await js(`${button}.click()`);
    await wait(`${button}.ariaPressed==='true' && ${control(visibleLabel)}.getClientRects().length > 0`, tab + ' panel');
  };
  await showTab('Scenes', 'Lumen Tide');
  await xrClick('Lumen Tide');
  await showTab('Motion', 'Flight weave');
  assert.deepEqual(measuredStudio.effects.find(([label]) => label === 'Flight weave'), ['Flight weave','0','2','0.05']);
  const weave = await frame();
  await xrSet('Flight weave', '0.2');
  assert.ok(difference(weave, await frame()) > 1, 'Changing a nonzero gain must reach the live shader');
  await xrSet('Flight weave', '0');
  assert.ok(difference(weave, await frame()) > 1, 'Turning off the weave must change the paused flight');
  await showTab('Stage', 'Sky');
  await xrSet('Sky', 'ember');
  const ember = await frame();
  await xrSet('Sky', 'lagoon');
  assert.ok(difference(ember, await frame()) > 1, 'The sky must visibly change');
  await xrSet('Sky', 'polar');
  await showTab('Scenes', 'Coral Spiral');
  await xrClick('Coral Spiral');
  await checkTransport('mft');
  await xrClick('Prism Bloom');
  await checkTransport('mft');
  const flight = await frame();
  assert.ok(difference(canonical, flight) > 2, 'Prism flight must render a distinct scene');
  const capture = async name => {
    if (!process.env.MFT_CAPTURE_DIR) return;
    await mkdir(process.env.MFT_CAPTURE_DIR, { recursive: true });
    const data = await js(`${canvas}.toDataURL('image/png').split(',')[1]`);
    await writeFile(path.join(process.env.MFT_CAPTURE_DIR, name + '.png'), Buffer.from(data, 'base64'));
  };
  await capture('prism-bloom');
  await xrClick('Electric Tempest');
  assert.ok(difference(flight, await frame()) > 1, 'A second showcase must visibly change the measured flight');
  await capture('electric-tempest');
  for (const [label, expected] of [['Spectral ribbons', 'spectrum'], ['Ornament parade', 'sphere'],
    ['Glass constellations', 'crystal'], ['Sculpture flight', 'mesh'], ['Animated flight', 'glb'], ['Mixed flight', 'mixed']]) {
    await xrClick(label);
    await wait(`${shape}.value === ${JSON.stringify(expected)}`, label);
    if (expected === 'mesh') assert.ok(await js(`${control('Prism sculpture')}.options.length > 1`), 'OBJ library');
    await checkTransport('mft');
  }
  // A stationary camera and a built-in mesh isolate event timing from camera
  // easing and asynchronous OBJ/GLB loading during a showcase transition.
  await xrClick('Spectral ribbons');
  await xrClick('Clear flight FX');
  if (await js(`${control('Camera follow')}.checked`)) await xrClick('Camera follow');
  // Turning follow off glides back to the saved orbit. Wait for that glide
  // to finish before using its framing as the rewind reference.
  const settledFrame = async () => {
    let previous = await frame();
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const current = await frame();
      if (difference(previous, current) < 0.12) return current;
      previous = current;
    }
    throw Error('The paused manual flight camera did not settle');
  };
  const timedFlight = await settledFrame();
  await seek(when * 0.6);
  const earlier = await frame();
  await seek(when);
  const seekDelta = difference(timedFlight, earlier);
  const revisitDelta = difference(timedFlight, await settledFrame());
  assert.ok(seekDelta > 0.05, 'Prism flight must respond to the recording’s playhead');
  assert.ok(revisitDelta < 1, `Returning to the same instant must reconstruct the flight (seek ${seekDelta.toFixed(2)}, revisit ${revisitDelta.toFixed(2)})`);
  await xrClick('Mixed flight');
  const channel = await js(`document.querySelector('[aria-label^="Flight channel "][aria-label$=" source"]')?.ariaLabel`);
  assert.ok(channel, 'Measured voices must populate channel assignments');
  await xrSet(channel, 'obj');
  const model = channel.replace(' source', ' OBJ model');
  await xrSet(model, await js(`${control(model)}.options[1].value`));
  await xrSet('Prism surface', 'glass');
  await xrClick('Prism colour: slice by pitch class');
  await xrSet('Prism slice width', '0.27');
  await xrClick('Prism canvas: one per channel');
  await xrSet('Prism flight divergence', '1.6');
  await xrSet('Prism trail memory', '25');
  await xrSet('Flight petals', '1.25');
  const follow = control('Camera follow');
  if (!(await js(`${follow}.checked`))) await xrClick('Camera follow');
  await xrSet('Camera follow style', measuredStudio.cameras.find(style => style !== 'balanced'));
  await xrSet('Camera musical energy', '1.5');
  const director = control('Flight auto director');
  if (!(await js(`${director}.checked`))) await xrClick('Flight auto director');
  if (!(await js(`${control('Flight auto cast')}.checked`))) await xrClick('Flight auto cast');
  const status = element('[data-spatial-section="Auto director"] [role="status"]');
  await wait(`/Phrase [0-9]+/.test(${status}?.textContent) && !!document.querySelector('[data-spatial-section="Auto director"] [data-spatial-status]')`, 'measured director and cast');
  const duration = await js(`${audio}.duration`);
  if (duration > 40) {
    const initialPhrase = await js(`${status}.textContent.match(/Phrase [0-9]+/)[0]`);
    await seek(duration - 1);
    await wait(`!${status}.textContent.startsWith(${JSON.stringify(initialPhrase + ' ·')})`, 'director advancing with the recording');
  }
  await xrSet('Flight petals', '0.65');
  await wait(`!${director}.checked`, 'manual effects take over the director');
  await seek(when);
  if (score) {
    await change(companion, score);
    await wait(`!${driver}.querySelector('[value="both"]').disabled`, 'companion score ready');
    await change(driver, 'both');
    await checkTransport('both');
    assert.ok(Math.abs(await js(`${audio}.currentTime`) - when) < 0.1, 'Driver selection must preserve position');
    const combined = await frame();
    await change(driver, 'midi');
    await checkTransport('midi');
    await wait(`!!${shape}`, 'score studio using folder audio');
    assert.deepEqual(JSON.parse(await studioOptions()), measuredStudio);
    assert.equal(await js(`${control('Prism trail memory')}.value`), '25');
    assert.ok(difference(combined, await frame()) > 0.05, 'Combined and MIDI events must produce different geometry');
    await js(`${audio}.play()`);
    await wait(`${audio}.currentTime > ${when} + .3`, 'playing companion MIDI against folder audio');
    const beforeSwitch = await js(`${audio}.currentTime`);
    await change(driver, 'both');
    await change(driver, 'mft');
    await wait(`!${audio}.paused && ${audio}.currentTime > ${beforeSwitch}`, 'uninterrupted driver switching');
    await checkTransport('mft');
    await js(`${audio}.pause()`);
  }
  const libraryURL = new URL(url);
  libraryURL.hash = 'asrc=midi&nsc=prism&nm=1';
  await send('Page.navigate', { url: 'about:blank' });
  await send('Page.navigate', { url: libraryURL.href });
  await wait(`${control('Audio source')}?.value === 'midi' && !!${shape}`, 'standalone MIDI Prism studio');
  assert.deepEqual(JSON.parse(await studioOptions()), measuredStudio, 'MFT and standalone MIDI must expose identical studio choices and ranges');
  assert.deepEqual(errors, []);
  console.log(`PASS ${await js('document.title')} · ${track} · folder chooser, landscape, fan, shared flight, 18 showcases, six looks, channel cast, FX, XR controls, director${score ? ', MIDI and Both' : ''}`);
  // Test the actual file picker on both production entry points. A dynamic
  // import of the studio entry here would mount it over the dancing cats.
  const picker = control('Open audio and analyze with MFT');
  const chooseAudio = async filename => {
    await wait(`!!${picker}`, 'direct audio picker');
    await js(`${picker}.scrollIntoView({block:'center',behavior:'instant'})`);
    await sleep(250);
    const {x,y} = await position(picker);
    assert.ok(await js(`document.elementFromPoint(${x},${y})===${picker}`));
    await send('Page.setInterceptFileChooserDialog', { enabled:true });
    const opened = once(debug.events, 'Page.fileChooserOpened', {signal:AbortSignal.timeout(10000)});
    await mouse('mousePressed',x,y,1);
    await mouse('mouseReleased',x,y,0);
    const [{backendNodeId}] = await opened;
    await send('DOM.setFileInputFiles', {backendNodeId, files:[filename]});
    await send('Page.setInterceptFileChooserDialog', {enabled:false});
  };
  const feature = control('MFT feature');
  const alignment = control('Timeline alignment');
  const fixture = path.resolve('vendor/MFT-Kit/demo/Three bands.wav');
  await send('Page.navigate', {url: 'about:blank'});
  await send('Page.navigate', {url: url.href});
  await wait(`${audio}?.duration === 32`, 'bundled timeline');
  await chooseAudio(fixture);
  await wait(`${audio}.duration===8 && ${feature}?.options.length===65`, '64-track analysis', 90000);
  await seek(7.1);
  await change(view, 'fan');
  await change(control('Music response'), 'spectrum');
  const plain = await frame();
  await change(feature, 'pulse_bpm');
  await change(control('Modulation target'), 'twist');
  assert.ok(difference(plain,await frame())>.1, 'Modulating twist must change visible geometry');
  await wait(`document.body.innerText.includes("120 BPM")`, 'measured pulse');
  assert.ok(Math.abs(await js(`${audio}.currentTime`) - 7.1) < .02);
  await debug.send('Browser.setDownloadBehavior', {behavior:'allow',downloadPath:scratch,eventsEnabled:true});
  const finished = new Promise(resolve => {
    debug.events.on('Browser.downloadProgress', data => { if (data.state === 'completed') resolve(); });
  });
  await js(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Download .mft')).click()`);
  await finished;
  const archive = path.join(scratch, 'Three bands.mft.zip');
  const contents = unzipSync(await readFile(archive));
  assert.ok(Buffer.from(contents['Three bands.wav']).equals(await readFile(fixture)), 'ZIP must include the exact WAV');
  assert.equal(JSON.parse(Buffer.from(contents['Three bands.mft/manifest.json'])).schema_version,'0.7.0');
  await send('Page.navigate', {url: new URL('dance.html',url).href});
  await wait('!!document.querySelector(".performer")', 'Cat Jam demo');
  await chooseAudio(archive);
  await wait(`document.querySelector('video')?.duration===8 && ${feature}?.options.length===65`, 'Cat Jam archive replay');
  await change(feature,'pitch_span');
  await change(alignment,'causal');
  await change(control('Pepper audio response'),'9');
  assert.ok(await js('document.querySelector(".mft-mix").textContent.includes("64 tracks")'));
  assert.deepEqual(errors, []);
  console.log('PASS MFT Kit 1.5 direct audio import, feature modulation, verified download and Cat Jam replay.');
}

const scratch = await mkdtemp(path.join(tmpdir(), 'mft-browser-'));
let browser;
try {
  const folder = await musicFolder(scratch);
  browser = spawn(await chromiumPath(), ['--headless=new', '--remote-debugging-pipe', '--allow-insecure-localhost', '--mute-audio',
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
