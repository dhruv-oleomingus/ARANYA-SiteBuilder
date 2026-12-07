```
ARANYA-SiteBuilder/
├── site/                 : the static website
│   ├── index.html
│   ├── assets/site.css    : all styling (adaptive 12-column grid)
│   ├── assets/site.js     : renders every page from the content file
│   ├── content/site.json  : ALL text, images, projects, blocks
│   ├── content/content.js : same data as a script, so the site also opens straight from disk
│   └── media/            : uploaded images / video / audio
├── editor/               : the browser-based site builder
├── server.js             : optional local server (no dependencies)
└── Start Editor.command  : double-click on a Mac to launch the editor
```

Opening the editor

**Option A: local server (works in any browser).**
Double-click **Start Editor.command**, or in Terminal:
```bash
cd ARANYA-SiteBuilder
node server.js          # opens http://localhost:4321/editor/
node server.js --lan    # also lets you preview the site on your phone over Wi-Fi
```
**Option B: connect the folder directly (Chrome, Edge or Arc).**
Open `editor/index.html` in the browser and click **Connect folder…**, then choose the `ARANYA-SiteBuilder` folder.

