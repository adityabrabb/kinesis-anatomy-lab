# Kinesis Anatomy Lab

Interactive 3D anatomy and biomechanics lab in Three.js. It runs as one HTML file with no external models; all the geometry is generated in code.

- Layers you can toggle: skin, skeleton, muscles, nerves and vessels
- Three drill-down levels: body → region → structure → cross-section (a clipping plane)
- Joint lab: range of motion by anatomical plane, lever class, effort/load/fulcrum vectors, and τ = r·F·sin θ from live joint-angle sliders
- Guided lessons covering levers, single-leg stance, lifting, the brachial plexus and thigh cross-sections

## Build

```sh
node build.mjs   # writes kinesis-anatomy-lab.html and dist/index.html
```

Sources: `01-kb.js` (knowledge base, lessons), `02-engine.js` (renderer, geometry, rig), `03-app.js` (pose, mechanics, UI), `shell.html` (markup and styles).

`test.mjs` drives the built page in headless Chrome. It depends on a local CDP helper, so it only runs on the author's machine.
