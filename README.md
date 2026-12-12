# Harmonic.OS — Math Harmonics Visualizer

An interactive mathematical visualizer for desktop, **Apple Vision Pro**, and **Meta Quest** (WebXR). 272 formulas — parametric curves, true (p,q) surfaces (Klein bottle, supershapes, seashells), attractor-inspired families — rendered through 380+ GLSL shaders, 23 physical material profiles, and 10 light rigs, with audio-reactive visuals driven by live microphone analysis.

**Live:** https://d-10-g.github.io/math-harmonics/

## v2.30.0 — Play a recording with MFT Kit 1.5.0

[Open the recording studio](https://d-10-g.github.io/math-harmonics/?mode=audio#asrc=mft&mftv=flight) or [watch Cat Jam dance to *The Rite of Spring*](https://d-10-g.github.io/math-harmonics/dance.html?song=mft). Both demos use the same 32 seconds of audio and 623 estimated notes. Press **Play** in the studio or **Unmute** in Cat Jam.

1. Choose **Music → Open audio · Analyze with MFT** in the studio or **Open audio** in Cat Jam. Select one recording. On GitHub Pages the browser runs the supplied kit on your device. Your audio stays there. The first analysis loads the extractor, and a full song can take several minutes. Progress follows each analysis pass. **Cancel** stops the worker.
2. In the studio, choose **Prism flight**, **Chroma fan** or **Pitch landscape**. **Performance** follows estimated pitches, note lengths, velocity and harmony. **Rhythm** emphasizes attacks and pulse. **Spectrum** follows pitch classes and frequency bands. Watch the scrolling note display and try **Extra modulation → Pitch span** with **Drive → Twist and drift**, or send attack strength to the highlights. Changing the mix keeps the same playhead.
3. In Cat Jam, Pepper follows bass notes, Sunny follows upper notes and Luna follows attacks when present. Use any dancer’s selector to reassign a part, including low, mid and high energy bands. **Energy & light** picks an extra measurement for the trio. These parts are estimates from mixed audio. Use a MIDI score when you want specific instrument channels.
4. **Download .mft.zip** after single-file analysis saves both the measurements and playback WAV. Use **Open audio** on either page to reopen that ZIP without repeating the analysis. Treat it as a copy of the recording. The studio also supports the existing music folder workflow, earlier packages and companion MIDI with **Both**.
5. Select local files in the browser before entering VR. The spatial menus share the response, feature, timing and dancer controls. **Perceptual center** follows estimated sound times. **Strict causal** waits for the evidence to be available.

The kit’s performance profile (schema 0.7.0) has **64 regular tracks for stereo and 63 for mono**, plus six maps including timed notes. Short recordings may lack enough evidence for longer windows. The kit selects this profile through 60 minutes and the combined profile through two hours, subject to file and memory limits. Each menu reads the actual manifest.

The static site accepts supported mono/stereo WAVs directly. Other formats such as MP3 and M4A depend on browser decoding and use a 24 kHz PCM16 WAV for analysis and playback. The browser limits each input and analysis WAV to 256 MiB and saved ZIP imports to 384 MiB. Devices can run out of memory sooner. The local Vite server can use native Python on loopback. For large recordings [download MFT Kit 1.5.0](https://d-10-g.github.io/math-harmonics/MFT-Kit.zip), follow the [offline guide](vendor/MFT-Kit/README.md) and open the resulting music folder in the studio.

The supplied archive had SHA-256 `da96f27a1b9da9a165323422f825a6af0773f7081368ff090834bb4d8f911c0b`. The browser worker uses the kit’s Python sources with [Pyodide 0.28.3](https://github.com/pyodide/pyodide/tree/0.28.3) (MPL-2.0). Run `npm run validate:mft` for timing, feature mapping, note routing, package checks and compatibility. With a production preview running, `npm run validate:mft-browser -- https://localhost:4199` checks the picker, visual modulation, download and replay in Chrome. Use your preview URL.

## v2.29.0 — Cat Jam

[Open Cat Jam](https://d-10-g.github.io/math-harmonics/dance.html) or choose **Cats** in the main header. Press **Unmute** to hear *Pocket Groove*, an original 16-bar loop. Watch Pepper kick to the bass, Sunny lift both paws on a piano chord and Luna jump on the snare. The 612 notes that make the music also drive the dancers.

- **Play a cat.** Tap a dancer, click a name or play **A**, **S** and **D**. **Pads only** pauses the backing track and clears its poses so you can see individual hits. Press **Play** to bring the band back. **Connect** enables optional Web MIDI input. Low notes play Pepper, middle notes play Sunny, and high notes or channel 10 play Luna.
- **Direct the trio.** Spotlight one dancer, assign a particular MIDI channel, try Step, Disco or Jump, and change energy or playback speed. Freestyle mixes steps, reaches, jumps and spins. Each cat has a bending spine, flexible limbs, planted feet and a tail that follows the action. Pitch, velocity, duration, pedal holds and instrument family shape the motion. Pausing or seeking samples the pose at the playhead. The original Ernie and Kira flight models remain available in the main studio.
- **Choose music.** Pick one of the 17 bundled performances, or use **Open MIDI** to select a local score and optionally its matching recording together. Files stay in the browser. MIDI alone uses a simple synthesizer. Pair a recording with long or dense scores or to hear the original instruments. Both files start at zero. The score supplies the notes and the first program on each channel identifies its instrument. Auto assigns whole channels for ensembles, keeps the two parts of a duet separate, and shares solo parts by register or alternating hits.
- **VR.** Open a local file or connect a keyboard in the browser before entering VR. The spatial console shares the song, instrument, spotlight, playback and choreography controls. **Swap** switches sides. **Fold** or the right controller’s **B** button keeps the three pads and play/pause in reach.

`npm run validate:dance` checks note routing across the library, chords, dynamics, sustain, motion continuity, contact with the floor, repeatable seeks, mesh deformation, synthesized audio and simulated live MIDI. The desktop spatial preview is available with `dance.html?hudpreview`. Physical headset and MIDI hardware testing remains open.

## v2.28.0 — Lumen Tide and Coral Spiral

[Fly through Holst’s *Mars* in Lumen Tide](https://d-10-g.github.io/math-harmonics/?mode=audio#asrc=midi&scene=lumen-tide&sky=polar&env=1&sf=1) or [try Coral Spiral under an ember sky](https://d-10-g.github.io/math-harmonics/?mode=audio#asrc=midi&scene=coral-spiral&sky=ember&env=1&sf=1). A first visit opens Lumen Tide. The ordinary home link honors saved settings. If the browser starts a muted preview, press **Unmute**.

- **Scenes** has 18 illustrated choices. Use the arrows over the stage, the left and right keys, or **Shuffle** to explore them while the piece plays. **Auto director** changes the show with the music. **H** toggles the studio, **F** switches full screen, and **Space** plays or pauses.
- **Motion** adds Rolling tide and Rose orbit. Turn **Harmonic weave** from zero to 200% to surround the notes with pleated light. The ribbon follows the playhead, including pauses and backward seeks. In MIDI mode twelve regions of the ribbon respond to the pitch classes, registers and attacks of the score.
- **Music** opens the library and music folder timeline. In **Prism flight**, MFT and Both sample the recording at the selected alignment. The weave follows twelve chroma strengths, low/mid/high energy and attacks. When available, stereo balance shifts the ribbon, width opens it, harmonic motion changes its depth, and spectral brightness, flatness and acoustic events change the highlights. Both keeps the companion MIDI notes on the same clock. [Download the current MFT Kit](https://d-10-g.github.io/math-harmonics/MFT-Kit.zip) to prepare a recording offline.
- **Cast** adds closed rosette and fluted shell meshes. Spectral highlights track the growing surfaces. Ernie and Kira lead with one ear, turn their heads, flex their hind legs and settle their tails over the existing animation clips.
- In WebGL, **Stage** offers Polar night, Ember horizon, Moonlit lagoon and the studio dome, with a separate starfield switch. **Silent** opens an editable formula studio. Try [Tidal Lotus in Tidal Nacre](https://d-10-g.github.io/math-harmonics/?mode=silent#f=surf-lotus&s=tidal-nacre&mat=auto&d3=1&r=webgl) and the copper-green **Verdigris** shader.
- **VR** shares the studio controls and ranges. Search across menus and choices, jump straight to scene and effect controls, resize or swap the console, and choose **Fold** or press the right controller’s **B** button for a compact transport. New headset sessions default to a steady view with manual rotation. The sky stays still in VR and clears for passthrough. Desktop console previews and browser checks cover the shared controls. Comfort and performance on physical headsets still need testing.

## v2.27.0 — One Prism flight studio for MIDI and recordings

To build a recording’s `.mft` package locally, download the offline extractor, calibrations, readers and standalone player. [Download the current MFT Kit](https://d-10-g.github.io/math-harmonics/MFT-Kit.zip)

Open **Music folder timeline → MFT view → Prism flight**. The same studio that drives MIDI flights now accepts recordings. In **Flight FX laboratory**, choose **Prism Bloom** or any of the sixteen showcases, change the shape or material of an individual channel, mix the effects, or let the **Auto director** and **Auto cast** follow the piece. Camera, trail, cast and effect edits carry across visual driver changes. The studio controls are also available in the VR menu.

**MFT** draws its events from measured pitch-class accents and activity in the low, mid and high bands. The channel names identify those measurements. When the package includes stereo measurements, width opens or tightens the formation and balance places accents to the left or right. **MIDI** uses the companion score’s notes and controllers. **Both** brings the two event streams into one flight on the recording’s playhead. Chroma fan and Pitch landscape remain available for inspecting the underlying measurements. Existing MFT preset links open their look in the shared studio.

## v2.26.0 — Prism flights for recordings and a visible opening landscape

In **Audio Sync → Music folder timeline**, choose a recording and select **Prism flight** under **MFT view**. Its **Flight scene** selector offers the sixteen looks from the MIDI studio, including Prism Bloom, Solar Forge and Electric Tempest. Measured pitch strength and attacks drive the original flight effects and animated cast. Recordings without a companion MIDI can use every look. **Both** adds the companion score on the same clock. New visitors start in Prism Bloom. Existing view preferences carry over.

At 0:00, **Pitch landscape** previews the recording’s first eight seconds, shortened for shorter recordings. Press Play to follow measured history from the start. The camera opens above the terrain after switching from another view, and desktop orbit keeps the relief in sight. **Prism flight** also labels its opening preview and offers **Play from start**. The MFT views load with the application so an open tab can switch views without fetching a new scene module.

With a local production preview running, `npm run validate:mft-browser` checks actual folder selection, camera and playback behavior in Chromium. To use an existing recording, supply the local preview URL, music folder and audio filename after `--`.

## v2.25.0 — MFT acoustic scenes

Open **Audio Sync → Music folder timeline** to see a verified 32-second excerpt of the bundled *Rite of Spring* recording. It opens paused at 0:12. Press **Play**, scrub the transport, or choose a music folder to use your own track and package.

- **Chroma fan** gives each of the twelve measured pitch classes a curved blade. Four seconds of pitch history run along the blades. Three ribbons carry bass, midrange and treble energy, transient measurements mark attacks, and stereo measurements shape the ensemble in depth. Enriched packages also contribute spectral shape, harmonic motion and acoustic events.
- **Pitch landscape** plots recent pitch-class energy as terrain. Choose the view under **MFT view** on desktop or in the VR menu. The view choice survives reloads and Copy Link. Both scenes use the recording’s playhead and selected analysis alignment.
- **Both** adds a scrolling MIDI score in the foreground. Note height follows pitch, length follows duration including sustain, and color identifies channels. Sounding notes brighten at the playhead. **MIDI** returns to the existing score-driven stage.
- The example uses the first 32 seconds of the project’s existing `public/demo/library/rite-of-spring.m4a` and its companion MIDI. The analysis source is a 24 kHz stereo PCM16 rendering with a 125 ms fade at the cut. The bundled ZIP contains that WAV and its MFT Kit 1.4.0 enriched package. The ordinary folder flow still verifies or builds your selected recording.

## v2.24.1 — Browser-owned music folder selection

**Audio Sync → Music folder timeline → Choose music folder…** opens the browser’s directory picker. Select the folder containing the recordings, then choose an audio file. Existing packages are verified before playback. On localhost, the portable extractor can build a missing package from the selected audio and the browser can save it beside the recording when write access is granted. The status identifies whether the package was reused, saved, or built for this session.

**Browse with file chooser** uses a standard directory input when the preferred picker is unavailable or blocked. Read-only selection supports local extraction and playback for the session. **Download .mft package** saves a ZIP you can extract beside the original for reuse. The local builder accepts the HTTP/2 requests sent by browsers on HTTPS. MIDI, MFT and Both continue to share one playhead. The original direct link with `?mode=audio&asrc=mft` now opens the folder source on a fresh visit.

## v2.24.0 — Folder-first audio and visual drivers

In **Audio Sync**, select **MIDI timeline** or **Music folder timeline**, then **Choose music folder…**. Pick the folder containing your music and choose an audio file from the list. The local preview opens a native folder picker and runs the bundled kit on your computer. It verifies the sibling package or builds it beside the selected file. WAV uses `Song.mft`; imported formats use names such as `Song.m4a.mft`. A failed verification is reported so the existing package can be inspected.

Once the package is ready, choose **MFT** for measured audio bands, **MIDI** for notes and beats, or **Both** for measured bands plus score-driven notes and beats on one playhead. A same-stem MIDI is selected automatically. Use **Companion MIDI** to pair a differently named score in the same folder. Driver changes preserve the play position.

Run `npm run build` and `npm run preview` on localhost for on-demand extraction (Python 3.12+, macOS native picker or Linux with Zenity; compressed formats require macOS). Static hosting reads existing packages from a selected music folder. The shared desktop and VR menus expose the same file and driver choices.

## v2.23.0 — MFT audio timelines

Choose **Audio Sync → MFT timeline**, select a local `.mft` directory, then press Play. For a WAV timeline, also select the original WAV. Timelines imported from MP3, M4A or AIFF carry the decoded playback WAV. The reader verifies the recording before enabling playback. **Strict causal** presents each measurement when its analysis window completes. **Perceptual center** aligns it to the sound that produced it. Seeking resamples the low, mid and high bands at the playhead. Enriched timelines can also show spectral centroid, low-band stereo width, harmonic shifts and acoustic events. The shared VR controls use the browser picker for local files.

To build a timeline locally, enter `vendor/MFT-Kit` and run `python3 -B -m mftkit build "/path/to/song.wav" "/path/to/song.mft"` with Python 3.12+ on macOS or Linux. MP3, M4A and AIFF import requires macOS. The browser loads the reader on demand. The extractor and calibrations are self-contained in [the upstream kit](vendor/MFT-Kit/README.md). That release used MFL’s tagged MFT Kit 1.4.0 runtime archive (SHA-256 `5ad45c97a7113ef47bd58ea4f42a30c5a05a81d178a0b8d1cc6d5874e5865f05`). Harmonic.OS playback and visualization glue lives in `src/mft/`.

## v2.22.0 — Auto cast and equal-size metamorphoses

- **Auto director → Auto cast · meshes + materials** lets every sounding MIDI channel change its visual character with each musical phrase. Pitch, articulation, dynamics, and instrument guide a curated mix of animated Ernie/Kira rigs, OBJ sculptures, built-in shapes, and all 23 physical materials; occasional voices carry the original spectrum shader. Every channel changes source and surface, with distinct surfaces across channels. Auto cast is optional and leaves your saved manual choices available when switched off.
- Two six-second transitions: **Ensemble dissolve** changes the whole cast together; **Channel ripple** staggers the transformation across instruments. Complementary screen-door crossfades work across rigged models, static geometry, glass, metal, authored surfaces, and spectrum shaders. Both sides use the same note positions and note selection. Music pause freezes the dissolve, and cached seeks recover the same casts and transition progress.
- **Matched visual size** fits each source into a centered sphere using its actual vertices, including the cats' curled-tail pose. Automatic casts preserve proportions on short and held notes, with matching note-attack accents. Musical motion and morphs operate around this common footprint, so long notes and differently scaled source files cannot suddenly produce huge replacement objects.
- Upcoming mesh sources preload before their phrase. Late loads keep the outgoing cast visible and start a full dissolve once ready. Both layers share the ordinary desktop/XR object and vertex budgets, allowing up to 24 desktop or 12 headset note pairs. Dense headset scores rotate channel priority by phrase so the smaller pool explores every voice. Your backdrop, stars, score, and trail layout remain independent. Manual channel, shape, or surface edits take over casting while automatic camera/FX direction can continue.
- Auto cast and transition style survive reloads and Copy Link and appear in the same desktop/VR controls. New validation covers all sixteen MIDI channels, real catalog assets and rigs, actual vertex/skin sizing, matched-note budgets, complementary fade masks, pause/seek behavior, and private resource ownership. Headset performance still needs hardware testing.

## v2.21.0 — Automatic performances, expressive cats, and molten optics

- **Flight studio → Auto director** stages a repeatable performance from the MIDI score. Musical density, velocity, chords, and quiet beat positions guide roughly half-minute phrases; effects dissolve over six seconds while Chase, Orbit, Cinematic, and Balanced shots ease between views. Motion fields slow to rest before changing direction. Pause freezes the performance and seeking restores its exact musical phrase. Your channel meshes, materials, trail layout, and independent backdrop/starfield preferences stay yours. Manual camera/FX edits or choosing a showcase take over. Auto direction is optional, saved in links, and uses the same toggle in VR; tracked headset cameras remain untouched.
- **Ernie and Kira have natural resting poses** with raised, curved question-mark tails, softer asymmetric legs, listening head tilts, and occasional slow blinks. All 64 authored clips receive bounded, stronger expression with coordinated head, ears, paws, and tail gestures. Both model stages and GLB flight trails use the shared pose layer; flight history freezes at note release, cached models stay unchanged, and the model-stage Gesture strength dial still controls expression. Standalone cats have less rubbery torso stretching.
- Three new physical surfaces: **Oil-slick Metal** reflects through a broad iridescent oxide film; **Opalescent Glass** combines tinted transmission, dispersion, a soft body, and crisp lacquer reflections; **Hammered Solar Gold** breaks up reflections with a deterministic tiled micro-dent normal map. All 23 profiles work with shared desktop/VR controls, per-channel flight materials, OBJ sculptures, and animated GLBs; both renderers share their physical optics.
- Try **Petrol Nebula**, **Mermaid Lagoon**, and **Solar Forge** for three new complete mixed-mesh scenes, bringing the showcase library to sixteen. Auto direction also draws on their effects without replacing your chosen cast.
- Added music-plan timing/seek/transition checks, real-rig skin and tail deformation tests for both cats, material texture ownership checks, and director share-state/VR menu regressions to the Pages workflow. Headset behavior still requires hardware testing.

## v2.20.0 — Camera choreography, Möbius worlds, and a Mars landing

- Fresh audio visits now open with **Holst — Mars, the Bringer of War**, **Cosmic Jelly**, and **Camera follow On**. Mars is the full 6:26.82 movement, using the owner's existing matched MIDI/audio pair; it is also the first pre-installed score. Saved visual preferences and shared links retain priority over the landing defaults. The explicit Sonata Demo remains available. See the [Mars asset provenance](public/demo/library/credits-mars.md).
- **Follow style** offers **Balanced framing**, **Chase flight**, **Orbital camera**, and **Cinematic sweep**. Chase follows the travel heading; Orbit slowly circles the ensemble; Cinematic combines sweeping arcs and gentle dollies. **Musical camera energy** (0–200%) responds to channel-balanced score dynamics with repeatable attack/release envelopes. Smooth angle and speed limits prevent sudden cuts, and manual orbit/zoom still takes over temporarily. Paused style changes and seeks can finish their reframing before settling.
- **Starfield** is a separate saved toggle, **Off by default**, independent of the Cosmos backdrop. Flight looks, showcases, material changes, and lighting changes never toggle it. Both stars and the backdrop have matching controls in VR; passthrough hides virtual surroundings. Existing links that only specify the old backdrop setting do not enable stars.
- Three new complete showcase scenes: **Möbius Dream** mixes half-twisted spectral metal ribbons with liquid chrome and colored glass; **Crystal Galaxy** grows faceted branching geodes around icy sculptures; **Event Horizon** forms miniature accretion disks with dark cores and spiraling luminous filaments. Each combines animated GLBs, OBJ sculptures, and built-in shapes. All thirteen scenes remain editable.
- Mix **Möbius silk**, **Holographic geodes**, and **Accretion vortices** through independent 0–200% dials. These real 3D surfaces have custom spectral/interference, facet, and vortex shaders; the dark centers are artistic geometry and shading rather than a physical lensing simulation. New layers use at most three additional draw batches, bounded note pools, and smaller XR budgets; disabled layers allocate no GPU buffers.
- Camera styles, musical response, stars, presets, and dials all use shared desktop/VR controls and survive reloads and **Copy Link**. In XR, camera styles rotate and frame the virtual sculpture while leaving tracked headset cameras untouched. Added checks cover style trajectories, heading, score energy, slow transitions, landing/share precedence, independent background controls, dense-score limits, topology, and resource cleanup. Headset hardware still needs testing.

Try **Möbius Dream → Orbital camera**, or **Event Horizon → Chase flight**. Visual presets preserve your camera and background preferences; Clear flight FX also preserves them.

## v2.19.0 — Flight cinema: plasma storms, spectral flowers, and soap films

- **Camera follow** adds an optional camera operator to every prism, OBJ, GLB, or mixed flight. It follows channel-balanced recent action, eases its aim and distance, and adjusts framing for the viewport. Drag or zoom to take over; automatic framing resumes after a short grace period. Turning follow off eases back to your previous view, or retains your active manual framing. The default is Off, preserving the existing camera behavior, and scene presets keep your preference.
- In VR, the same toggle gently centers and fits the virtual flight sculpture while leaving headset tracking in control. No forced head rotation is added. Camera follow has its own shared `pcf` setting and survives reloads and **Copy Link** independently of FX; **Clear flight FX** leaves it alone.
- Three new complete scenes under **Prism → Flight FX laboratory**: **Electric Tempest** sends branching plasma between chrome and neon sculptures; **Prism Bloom** unfurls folded spectral flowers around ruby crystals and gold Kira; **Bubble Ballet** floats iridescent soap films among glass, pearls, and icy rings. All ten scenes remain editable and combine animated GLBs, OBJ sculptures, and built-in shapes.
- Independent **Plasma lightning**, **Prismatic flowers**, and **Thin-film bubbles** dials (0–200%) mix with every earlier effect. Lightning branches follow the score, prismatic petals fold in three dimensions, and translucent spherical shells use view-dependent interference colors. New effects use bounded recent pools, smaller XR budgets, and at most three additional draw batches; disabled layers allocate no GPU buffers.
- New controls share the exact desktop/VR state and ranges. Score-time effects remain repeatable on pause/seek, and older links leave the new layers disabled. Added regressions cover camera framing and interaction, dense-score bounds, deterministic topology, resource cleanup, scene assets, and menu/share-state parity. Headset hardware still needs testing.

Try **Bubble Ballet** with **Camera follow** switched on, or combine **Electric Tempest** with **Prismatic flowers** for an electric garden.

## v2.18.0 — Light sculptures: aurora silk, constellations, and clockwork

- Three new complete scenes in **Prism → Flight FX laboratory**: **Aurora Dream** drapes rippling silk light over holographic knots and icy drops; **Quantum Garden** weaves nearby notes into constellations around holographic atoms and jade crystals; **Clockwork Nebula** surrounds copper gears, golden rings, and animated Kira with nested orbital gyroscopes. Each mixes GLB, OBJ, and built-in forms with its own materials and light rig. The previous four scenes remain available.
- Three independent 0–200% dials add **Aurora silk**, **Chord constellations**, and **Orbital gyroscopes** to any flight. Curtains ripple in real depth; constellation threads connect nearby notes across channels; gyroscopic hoops bank around recent note positions. These layers combine with all existing sparks, lasers, tracers, shockwaves, and morphs.
- Two new motion fields: **Corkscrew flight** rolls the forms through a depth spiral; **Butterfly figure eight** banks them through a crossing, winglike path. Both work on static meshes and animated rigs. Their shader and CPU transforms agree, with corrected surface normals on deformed physical materials.
- New layers use bounded recent pools, lower headset density, and at most three additional GPU batches. Disabled layers allocate no GPU buffers; score time controls every ripple and rotation, so pause and backward seeking remain deterministic. Old links retain their previous appearance with the new layers off.
- All seven scenes, every dial, and all seven motion choices appear in the shared desktop/VR menus and persist through reloads and **Copy Link**. **Clear flight FX** removes the extras while preserving models, materials, and lighting. Regression checks cover dense-score bounds, constellation identity, seeking, normals, resource cleanup, real catalog references, and menu/state parity. Headset hardware still needs testing.

Try **Aurora Dream**, then turn up **Orbital gyroscopes** for a silk-and-clockwork remix. Choosing a showcase replaces the visual scene while preserving the loaded score; the individual dials preserve your channel assignments.

## v2.17.0 — Flight FX laboratory: supernovas, lasers, and liquid worlds

- Four complete surprise scenes under **Prism → Flight FX laboratory**: **Supernova** (starbursts and expanding halos), **Neon Highway** (laser filaments and comet ribbons), **Cosmic Jelly** (breathing glass, liquid shapes, and rigged models), and **Stargate** (swirling torus gates and shockwaves). Each scene curates the channel visuals, materials, light rig, bloom, paths, and effect mix together. Existing six flight looks remain available.
- Mix the effects yourself: **Starbursts**, **Shockwave rings**, **Laser filaments**, **Ribbon tracers**, and **Liquid morph** each have an independent dial. Lasers and tracers connect consecutive notes only within the same MIDI channel and break across rests. Sparks scatter from note attacks; halos expand in each channel plane. View-facing ribbons remain visible when orbiting and in stereo.
- **Motion field** adds satellite orbits, vortex spin, sine-wave surfing, or breathing pulses. Static shapes and app-material OBJ meshes deform with corrected surface normals; original OBJ materials retain their authored look while the model moves, breathes, and stretches. GLB bodies gain kinetic squash and motion while their skeletal gestures remain intact.
- All animation follows absolute score time: pause freezes the effects, and seeking recreates the same seeded sparks, waves, motion, and morphs. Effects are optional; old links default to zero extra FX. **Clear flight FX** restores the base motion and removes the extras while retaining the channel choices and lighting. The dials can combine FX with any existing flight look.
- Effects use at most four additional draw batches with bounded recent note/link pools and lower headset particle/history budgets. Disabled effects allocate no GPU buffers. No camera shake is added. Scene switches and shader changes release their owned buffers/materials while preserving cached model resources.
- Every new preset, dial, motion choice, and disabled state has matching desktop/VR controls under **Controls · Flight FX**. FX settings persist in reloads and Copy Link. Added regressions cover 20,000-note effect pools, channel-link identity, exact seeking, analytic normal correction, rig isolation, shared controls, and real catalog references in all four scenes.

Choose **Audio → MIDI File → Note Visuals → Prism**, open **Flight FX laboratory**, and try **Supernova** or **Neon Highway**. A showcase preserves your current score; with no score loaded it stages Mercury. Clear removes only FX, while choosing a showcase replaces the visual scene. Headset hardware still needs testing; desktop production shaders and deployment assets are verified separately.

## v2.16.0 — Mixed flights, one source and material per channel

- **Flight studio → Mixed flight** combines animated GLBs, OBJ sculptures, and built-in shapes in the same moving score. Each active MIDI channel has its own **Source**, model or shape, and **Material** controls. Unassigned channels alternate GLB, OBJ, and built-in defaults; existing GLB assignments carry over.
- GLB channels retain Ernie/Kira and their rig-specific movements. OBJ channels can choose any of the 132 library sculptures. Built-in channels offer prism fans, spheres, crystals, tori, and knots. All channel choices are independent and survive reloads and **Copy Link**.
- Materials include the 20 physical profiles, luminous Spectrum for static shapes/OBJ geometry, and Original authored materials for imported models. Explicit channel materials override the global Output material; Auto follows the finish family. On GLB rigs, spectral finishes use physical materials that preserve skin animation. Global Prism Colour/Slice Width affect static trails using app materials; Original retains authored colors.
- Mixed flights share the same deterministic channel paths, sustain timing, trail memory, and backward seeking as the existing modes. A bounded pool and geometry budget keep mixed history manageable, with a smaller pool in XR. Loading or failure of an individual asset leaves markers on that channel while the others continue.
- The same source, model/shape, movement, and material controls appear in **VR → All 2D Menus → Controls · Flight channels**. New mixed/static regressions cover material isolation, resource ownership, three-source selection, and exact seeking alongside the existing GLB, menu, layout, and share-link checks.

Choose **Audio → MIDI File → Note Visuals → Prism → Mixed flight**, then edit **Flight channels**. Use a multi-channel score such as Firebird or Jupiter to see several assignments together. The original single-source looks remain available.

## v2.15.0 — Animated GLB flight trails and channel materials

- **Flight studio → Animated flight** paints animated GLB models along the same independent channel paths as the prism. Notes drive their embedded gestures while held, including sustain; released models keep their sampled pose as the flight moves on. Models keep their proportions instead of stretching into extrusions.
- **Animated channel models** gives every active MIDI channel its own GLB model, movement, and material. Choose Ernie or Kira, any of that rig’s 32 gestures, the original authored GLB materials, or any of the 20 physical profiles. Auto alternates rigs and finishes by channel; explicit channel choices override the global Output material.
- Channel mappings persist locally and in **Copy Link** along with all flight settings. Switching the model resets incompatible movement choices; malformed settings are validated against the bundled model and material catalogs. Existing prism and OBJ looks remain available.
- Animated history uses a bounded pool of recent models, with channel-fair selection: at most 48 on desktop and 24 in XR, further limited by geometry cost. This also applies when Trail memory is zero. Loading failures and history limits appear in Flight status. Cached geometry/textures are shared while cloned skeletons, materials, and animation mixers have separate ownership.
- All model, movement, and material controls appear in **VR → All 2D Menus → Controls · GLB flight channels**, with the same options and behavior. Desktop browser and rig/seek regressions validate the implementation; headset hardware still needs testing.

Choose **Audio → MIDI File → Note Visuals → Prism → Animated flight**, then select the rig, material, and gesture under each channel. Spectral materials are luminous physical finishes on the GLB rigs; the original prism shader remains available on the other trail shapes.

## v2.14.0 — Flight studio: spectra, ornaments, and colored glass

- **Prism → Flight studio** adds four one-click looks: Spectral ribbons, Ornament parade, Glass constellations, and Sculpture flight. Mix six trail shapes (prism fan, sphere, crystal, torus, knot, any of the **132 OBJ sculptures**) with luminous-spectrum, polished-metal, or colored-glass surfaces. Existing classic prism settings remain compatible.
- **One plane per MIDI channel**, up to all 16 channels, now integrates its own steering path and heading. Flight divergence (0–2×) controls the weave; seeking restores the exact same geometry. Shared-plane mode remains available. Trail memory runs from 5–120 seconds or zero for the whole score; older strokes fade out. Detailed meshes keep the most recent notes within a geometry-dependent GPU budget.
- Four new global physical profiles: **Ornament Enamel, Champagne Gold, Stained Glass, Dichroic Crystal**. Metals get clearcoat highlights; glass gets transmission, dispersion, and volume absorption. Both renderers use the same physical optical settings. WebGPU now has the baked rig-reflection environment it previously lacked, with colored pin-light details across all ten rigs. Explicit Output materials apply to the flight shapes too.
- The spectrum shader now works on all trail shapes, with correct color-space output and defined smoothstep edges. Physical trail normals follow the growing strokes; future notes never draw, history uploads are bounded, and expired notes leave the draw window.
- All flight settings and presets appear in **VR → All 2D Menus → Controls · Prism canvas**, with the exact desktop ranges; all settings survive reloads and Copy Link. Flight/model/letter stages identify their WebGL renderer correctly. Browser snapshots work for these stages even with a stored WebGPU preference; Photo mode is limited to the formulas it actually renders.
- MIDI now preserves long final notes, trailing rests, and the initial tempo, validates malformed track boundaries, and searches tempo maps efficiently. OBJ/GLB gestures now honor pedal-extended note lengths. Audio-file replacements release their blob URLs; reflection render targets and pending thumbnail work release their resources.
- Keyboard shortcuts preserve native button/select behavior; search has a clear action and accessible name; focus outlines and a wrapping header improve keyboard and small-screen use. Invalid saved materials, mesh names, and numeric values are sanitized before rendering.
- Added MIDI, path/seek/window, physical-material/environment, and share-state/VR-control regressions to the Pages workflow. Run `npm run validate:midi`, `validate:prism`, `validate:materials`, and `validate:state` locally.

Choose **Audio → MIDI File → Note Visuals → Prism**, then try **Ornament parade**. Refraction is real-time screen-space transmission, so overlapping glass does not reproduce multi-bounce path tracing. Animated GLB rigs remain on the model stage; sculpture trails use the OBJ library. Desktop browser validation covers the rendered shaders; headset behavior still requires hardware testing.

## v2.13.0 — Letters: the Alphabet Sphere

- A third page beside Audio and Silent: **Letters** (the new header pill, or `?mode=letters`). 70,000 points fill a sphere; 26 viewing axes are spread over it on a Fibonacci spiral, and along each axis the points are arranged so that one capital letter snaps into focus only when you look straight down that axis. From anywhere else they are just the cloud. The perspective pre-compensation is computed in the vertex shader from the live viewing distance, so the letters stay crisp at the desktop orbit distance and as you walk up to the sphere in a headset.
- **Auto-Tour A → Z** flies from letter to letter and dwells on each; drag to orbit by hand (the tour steps aside), click a letter in the bar under the stage, or step with ← →. The badge names the aligned glyph and its axis angles.
- **Letter Relief**, **Collimation** and **Point Size** match the standalone page: relief pulls the aligned points forward into a sculpted bas-relief, which is what gives the letters real depth in stereo; collimation sets the contrast between letter and cloud; depth rings frame the sphere.
- Flat-screen stereo: cross-eye and parallel side-by-side views with fusion guides, red–cyan anaglyph, and a glasses-free wiggle view, all rendered through off-axis eye cameras with an adjustable baseline. In a headset the sphere floats in front of you at true scale, the tour turns the sphere to aim each letter at your head instead of moving you, and the usual grab, scale and turn gestures apply.
- The music keeps playing: the page lands with the session live like the audio page, the aligned letter pulses gently with the notes, and a score picker sits with the sphere's controls. Every setting is a share-link and VR-menu option.

## v2.12.1 — The audio page starts itself

- Landing on the audio page now behaves as if the AUDIO pill and the transport's play button had both been pressed: audio sync on, MIDI source, the default piece staged and playing. Reloads no longer drop back to the silent phase transport.
- Browsers refuse sound before a gesture unless the site has earned it (Chrome's media-engagement score does that for a regular visitor). When playback is refused the piece starts muted so the scene runs from the first frame, a small chip says so, and the first tap or key anywhere unmutes it.

## v2.12.0 — Prism colour slices and per-channel canvases

- **Prism Colour**: every note can carry the whole spectrum (as before) or a slice of it chosen by note value: pitch across the piece's range, pitch class (C is always the same colour in every octave), or note length. **Slice Width** sets how much of the spectrum each note shows, 5% to 50%.
- **Canvas**: one shared plane with an instrument row per channel, or one plane per channel. Per-channel planes sit on a ring around the line of travel and each drifts and wobbles on its own, so the trails weave as separate ribbons. Up to eight channels.
- Both are share-link and VR-menu options, and rebuild the score instantly.

## v2.11.0 — Prism canvas

- New note visual, **Prism** (Audio Sync → MIDI File → Note Visuals), separate from formulas and models. An invisible rectangular canvas rides a slow, curving path through space; every note is painted on it the instant it sounds as a dispersed prism spectrum (a white beam entering, a rainbow fanning out), sized by velocity, placed by pitch across and instrument row up, then stays exactly where it was painted while the canvas moves on.
- Held notes keep drawing, so they stretch into streaks that reach from their birth point to the canvas; the sustain pedal extends them. New notes flare white-hot and pop, sounding notes glow at full colour, and the trail settles into a receding tunnel of spectra that dims with age but never disappears.
- You ride the canvas: on the desktop orbit around it to look down the tunnel, in a headset it recedes in front of you. Note FX scales the flares and pops, Note Spread the canvas width, and the mirror dome and cosmos backdrop apply.
- The whole score is precomputed into one instanced draw, so twenty-thousand-note pieces run at full frame rate.

## v2.10.0 — Expressive MIDI: controllers, gesture strength, harder pops

- The MIDI parser now reads pitch bend, mod wheel, volume, expression, sustain and soft pedals, pan and aftertouch, per channel. Both stages act on them: pitch bend leans and slides a channel's objects, the mod wheel wobbles them, expression × volume sets their size and glow, aftertouch presses them larger, the sustain pedal lifts them while it is down and lets released notes ring on until it lifts, pan nudges them sideways. Note FX scales all of it and switches it off with the rest.
- Velocity hits harder: an attack pop that overshoots and settles within ~130 ms on the formula stage, and a squash-and-stretch hop on OBJ and GLB models.
- **Gesture strength** (GLB models, default 2×) pushes every rigged gesture past its keyframes by extrapolating from the rest pose, so the cats move visibly with each note.
- The model stage now defaults to the Slate background.
- Local HDR/EXR panoramas live in `hdr_exr/` at the repo root (ignored by git) instead of `public/`, so they no longer ride along into builds.

## v2.9.0 — Mirror dome and honest OBJ finishes

- **Mirror Dome** replaces the old reflector panels, which never showed a usable reflection (and could not under WebXR). The dome is an inverted sphere reflecting a live cube-camera capture of the scene, so every note object, the starfield and, in a headset, your own controllers appear mirrored around you. The capture point sits behind the visual relative to the viewer, so the wall you face carries a true mirror image; one cube face is captured per frame to keep the cost flat, and the dome hides in passthrough.
- Formula stage: **Output → Mirror Dome** (same `mr` share key). Model stage: **3D Background → Mirror dome (live reflections)**. Both reach VR through the shared menus.
- **OBJ finish** (Models and channel mappings): stand-in MTLs — the Blender debug green and default gray most library files carry, or files with no MTL — are now dressed in the app's physical material profiles instead of made-up palette hues. *Auto* keeps authored MTL colors and dresses only stand-ins; *App materials* and *MTL colors* force either. App materials follow the Output material profile, rotate per channel on *auto*, glow with each note, and the OBJ stage gains the rig's reflective environment.
- The WebGPU renderer's mirrors are the same live dome.

## v2.8.0 — Copy Rotation

- Copy Rotation adds a signed -180° to 180° yaw increment per duplicate, alongside Copy Offset.
- Available in desktop and VR Object layout controls for formula, OBJ, and GLB copies.
- Originals keep their orientation; old saved layouts default to 0°. Rotation is saved locally and in shared links.

## v2.7.0 — Shared VR menus and object layouts

- Shared desktop/VR menus with search, editors, model settings, and full control values.
- Linear, Circle, Spiral, Wave, and Helix note layouts with working Note Spread.
- 1–8 copies per note and adjustable vertical copy offset; audio plays once.
- OBJ/GLB model selection preserves the XR canvas; layouts are saved in shared links.
- The app header and browser tab display the release version. `version.json` identifies the deployed build.

Find the layout controls under **Audio Sync → MIDI File**, below **Note Spread**.
In VR, open **All 2D Menus → Object layout**. Browser-only operations leave immersive mode.
See [VR menus](docs/vr-menu-parity.md) and [object layouts](docs/note-layouts.md).

## v2.6.0 — MIDI model stage

- Rigged Ernie and Kira GLB cats, each with 32 MIDI-driven gestures.
- GLB / Formulas / OBJ note visuals, compact centered channel rows, optional note labels, and sounding-only or all-notes display.
- Random or explicit channel models and movements, saved as named JSON mappings.
- Light/dark backgrounds and local HDR/EXR panorama lighting for the desktop model stage.
- Corrected short-note animation timing and library-audio loading.

Choose **Audio Sync → MIDI File → Note Visuals → 3D GLB**. Blender masters and movement catalogs are in `public/demo/meshes`, with `Ernie_` and `Kira_` prefixes. See [Ernie usage](public/demo/meshes/Ernie_README.md) and [Kira usage](public/demo/meshes/Kira_README.md).

## Highlights

- **Two renderer paths**: WebGL (three.js + react-three-fiber — the path headsets use) and WebGPU (three/webgpu + TSL node materials)
- **WebXR**: immersive VR + passthrough AR via `@react-three/xr`. Gaze-and-pinch native on Vision Pro (one pinch drags the visual, two-hand pinch scales/turns); controllers + thumbstick locomotion + beat haptics on Quest
- **Spatial console**: in-headset control panel built on `@react-three/uikit` (tabs for playback, view, auto-pilot, and preset browsing)
- **Audio Beat Sync**: microphone FFT → beat-quantized preset cycling, plus smoothed bass/mid/treble energies that pulse lights, materials, and any shader declaring `uBass`/`uMid`/`uTreble`
- **Live editing**: mathjs formula editor (variables `p`, `q`, `t`, `s`) and raw GLSL editor, both with inline validation
- **Shareable state**: the URL hash captures formula/shader/material/lighting/settings; Copy Link reproduces your exact view

## Keyboard (desktop)

`Space` play/pause · `←→` formula · `↑↓` shader · `F` fullscreen · `?` help overlay · double-click resets the camera

## Development

```bash
npm install
npm run dev        # https://localhost:3000 (HTTPS if ./.cert exists, else HTTP)
npm run lint       # typecheck
npm run validate   # assert all formulas compile + evaluate finite over (p,q,t)
npm run validate:models # rig, MIDI, layout, and mapping regressions
npm run build      # production build to dist/
```

Headset testing on your LAN: `npm run dev` binds 0.0.0.0 — open `https://<your-ip>:3000` in the headset browser, or just use the deployed URL. Pushes to `main` auto-deploy to GitHub Pages via Actions.

Dev aids: `?hudpreview` renders the XR console in the desktop scene.

## Layout

```
src/
  App.tsx                  state container, audio analysis, keyboard, share links
  components/
    GraphView.tsx          WebGL + XR scene: geometry builders, gestures, environment
    SpatialConsole.tsx     in-XR control panel (uikit)
    WebGPUView.tsx         WebGPU + TSL path
    Sidebar.tsx            preset library (search, categories, favorites, thumbnails)
    Controls.tsx           editors + output configuration
  lib/
    clock.ts               rAF clock + audio bands outside React
    parametricSurface.ts   (p,q) surface mesh builder
    materials.ts           MeshPhysicalMaterial profiles
    lighting.ts            light-rig table (shared by both renderers)
    thumbnails.ts          canvas/WebGL preset thumbnails
    urlState.ts            hash/localStorage share state
  constants.ts             formula library
  shaders.ts               shader library
scripts/
  validate-formulas.ts     npm run validate
docs/IMPROVEMENT_PLAN.md   roadmap and status
```

## Electron (optional)

`npm run electron:start` runs the desktop wrapper; `npm run electron:build` packages a macOS app.
