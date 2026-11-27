# NoopJS Benchmarks

Reproducible measurements for the numbers in the README. Everything is local:
no network, no third-party framework versions baked into the results.

```bash
npm run bench
```

Outputs a table and writes [`results.json`](results.json).

## What is measured

| Metric | Method |
|---|---|
| Shipped JS | `dist` files from each package, gzipped at level 9 |
| SPA client runtime | esbuild bundle of `@noopjs/client` + signals + security kernel, minified, gzipped |
| SSR throughput | 200 renders of a 100-row page (header, links, descriptions) after warmup |
| Compiler throughput | 200 compiles of a component with a signal, atomic style and handler |
| Per-page payload | `renderToString` + `buildPage` for `client: none`, `resume`, `spa`; page and bootstrap gzipped |
| Security kernel | `runtime/dist/security.js` gzipped |

## Environment

Throughput is hardware-sensitive. An independent Linux/Node 24 review measured
about **1,500 SSR renders/s** and **1,300 compiles/s** on the same harness while
reproducing the payload sizes exactly. Treat the render/compile numbers as
relative; trust the gzip sizes and the payloads.

The checked-in `results.json` was produced on:

- Node.js 22.20.0
- macOS (Apple Silicon)
- 2026-11-25

Your numbers will vary. The point is that the harness is deterministic enough
to track regressions in CI and honest enough to compare releases.

## Baseline (v3.0.0)

| Metric | Result |
|---|---|
| SSR, 100 rows | ~0.32 ms/render · ~3,100 renders/s |
| Compiler | ~0.31 ms/compile · ~3,200 compiles/s |
| Static page | 0 KB JS |
| Resume page | 1,258 B gzip total · 826 B bootstrap |
| SPA page | 1,265 B gzip total · 5,726 B shared runtime |
| Signals | 1,302 B gzip |
| Security kernel | ~5,277 B gzip |
| Client entry | 680 B gzip |

The static page still ships 503 B of *HTML*, not JavaScript. "0 KB" refers to
executable JS.

## Adding a comparison

If you add a comparison (React, Preact, Solid, …), keep it in a separate
`benchmarks/compare-*` file and pin the versions. Do not mix environment
numbers into the headline table without re-running the same machine.
