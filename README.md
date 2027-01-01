<p align="center"><a href="https://kinesis-anatomy-lab.vercel.app"><img src="readme/hero.webp" width="100%" alt="Kinesis Anatomy Lab: a body lying across the page and slowly turning, muscle at the head end, vessels and nerves in the middle, bone at the feet"></a></p>

<h2 align="center">A human body you can take apart in your browser</h2>

<p align="center">Click a part to look closer, cut it open, or bend its joint and see how hard the muscles work to hold it.</p>

<h3 align="center"><a href="https://kinesis-anatomy-lab.vercel.app">Open the lab →</a></h3>

<p align="center"><a href="https://kinesis-anatomy-lab.vercel.app"><img src="readme/look.webp" width="33.3%" alt="LOOK: from the whole body to the right arm, to the biceps, to a cut through it"></a><a href="https://kinesis-anatomy-lab.vercel.app"><img src="readme/move.webp" width="33.3%" alt="MOVE: the knee bends and the pull of its muscles changes with it"></a><a href="https://kinesis-anatomy-lab.vercel.app"><img src="readme/learn.webp" width="33.3%" alt="LEARN: a lesson on how the elbow lifts a weight"></a></p>

| Look | Move | Learn |
| --- | --- | --- |
| Go from the body to a region to a single part, by a click or by name. **See inside** cuts it open: muscle bundles, compact bone, marrow and fat. Layers show or hide skin, skeleton, muscles, nerves, arteries and veins. | Sliders bend any joint and tell how hard its muscles pull. **Show the numbers** adds the lever class, the moment arms and the torque balance τ = r·F·sin θ, worked out live from the muscle paths. | Ten lessons with one Next button: levers, tiptoe, text neck, lifting, single-leg stance, the brachial plexus, the thigh in cross-section, the sarcomere. |

**Real anatomy.** The bones, skin, muscles, vessels, heart and brain are scanned, and fitted to one moving skeleton. The nerves are drawn by hand from textbook courses. It is a teaching model, not a tool for clinical decisions.

**Keyboard.** Tab to the model, arrow keys turn it, + and − zoom, Esc goes back, / searches.

## Build

```sh
node build.mjs
```

This writes `kinesis-anatomy-lab.html` (one file that opens from disk) and `dist/` (for the web, with a loading bar). Both load Three.js, GSAP and the fonts from public CDNs.

| File | Holds |
| --- | --- |
| `00-*.js` | The scanned shapes, written by `tools/bones/` in Blender, and the lab round the body (`tools/lab.py`, then `tools/lab_pack.py`) |
| `01-kb.js` | Anatomy facts, muscle paths, joints, lessons |
| `02-engine.js` | Renderer, tissue shader, rig, soft tissue, skin |
| `03-app.js` | Poses, mechanics, navigation, interface |
| `shell.html` | Markup and styles |
| `doors/` | The three pictures on the start screen, rendered from the model |
| `readme/` | The moving pictures on this page, recorded from the app |

`node test.mjs [WIDTHxHEIGHT]` drives the built page in headless Chrome; `node tools/stretch.mjs` checks how far the tissue stretches when joints move.

## Credits

BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International. The shapes were fitted to this model, simplified, mirrored and smoothed.
