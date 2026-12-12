// Offline browser-reader regression. Run with Node 22+ from the kit folder.
import assert from "node:assert/strict";
import {readFile, readdir} from "node:fs/promises";
import {basename} from "node:path";
import {createHash} from "node:crypto";
import "../mft.js";

const root = "demo/Three bands.mft";
const files = new Map();
for (const folder of ["features", "maps"]) {
  for (const name of await readdir(root + "/" + folder)) {
    const path = folder + "/" + name;
    files.set(path, await readFile(root + "/" + path));
  }
}
const manifest = JSON.parse(await readFile(root + "/manifest.json"));
const audio = new File([await readFile("demo/Three bands.wav")], "Three bands.wav");

function open(m) {
  files.set("manifest.json", JSON.stringify(m));
  const selected = [...files].map(([name,data]) => Object.assign(new File([data],basename(name)),
    {webkitRelativePath: "Three bands.mft/" + name}));
  return MFT.Recording.open(selected,audio);
}

const recording = await open(manifest);
assert.equal(recording.tracks.size,64);
for (const d of manifest.features) {
  const track = await recording.loadTrack(d.id);
  const first = d.grid.first_start_frame + d.required_source_offset_frames;
  if (d.grid.count === 0) {
    assert.equal(track.atFrame(manifest.source.frame_count),null);
    continue;
  }
  assert.equal(track.atFrame(first-1),null);
  assert.equal(track.atFrame(first).length,d.shape[1]);
  if (d.kind === "pulse_bpm") assert.ok(Math.abs(track.atFrame(first)[0]-120)<0.5);
}
const notes = await recording.loadPerformance();
assert.ok(notes.events.length>0);
for (const clock of ["causal","visual"]) {
  for (let frame=0; frame<=manifest.source.frame_count; frame+=211) {
    const expected = notes.events.filter(e => clock==="visual" ?
      e.on_frame<=frame && frame<e.off_frame : e.on_available<=frame && frame<e.off_available);
    assert.deepEqual(notes.activeAt(frame,clock),expected.map(e=>e.key).sort((a,b)=>a-b));
  }
}
const broken=structuredClone(manifest);
broken.features.at(-26).grid.first_start_frame=0;
await assert.rejects(open(broken),/grid|track/);
const data = JSON.parse(files.get("maps/performance.json"));
data.notes[0][2]--;
const altered = Buffer.from(JSON.stringify(data));
files.set("maps/performance.json",altered);
await assert.rejects((await open(manifest)).loadPerformance(),/SHA-256/);
manifest.maps.performance.payload_sha256=createHash("sha256").update(altered).digest("hex");
await assert.rejects((await open(manifest)).loadPerformance(),/availability/);
console.log("Browser reader tests passed");
