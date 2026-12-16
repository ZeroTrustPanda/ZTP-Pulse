# Third-party notices

ZTP Pulse has no runtime package dependencies. The files below ship unmodified in `public/vendor/` so maps work without a CDN.

| Component | Version | License | Files |
|---|---|---|---|
| [Leaflet](https://leafletjs.com) | 1.9.4 | BSD-2-Clause | `leaflet.js`, `leaflet.css`, `images/` |
| [D3](https://d3js.org) | 7.9.2 | ISC | `d3.min.js` |
| [TopoJSON Client](https://github.com/topojson/topojson-client) | 3.1.0 | ISC | `topojson-client.min.js` |
| [US Atlas](https://github.com/topojson/us-atlas) | 3.0.1 | ISC | `states-10m.json` |
| [World Atlas](https://github.com/topojson/world-atlas) | 2.0.2 | ISC | `countries-110m.json` |

Each file keeps its own copyright header where the upstream project provides one. Full license texts are in each project's repository.

The built-in map uses the two outline files above and loads nothing at run time. If a tile provider is chosen in Settings (OpenStreetMap, © OpenStreetMap contributors; CARTO; or a custom URL), its tiles are loaded at run time and are subject to that provider's terms.

The standalone programs are built with [Bun](https://bun.sh) (MIT), whose runtime is embedded in each program.

Zscaler, ZDX, ZPA, ZIA, Zscaler Client Connector, Z-Insights and Risk360 are trademarks of Zscaler, Inc., used here only to describe what this tool connects to.
