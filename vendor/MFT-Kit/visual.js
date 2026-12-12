"use strict";
const find = selector => document.querySelector(selector);
const canvas = find("canvas"), ctx = canvas.getContext("2d");
const audio = find("audio"), statusLine = find("#status"), frameOut = find("#frame");
const timing = find("#alignment");
const signals = find("#acoustic-signals"), signalValues = Array.from(signals.querySelectorAll("dd"));
const transitionPanel = find("#transitions");
const pitchChange = find("#pitch-change"), alignedChange = find("#aligned-change"), pitchShift = find("#pitch-shift");
const latestEvent = find("#latest-event");
const colors = ["#74edcd", "#ffbb73", "#adadff"];
const frequency = new Intl.NumberFormat("en-US", {maximumFractionDigits: 0});
const fraction = new Intl.NumberFormat("en-US", {minimumFractionDigits: 2, maximumFractionDigits: 2});
const decibels = new Intl.NumberFormat("en-US", {minimumFractionDigits: 1, maximumFractionDigits: 1});
const signalFormats = [[frequency, " Hz"], [frequency, " Hz"], [frequency, " Hz"], [fraction, ""],
                       [decibels, " dB"], [fraction, ""], [fraction, ""],
                       [fraction, ""], [fraction, ""], [fraction, ""]];
const eventLabels = {
  attack_flux: "Spectral attack", attack_rise: "Level attack", harmonic_shift: "Harmonic shift",
  quiet_enter: "Quiet begins", quiet_exit: "Quiet ends"
};
let acoustics, drawnRow, transitions, drawnMotion, drawnEvent;
let recording, bands = [], url, selection = 0, request = 0;

const roll = find("#roll"), piano = roll.getContext("2d"), performancePanel = find("#performance");
const readouts = Array.from(performancePanel.querySelectorAll("dd"));
const classNames = ["C","C♯","D","E♭","E","F","F♯","G","A♭","A","B♭","B"];
const noteName = key => classNames[key % 12] + (Math.floor(key / 12) - 1);
const trackPicker = find("#track"), trackSample = find("#sample");
const liveFields = ["bass_midi","lead_midi","lead_cents","lead_velocity","pulse_bpm","pulse_strength",
                    "chord_root","chord_quality","chord_fit"];
let notes, metrics, inspected, changed = 0;
async function loadMetrics(r) {
  const items = await Promise.all(liveFields.map(async k =>
    [k, await r.loadTrack(r.manifest.features.find(t => t.kind === k).id)]));
  return Object.fromEntries(items);
}

async function inspectTrack() {
  const r = recording, generation = ++changed;
  inspected = undefined;
  trackSample.value = "…";
  try {
    const t = await r.loadTrack(trackPicker.value);
    if (r === recording && generation === changed) {
      inspected = t;
      redraw();
    }
  } catch (e) {
    if (r === recording && generation === changed) {
      trackSample.value = "—";
      status(e.message, true);
    }
  }
}
trackPicker.addEventListener("change", inspectTrack);

function drawPerformance(frame, ratio) {
  const clock = timing.value;
  if (inspected) {
    const row = inspected.atFrame(frame, clock);
    trackSample.value = row ? row.map(n => Number(n.toPrecision(5))).join(" / ") + " " +
      inspected.desc.unit.replaceAll("_", " ") : "—";
  }
  if (!notes) return;
  const value = k => metrics[k].atFrame(frame, clock)?.[0];
  const bass = value("bass_midi"), lead = value("lead_midi"), cents = Math.round(value("lead_cents"));
  const root = value("chord_root"), quality = value("chord_quality"), bpm = value("pulse_bpm");
  const fields = [bass ? noteName(bass) : "—", lead ? noteName(lead) : "—",
    lead ? (cents > 0 ? "+" : "") + cents + " ¢" : "—", lead ? value("lead_velocity") : "—",
    quality ? classNames[root] + " " + notes.chordLabels[quality-1] : "—",
    quality ? fraction.format(value("chord_fit")) : "—", bpm ? bpm.toFixed(1) : "—",
    bpm ? fraction.format(value("pulse_strength")) : "—"];
  fields.forEach((v, i) => {
    if (readouts[i].textContent !== String(v)) readouts[i].textContent = v;
  });
  const w = roll.clientWidth, h = roll.clientHeight, left = 35, right = w - 10;
  if (roll.width !== Math.round(w * ratio) || roll.height !== Math.round(h * ratio)) {
    roll.width = Math.round(w * ratio);
    roll.height = Math.round(h * ratio);
  }
  piano.setTransform(ratio, 0, 0, ratio, 0, 0);
  piano.clearRect(0, 0, w, h);
  piano.font = "11px ui-monospace,monospace";
  const rate = recording.manifest.source.sample_rate_hz, span = 5 * rate;
  const x = f => right - (frame - f) * (right - left) / span;
  const step = (h - 24) / 80, y = k => 12 + (103 - k) * step;
  for (let key = 24; key <= 103; key += 12) {
    piano.fillStyle = "#90a6b7"; piano.fillText(noteName(key), 9, y(key) + 4);
    piano.fillStyle = "#263641"; piano.fillRect(left, y(key), right-left, 1);
  }
  for (let i = 0; i <= 5; i++) {
    piano.fillStyle = i ? "#1b2c38" : "#b7cedd";
    piano.fillRect(x(frame-i*rate), 0, 1, h);
  }
  const held = [];
  notes.between(Math.max(0,frame-span), frame, clock, (key,velocity,start,end,active) => {
    piano.fillStyle = key < 48 ? colors[0] : key < 72 ? colors[1] : colors[2];
    piano.globalAlpha = active ? 1 : .14 + .8 * velocity / 127;
    piano.fillRect(x(start), y(key) - step*.46, Math.max(1,x(end)-x(start)), Math.max(2,step*.92));
    if (active) held.push(key);
  });
  piano.globalAlpha = 1;
  find("#held").value = held.sort((a,b) => a-b).map(noteName).join("  ") || "—";
}

function drawAcoustics(frame) {
  if (!acoustics) return;
  const row = acoustics.atFrame(frame, timing.value);
  if (row === drawnRow) return;
  drawnRow = row;
  signalValues.forEach((field, i) => {
    const value = row?.[i];
    const [format, suffix] = signalFormats[i];
    field.textContent = value == null ? "—" : format.format(value) + suffix;
  });
}

function drawTransitions(frame) {
  if (!transitions) return;
  const row = transitions.atFrame(frame, timing.value);
  if (row !== drawnMotion) {
    drawnMotion = row;
    pitchChange.textContent = row?.[0] == null ? "—" : fraction.format(row[0]);
    alignedChange.textContent = row?.[1] == null ? "—" : fraction.format(row[1]);
    const shift = row?.[2];
    pitchShift.textContent = shift == null ? "—" : (shift > 0 ? "+" : "") + shift + " st";
  }
  const event = transitions.latestEvent(frame, timing.value);
  if (event !== drawnEvent) {
    drawnEvent = event;
    latestEvent.textContent = event ? eventLabels[event.type] + " · " +
      fraction.format(event.estimated_frame / recording.manifest.source.sample_rate_hz) + " s" : "—";
  }
}

function draw() {
  request = 0;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = "#091119";
  ctx.fillRect(0, 0, w, h);
  const frame = recording ? recording.frameAt(audio.currentTime) : 0;
  frameOut.value = recording ? "Frame " + frame.toLocaleString("en-US") : "Frame —";
  drawPerformance(frame, ratio);
  drawAcoustics(frame);
  drawTransitions(frame);
  const rate = recording?.manifest.source.sample_rate_hz ?? 1;
  // A two-second trail sampled directly from the source clock makes seeks reproducible.
  for (let band = 0; band < 3; band++) {
    const base = h * (.27 + .23 * band), color = colors[band];
    ctx.strokeStyle = "#293842";
    ctx.beginPath(); ctx.moveTo(0, base); ctx.lineTo(w, base); ctx.stroke();
    if (!recording) continue;
    const upper = [], lower = [];
    for (let i = 0; i <= 220; i++) {
      const f = frame - Math.round((1 - i / 220) * 2 * rate);
      const row = f < 0 ? null : bands[band].atFrame(f, timing.value);
      const energy = row ? Math.sqrt(row.reduce((sum, x) => sum + x*x, 0) / row.length) : 0;
      const amplitude = Math.min(1, Math.sqrt(energy) * 1.8) * h * .16;
      const x = w * i / 220;
      const center = base + amplitude * .45 * Math.sin(f / rate * (7 + band * 4));
      upper.push([x, center - amplitude * .55]); lower.push([x, center + amplitude * .55]);
    }
    ctx.beginPath(); ctx.moveTo(...upper[0]);
    for (const p of upper) ctx.lineTo(...p);
    for (const p of lower.reverse()) ctx.lineTo(...p);
    ctx.closePath(); ctx.fillStyle = color + "44"; ctx.fill(); ctx.strokeStyle = color; ctx.stroke();
  }
  if (recording && !audio.paused && !audio.ended) redraw();
}
function redraw() { if (!request) request = requestAnimationFrame(draw); }
function status(text, error = false) {
  statusLine.setAttribute("role", error ? "alert" : "status");
  statusLine.textContent = text;
}
async function select() {
  const generation = ++selection;
  audio.pause(); audio.removeAttribute("src"); audio.load();
  if (url) URL.revokeObjectURL(url);
  recording = url = acoustics = drawnRow = transitions = drawnMotion = drawnEvent = undefined;
  inspected = notes = metrics = undefined;
  performancePanel.hidden = find("#explore").hidden = true;
  document.body.classList.remove("with-notes");
  trackPicker.replaceChildren();
  bands = []; signals.hidden = transitionPanel.hidden = true; redraw();
  const files = find("#package").files;
  const imported = Array.from(files).some(file => /^[^/]+\/import\.json$/.test(file.webkitRelativePath));
  find("#wav-picker").hidden = imported;
  const wav = imported ? undefined : find("#wav").files[0];
  if (!files.length) { status("Choose the .mft folder to play."); return; }
  if (!imported && !wav) { status("Choose the matching original WAV."); return; }
  status("Verifying audio and reading measurements…");
  try {
    const r = await MFT.Recording.open(files, wav);
    const bandLoads = ["band_low", "band_mid", "band_high"].map(kind => {
      const desc = r.manifest.features.find(t => t.kind === kind);
      if (!desc) throw new Error("Missing display track " + kind);
      return r.loadTrack(desc.id);
    });
    const [selected, selectedAcoustics, selectedTransitions, noteTrack, measures] = await Promise.all([
      Promise.all(bandLoads),
      r.manifest.maps?.acoustics && r.loadAcoustics(),
      r.manifest.maps?.transitions && r.loadTransitions(),
      r.manifest.maps?.performance && r.loadPerformance(),
      r.manifest.maps?.performance && loadMetrics(r)
    ]);
    if (generation !== selection) return;
    acoustics = selectedAcoustics; signals.hidden = !acoustics;
    for (const field of signals.querySelectorAll("[data-width]")) field.hidden = acoustics?.columns.length !== 10;
    transitions = selectedTransitions; transitionPanel.hidden = !transitions;
    recording = r; bands = selected; url = URL.createObjectURL(r.playbackFile); audio.src = url;
    notes = noteTrack;
    metrics = measures;
    performancePanel.hidden = !notes;
    document.body.classList.toggle("with-notes", !!notes);
    for (const t of r.manifest.features) trackPicker.add(new Option(t.id, t.id));
    find("#explore").hidden = false;
    if (notes) trackPicker.value = measures.lead_midi.desc.id;
    inspectTrack();
    const label = imported ? r.importReceipt.original.format.toUpperCase() + " import" : r.playbackFile.name;
    const verified = imported ? "playback verified" : "original verified";
    status(label + " · " + r.manifest.source.sample_rate_hz.toLocaleString("en-US") + " Hz · " + verified +
      " · " + r.manifest.features.length + " tracks" +
      (notes ? " · " + notes.events.length.toLocaleString("en-US") + " estimated notes" : ""));
    redraw();
  } catch (e) { if (generation === selection) status(e.message, true); }
}
timing.addEventListener("change", redraw);
for (const input of document.querySelectorAll("input")) input.addEventListener("change", select);
for (const event of ["play", "playing", "pause", "timeupdate", "seeking", "seeked", "ratechange", "ended", "loadedmetadata"])
  audio.addEventListener(event, redraw);
audio.addEventListener("error", () => {if (audio.hasAttribute("src")) status("This browser could not decode the playback WAV.", true);});
new ResizeObserver(redraw).observe(canvas);
redraw();
