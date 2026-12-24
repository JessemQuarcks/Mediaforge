# Mediaforge

A browser-based editor for numbered labels — layers, text, serial numbers, shapes,
images, a brush engine, effects and print runs — with Photoshop-style **pixel
selections, layer masks and AI editing**.

All AI runs on **open-source models on your own machine**. There are no API keys,
accounts, subscriptions or per-use costs.

## Quick start

```bash
npm install
npm run dev               # the editor, http://localhost:5173
```

Optional, for the AI tools (in a second terminal):

```bash
cd ai-server
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt            # the server + classical fallbacks (~100 MB, no GPU needed)
python -m label_ai                         # http://127.0.0.1:8765
```

The editor finds the server by itself (Window ▸ Generative AI shows its status and
lets you change the address). Then open **Edit ▸ AI models…** (or *Set up AI…* in the
Generative AI panel):

* it shows what this computer has (CPU, memory, graphics card) and which models suit it,
  from small CPU-friendly ones (SlimSAM, BiRefNet lite, LCM Dreamshaper at 4 steps) to
  the largest (FLUX.1, Qwen-Image-Edit);
* **Setup** installs the AI packages with one click, using the PyTorch build that fits the
  hardware (the CPU-only build is a few hundred MB instead of several GB);
* each model can be downloaded, switched to, or deleted to free disk space, with progress
  and Cancel; *Download recommended models* fetches the whole recommended set;
* the **profile** (Automatic, Lite, Standard, Quality) picks the default models. Automatic
  chooses, per tool, the best model that runs well on this computer.

(By hand: `pip install -r requirements-models.txt`.) See
[`ai-server/README.md`](ai-server/README.md) for profiles, GPU notes, model licences and
the HTTP API.

## Home screen

The app opens on a Home screen (switch that off in **Home settings**; the house button
and File ▸ Home bring it back):

- **Start a new project** — *New project…* opens a dialog where the size, units,
  orientation, background, border, corner radius and whether to start with a serial
  number are all chosen first. Pick from common label and paper sizes (product, jar,
  bottle, 4 × 6 in shipping, address, Avery L7160 / L7163, square and round stickers,
  business card, A6–A4), your **saved presets**, or a template. *Save as preset…* keeps
  the current settings; saved presets also lead the quick-start tiles on Home. The same
  dialog is File ▸ New project… in the editor.
- **Recent projects** — live previews of your designs with size, layer count and when
  they were last edited. Sort by last edited, name or your own order; drag cards to
  rearrange them, or use each card's ⋯ menu (move, remove from Home, delete).
  The section is never left empty or half drawn:
  - **Starting up** — the page shows its top bar in your theme's colours, and a quiet
    "Starting…" if that takes more than a moment, before the editor's own code has arrived
    (`index.html`).
  - **Reading your projects** — projects come from this browser's own copy, read at once,
    and from the autosave, read a moment later (the only copy of a project too big for the
    first). With projects from the first, they show straight away; with none, placeholder
    cards stand in until the autosave has been read (for at most eight seconds).
  - **No projects yet** — an invitation to start one (or open a file), instead of the
    sample label the editor opens with. That sample only counts as a project once you
    change it; until then *Look around the sample label* opens it.
  - **Everything removed from Home** — says so, with *Show hidden*.
  - **Couldn't be read** — says what went wrong and what to do: the saved copy is
    **damaged** (it is put aside rather than overwritten, the newest autosave is opened in
    its place if there is one, and otherwise you can download the damaged copy, restore an
    autosaved version or open a file), the browser is **blocking storage** (nothing will be
    kept when the tab closes; *Try again* once it is allowed), or the **autosave couldn't
    be read** (*Try again*). With projects to show, the same is said in a line above them.
- **Home settings** — whether Home opens at start-up, how many previews to show (1–60),
  the order (with up/down arrows), and the projects removed from Home, which can be
  shown again. Removing a preview never deletes the project.

Home preferences and saved presets are stored separately from the workspace, so
*Reset workspace* keeps them.

## Number fields

Every number field in the editor — sizes and positions in Properties, the Character and
Paragraph settings, dialog options, a layer's opacity in the Layers panel, an artboard's
copies, a Layer Style amount, the options bars — follows the same rules, so none can be
talked into a bad value:

- **Only what could become a number is taken.** Letters, a second decimal point, an `e`,
  spaces, and a minus where the range doesn't go below zero are ignored as you type: the
  field stays as it was. A whole-number field doesn't take a decimal point at all.
  **Pasting** takes the first number in what is pasted ("Width: 64.5 mm" → 64.5), or
  nothing.
- **Nothing changes while you type.** The value is set when you press **Enter** (the field
  keeps the focus) or leave the field (Tab, a click elsewhere). **Esc** puts back what was
  there — and inside a dialog, Esc with nothing typed closes the dialog as before.
- **What is set is always in range.** Over the maximum or under the minimum, it is set to
  the nearest end; a whole-number field rounds; a size is never zero. While you type an
  out-of-range number the field's border turns amber and it says what Enter will set;
  after Enter it says what it set. A field left empty (or holding just "-") goes back to
  its value.
- **Arrow keys step**: ↑/↓ by the field's step, **Shift** for ten steps, **Alt** for a tenth
  (not in whole-number fields), Page Up/Page Down for ten. A step starts from what is
  typed, stops at the ends of the range, and is set at once (so the label follows as you
  nudge). The mouse wheel doesn't change a field.
- Dragging a field's label sideways still scrubs the value (Shift fine, Alt coarse).

## Opacity from the number keys

With one or more layers selected, the **number keys** set their opacity, as
in Photoshop:

- **One digit is tens of percent:** `5` is 50%, `1` is 10%, and `0` is 100%.
- **Two digits typed quickly are the exact figure:** `4` then `5` is 45%,
  `0` then `7` is 7%, `0` `0` is 0%. "Quickly" is within 0.8 seconds; slower
  than that, they are two separate settings. A third digit starts over.
- The first digit takes effect at once, and a pair is **one undo step**.
- Every selected layer is set, and the number pad works too.
- With the **Brush, Eraser, Clone Stamp or Spot Healing** tool in hand, the
  digits set the brush's opacity instead (1% at the least), not the layer's.

The digits keep their other meanings where they have one: typed in a field or
a text layer they are just digits; with Ctrl/⌘ they are the view shortcuts;
and with **nothing selected, `0` still fits the view on screen** (Ctrl+0
always does). Nothing happens behind an open dialog, during Free Transform or
a crop, or in Motion mode.

The rule is in `src/lib/opacityKeys.ts`; digit pairs are kept together for
undo in `src/lib/gesture.ts`.

## Marquee: live size, square, from the centre

While you drag a **rectangular or elliptical marquee**, its size is shown
beside the pointer: **width and height** in the document's unit (mm or cm), the
same in **pixels** at the document's resolution, and a word on what the keys
are doing (*Square*, *From the centre*, *Adding to the selection*…).

- The size is of **what will be selected**. A selection ends at the label's
  edge, so a marquee dragged past it reads only the part on the label. The
  Info panel shows the same numbers.
- **Shift** keeps it **square** (a circle, for the elliptical marquee) and
  **Alt** draws it **outward from where you pressed**. Hold them before you
  press or press them part-way through: the marquee follows the keys the
  moment they change, without waiting for the pointer to move.
- **With a selection already there**, Shift and Alt held *as you press* keep
  their usual meaning: Shift adds to it, Alt subtracts, both intersect. To
  shape that marquee as well, press the key once the drag has begun, or let
  go of it and press it again, as in Photoshop.

The readout stays inside the canvas area (it moves to the pointer's other
side near an edge) and is the same size at any zoom.

The key rule is in `src/lib/selection/marqueeKeys.ts`; the readout is
`src/components/MarqueeSize.tsx`.

## Nudging with the arrow keys

With one or more layers selected, the **arrow keys** move them **one pixel**
a press, and **ten pixels with Shift** held.

- **Real pixels, at any zoom.** A pixel is one of the document's own pixels,
  at the resolution set in Image ▸ Image Size (300 per inch unless you change
  it, so one press is about 0.085 mm). The distance on the label is the same
  however far the view is zoomed; zoomed in, it just looks bigger. Layers
  move by exactly that much from wherever they are, and nudging there and
  back lands exactly where it started.
- **One undo step for a run.** Tap the arrows as often as you like, in any
  direction, with or without Shift, pausing as long as you like: it is one
  step in the history, and one Undo takes all of it back. The run ends when
  you do anything else (click, press another key, undo), and the next nudge
  starts a new step.
- **Not while the arrows are busy.** Nothing is nudged while you type in a
  field or edit a text layer, while a menu or dialog is open, or while a
  slider, list or number field has focus and is using the arrows itself.
  After clicking a tool, a tab, a switch or a layer in the Layers panel the
  arrows still nudge, so you don't have to click the canvas first.
- During **Free Transform** the arrows move the transform's frame by the
  same steps.

Path anchors (0.1 mm, Shift 1 mm) and slices (0.5 mm) keep their own nudge
steps. The rules live in `src/lib/nudge.ts`; runs of arrow presses are kept
together for undo in `src/lib/gesture.ts`.

## Hold Space to pan

Hold **Space** with any tool to borrow the Hand: drag to move around the
canvas, and let go to be straight back where you were — same tool, same
zoom, same view. The pointer turns into a hand while Space is down, and a
closed hand while you drag.

- **From wherever focus is.** It works after clicking a tool, a switch, a
  layer row or anything else in the panels, and Space doesn't press that
  control too. It stays out of the way where Space means something else:
  typing in a text field or on the canvas, an open dialog or menu, and
  controls reached with Tab, where Space still presses the button for
  keyboard users.
- **Nothing in progress is lost.** The tool doesn't actually change, so a pen
  path half drawn, a polygonal lasso, a selection, a crop or a running Free
  Transform are all still there when you let go, ready to carry on.
- **A press anywhere pans.** While Space is held, pressing on a layer, a
  transform or crop handle, or a guide pans instead of moving it. Brushes
  don't paint.
- Let go of Space mid-drag and the pan finishes, then the tool comes back.
  If the window loses focus while Space is held, the tool comes back too.

The rule for when Space is the hand's is in `src/lib/spaceHand.ts`.

## Colour fields: typing and pasting a colour

The text box beside every colour swatch takes a colour however it's written,
and never sets a half-typed or garbage one.

- **Hex**, 3 or 6 digits, with or without the `#`, in any case, with stray
  spaces anywhere: `#1D4ED8`, `1d4ed8`, `#fff`, ` FFF `, `# 1d 4e d8`. Also
  `0xFF0000`, and 8-digit hex when it's fully opaque (`#1d4ed8ff`).
- **RGB**: `rgb(29, 78, 216)`, `rgb(29 78 216)`, percentages, `rgba(…, 1)`,
  or just the three numbers (`29, 78, 216` or `29 78 216`). Digits with a `#`
  are hex: `#12 34 56` is `#123456`, while `12 34 56` is RGB.
- Quotes and a trailing `;` from code are ignored: `"#FF0000";` works.

**What you type sets nothing until you press Enter or leave the field.**
While you type, the swatch and the contrast readout preview the colour as soon
as the text makes one, and the tooltip says what Enter will set. A whole
colour pasted in is set at once. Esc puts the text back, and inside a dialog
it undoes the typing before it closes anything.

Anything else is turned away, with the reason, and the colour stays as it
was: not a colour (`#ff00`, `red`, `hsl(…)`), numbers out of range
(`rgb(300, 0, 0)`), or a partly see-through colour (`rgba(0, 0, 0, 0.5)`,
`#00000080`). A colour field holds a solid colour, and dropping the
transparency would set a different colour from the one pasted. After Enter
the text stays, outlined in red, for you to fix; after leaving the field it
goes back to the colour. Every colour is stored as plain lowercase `#rrggbb`.
Find & Replace's new-colour box reads colours the same way.

The reading is `src/lib/color/colorText.ts`; the field's behaviour is
`src/components/useColorEntry.ts`.

## Colour fields: contrast for text

Under every colour field is a quick readout of how usable the colour is for text: its
WCAG 2 contrast ratio as text **on white** and **on black**, each with a small "Aa" sample
and a **Pass** or **Fail** badge for normal-size text (AA: at least 4.5:1). Ratios are shown
to two decimals, rounded down, so a colour just short of the mark reads as short of it
(`#777777` on white is 4.47:1, Fail; `#767676` is 4.54:1, Pass) — the number and the badge
never disagree. It follows the field as you type or pick, takes any colour the field
does (`gold`, `#f80`, `rgb(…)`), and shows nothing while what is typed isn't a colour yet.
It ignores transparency, and measures against pure white and black rather than the
label's own background.

## Help: the tour, tooltips and the help index

Help stays out of the way of anyone who already knows the editor. What you get depends on
who you are:

| | New user (first run) | Learning aids on | Everyone else |
|---|---|---|---|
| Tour | offered **once**, by a small card in the corner | from the Help menu | from the Help menu |
| Tooltips | name, keys **and what it does** | name, keys and what it does | name and keys |

A *new user* is a browser with nothing of the editor's in it. Anyone who used the editor
before this version is treated as knowing it, and is never offered the tour. **Help ▸
Explain controls in tooltips** turns the longer tooltips on or off for anyone.

- **Help ▸ Take the tour** lights up the main areas one at a time: the tool strip, the
  tool options bar, the canvas, the Layers panel, the Print run panel and the Help menu.
  *Next*/*Back* (or → / ←) step through it, and *Skip tour* (or Esc) leaves it. A step for
  an area that is hidden (the tool strip switched off, say) is left out. A closed panel is
  opened to point at it and closed again afterwards, so the tour never changes your layout.
- **Help ▸ Help index…** (F1) searches the help topics, every tool, every menu command
  (with its menu path) and every key, including the fixed keys and mouse gestures. Type
  words or a key ("ctrl+shift+e"). Enter does what the result says: runs the command,
  picks the tool, or for a topic about an area, lights that area up.
- **Tooltips** show a tool's or button's key as you have it set. Change a key in Help ▸
  Keyboard shortcuts and every tooltip, menu, tour step and help-index entry shows the
  new one.

For developers: give a control `data-help="tool:<id>"`, `"action:<shortcut id>"` or
`"control:<id>"` (see `src/lib/help/tips.ts`) instead of a `title`, and its tooltip gets
the name, description and keys from the tool list and the shortcut registry. Don't write
a key into a label ("Undo (Ctrl+Z)"): it goes stale as soon as someone changes it.

## Print runs & labels from a CSV

The **Print run** panel prints a numbered run: *Start at*, *How many* and the gap
between labels. Every serial-number layer counts up by one per label. A barcode tied to
a serial-number layer (or to the serial number itself) is remade for each label too — see
Barcodes & QR codes.

**Labels from CSV…** (in the same panel, or File ▸ Labels from CSV…) prints one label
per row of a spreadsheet instead:

- Drop a CSV file on the dialog or choose one. Comma, semicolon, tab and pipe separators
  are detected, quoted cells may hold separators and line breaks, and files saved by
  Excel in a Windows code page read correctly. Workbooks (`.xlsx`, `.ods`, `.numbers`)
  have to be saved as CSV first. Up to 5,000 rows, 5 MB.
- Point columns at layers: each text layer (and each serial-number layer) has a list of
  the file's columns. Columns named like a layer are matched for you; a layer left on
  *Keep the layer's own text* prints as designed. A serial number with no column keeps
  counting from *Start at*; with a column it shows the cell as written.
- **Layers that follow the data** binds more than text. *Bind a layer to the data* lists
  every layer with what of it a record can decide:
  - **visibility** (any layer) — an "Organic" badge only on the organic rows;
  - **colour** (text, serial numbers, shapes, solid-colour fill layers);
  - **picture** (image layers) — add the pictures to choose between with *Add pictures…*;
    a cell names one by its file name, with or without the extension or a folder
    (`lemon`, `Lemon.JPG`, `photos/lemon.jpg`), or holds a web address.

  Each binding can be *read straight from* a column (empty, `no`, `false` or `0` hides,
  anything else shows; a colour name or hex such as `#2e7d32`; a picture's name), or
  decided by **rules**: *When* [column] [is yes / is no / is / is not / contains / is more
  than / is at least / is less than / is at most / is empty / is not empty] [value] *Then*
  [show or hide / a colour / a picture]. The first rule that holds wins, so
  "Price is more than 100 → red" goes above "Price is more than 10 → orange". Comparisons
  are of numbers however the sheet writes them (`4,50`, `€ 19,90`, `$1,299.00`, `15 %`).
  When no rule holds the column's own value is used, then *Otherwise* (for visibility),
  else the layer prints as designed — as does a record asking for a colour that is not
  one or a picture that was never added, which the binding counts for you.
- The right-hand side is the **filled sheet**: the labels as they lay out on A4 or US
  Letter with the print margin and gap, a sheet at a time (*Previous* / *Next*). Only the
  sheet on show is drawn, so a long file previews as fast as a short one.
- Under it is **the record on show** — ringed on the sheet; click any label to pick it, or
  step with ‹ ›, which turns the sheet when it runs off the end. It lists the record's
  cells and, for every filled or bound layer, a control to **override this record alone**:
  retype its text, show or hide a layer, give it a colour of its own or another of the
  pictures. Each control says what the data would do (*Follow the data (hidden)*). The
  rules and the data are untouched, so every other record goes on following them; an
  overridden label carries a dot, the count is shown under the sheet, and *Follow the
  data again* puts the record back.
- Choosing another file keeps the bindings and rules, finding their columns again by
  name (a rule whose column is gone is dropped); overrides belong to the old file's
  records and are cleared.
- Nothing changes until **Use these rows**. After that the panel shows the file and row
  count, *Print* prints one label per row, *Change…* reopens the dialog and *Remove data*
  goes back to plain sequential numbering. The design itself is never edited — the
  canvas keeps showing the layers' own text.

The rows are saved with the workspace (only the columns in use), with the bindings,
their pictures and the overrides, and belong to the design they were loaded for; other
designs keep printing the numbered run. Print, the export of the run and the barcode
check all draw each record the same way (a barcode a record hides is not checked).

## Saving projects, autosave & recovery

**File ▸ Save project…** (Ctrl/⌘ + S) writes everything open — every design with its
layers, pictures, fonts, smart objects, guides and paths, the print run with its
spreadsheet rows, which design is showing, and each design's pixel selection — to one
`.labelproj` file. **File ▸ Open project…** opens one in place of what is open (after
asking; what was open is kept as an autosave version, and Undo brings its designs back).
*Import…* also takes a project file and adds its designs to the ones open.

The file is JSON in an envelope: `format`, `formatVersion`, `savedAt`, `revision`, `name`,
`checksum`, `body`. The checksum covers the body, so a file cut short by a crash or a full
disk is refused rather than half-opened, and a file edited by hand opens with a warning.
A file from a newer format version is refused with a message. Everything read goes
through the same checks as any import. The undo history and the workspace layout are not
part of a project.

**Autosave** is on by default. About a second after each change the project is saved by
itself — in the browser to this site's IndexedDB storage, in the Tauri desktop build to
files in `<app data>/autosave/`. A picture, mask or font is stored once and shared by
every version that holds it, so a save after a small edit writes a few kilobytes however
large the project is. When the page is closed or reloaded, a change still waiting is
written at once.

**Recovery.** When the editor starts it compares the newest autosave with what it opened
with (the small copy in `localStorage`, which stops at a few megabytes). If the autosave
is ahead — the browser's copy was full, or is gone — the autosave is loaded. If the last
session never closed (a crash, a killed browser, a power cut) the editor says so. Work
begun before the autosave could be read is never replaced: the editor says a newer
autosave exists instead. A damaged version is passed over for the one before it.

**File ▸ Autosave & recovery…** (or the *Saved 14:32* read-out in the status bar) has:

- the two switches — *Autosave the project after every change* and *When the editor
  starts, bring back the newest autosave* — both on by default. With autosave off, only the
  browser's small copy remains, and the editor warns before a reload would lose work that
  copy could not take;
- how often an earlier version is kept (every 1, 5, 10 or 30 minutes) and how many (5, 10
  or 20). Besides those, how each earlier session ended is kept, and so is what was open
  before a project was opened or a version gone back to;
- where the autosaves are and how much space they use;
- the versions: *Go back to this*, *Save as file…*, *Delete*, and *Delete all autosaves*.

Desktop build: the file backend uses Tauri 2's fs plugin (`@tauri-apps/plugin-fs`,
already a dependency here). The Tauri app has to register the plugin
(`tauri_plugin_fs::init()`) and allow it the app data folder in its capabilities
(`fs:default` plus read, write, rename, remove, mkdir, readDir and exists on `$APPDATA/**`).
Each file is written under a temporary name and renamed into place.

## Export image or PDF

**File ▸ Export image or PDF…** (Ctrl/⌘ + Shift + E) writes pictures of the design.
(*Export this design…* and *Export all designs…* save the editable design as JSON.)

- **What**: the *flattened composite* (the whole label, as the canvas shows it); the
  *selection* (the selected area cut out along the selection's edge, or, with no area
  selected, the selected layers on their own, trimmed to what they draw); or the *print
  sheet* (the whole run, numbered or from a CSV, laid out on A4 or US Letter exactly as
  it prints).
- **Format**: PNG, JPEG, WebP (where the browser can write it), PDF or SVG. JPEG, WebP
  and a PDF of pictures have a *Quality* slider; PNG and WebP can *Keep transparency*
  (rounded corners, a transparent background, the area outside a selection). JPEG and PDF
  are drawn on white. SVG and PDF are written as **vectors** — see below.
- **Resolution / Scale**: one setting, two ways of typing it. 100 % is the label at
  screen size (96 DPI); 300 DPI is 312.5 %. The design is laid out again at the size asked
  for, not enlarged from the screen, and PNG and JPEG files carry the resolution so they
  open at their physical size. A print sheet page is the paper at that resolution (A4 at
  300 DPI is 2480 × 3508 px). Pictures larger than the browser can draw (64 megapixels)
  are refused, with the highest resolution that fits.
- A sheet of several pages is one PDF, or one zip of page images.
- **Estimated size** is measured: the export is drawn at up to 1024 px and encoded with
  the chosen settings, and that picture is the preview. Exports that small are exact;
  larger ones are extrapolated (multi-page sheets have come out 10–15 % above the
  estimate).

- **Colour**: every file carries its colour profile (*Embed colour profile*, on unless
  switched off): PNG, JPEG and WebP carry sRGB IEC61966-2.1, and a PDF's pages are tagged
  with it rather than left as untagged "device" colour. A PDF can instead be **CMYK** —
  see Colour management below.

Pixel layers and filtered smart objects are stored at 300 DPI, so they gain no detail
above that; text, shapes and borders stay sharp at any resolution.


### Vectors: SVG, and PDF that is drawn rather than pictured

**SVG**, and **PDF** with *Vectors* on (it is, unless switched off), are not pictures of
the label. The whole label, the selected layers or the print sheet is written as what it
is made of:

- **Shapes** are shapes (`<rect>`, `<ellipse>`, paths), **pen paths** keep their curves
  and their holes, **strokes and fills** are strokes and fills, **type** is type (each
  line where the editor laid it out, in its font), **barcodes** are bars, linear and
  radial **gradient fills** are gradients, placed **pictures** are embedded as they are,
  and **layer masks** mask the vectors rather than flattening them.
- Every **layer is a group with its name** and its own **transform** (position,
  rotation, flip, skew), inside its **layer groups**. Names are written as the group's
  `id` (Illustrator, Figma, Affinity), as `inkscape:label` (Inkscape's layers) and as
  `data-name`. One unit is one millimetre, and the file says its physical size.
- **Only what must be pixels is a picture**, and only that layer: a warp or a
  perspective distortion, a layer style (shadow, glow, bevel, overlay…), image effects,
  smart filters, a pattern, an angle / reflected / diamond gradient. It is drawn by the
  editor at the export's resolution, trimmed, and embedded in the layer's place; the
  layers around it stay vectors. An adjustment layer (or blending that reads the layers
  beneath) flattens what lies *under* it into one picture, and nothing above it.
- The dialog **lists which layers are vectors and which are pictures, and why**, before
  anything is saved. *Resolution* only concerns those pictures.

A **vector PDF** sets type in the standard fonts every reader has: Arial / Helvetica,
Times New Roman / Times and Courier New / Courier stay selectable text. Type in any other
font, justified type, type on a path, gradients and masked layers are embedded as
pictures there (in an SVG they are vectors). Opacity and blend modes are real PDF
transparency. Converting to **CMYK** or to **separations** is done pixel by pixel, so
those PDFs are pictures; so are slices and a cut-out selection.

### PDF/X-4: a file for the press

With **PDF** chosen (the whole label, the artboards of a document, or the print sheets),
**PDF/X-4 (for the press)** writes the file a printer can take as it is — ISO 15930-7,
PDF 1.6 — instead of the plainer RGB or pictured PDF:

- **Vectors stay vectors.** Shapes and pen paths are path operators; opacity and blend modes
  are real PDF transparency, composited in process colour. What can only be pixels (an
  effect, a warp, a gradient, a mask) is embedded as a picture of that layer alone, at the
  export's resolution — and the dialog lists which layers, and why.
- **Type stays type, in embedded fonts.** PDF/X forbids relying on a reader's fonts, so every
  font is embedded (whole, as a Type 0 / Identity-H font with a ToUnicode map, so the text
  can still be searched and copied). The font file comes from the fonts **uploaded with the
  design** (.ttf, .otf, .woff), or from **this computer's fonts** where the browser can read
  them (Chromium's Local Font Access; it asks first — at export, or with *Read this
  computer's fonts now*). Lines sit where the browser laid them out, justified lines
  included. Type is embedded as a picture instead, and the preflight says so, when there is
  no font file for it, the family has no real bold or italic face (a browser fakes one), the
  font's licence forbids embedding, the file is WOFF2, a collection or CID-keyed, a variable font is asked for at a
  weight other than its default, or the
  script needs shaping (Arabic, Hebrew, Indic, combining marks), small caps, or type on a
  path.
- **Colours are the output profile's process inks.** Every colour is converted through the
  print condition (the one in View ▸ Proof Setup, with its intent and black point
  compensation), exactly, not through a lookup table; pictures pixel by pixel through the
  same condition, with their transparency kept beside them. **Black as black ink only**
  (on by default) prints pure black as K 100 rather than a four-ink build.
- **Spot inks stay spot inks.** A fill, a stroke, type or a solid fill in a spot ink is
  painted in a `/Separation` of the ink's name at its tint; a photo or pixel layer in an ink
  is a monotone image in that separation. Inks that **overprint** (varnish and white, or
  as set on the ink) do — `/OP`, `/op`, `/OPM 1` — and the rest knock out. A layer in a spot
  ink that has to be a picture, a smart object, or anything under an adjustment layer
  prints in process colour: the preflight names each one.
- **Output profile** — choose among the CMYK print conditions, or **Load ICC profile…**
  (the same list as Proof Setup). A loaded profile is embedded as it is, as the output
  intent. The two built-in conditions are *models* with no profile of their own: the
  profile embedded for them is written from the model (ICC v2, described as "(model)") and
  the output condition is named *Custom* — valid, and self-consistent, but for a file that
  matches a real press load the printer's profile.
- **Bleed** — how far the page runs past the trim (3 mm by default). The page is built over
  the bleed: what hangs over the label's edge shows there, and so does the paper colour.
  With a **dieline** the cut is the dieline's and the bleed is the dieline's own. The page's
  **TrimBox** and **BleedBox** say where each is. A print sheet is trimmed at the paper.
- **Printer's marks** — crop marks, bleed marks, registration marks and colour bars, each
  on or off, with their **offset from the bleed**. They are drawn in the registration colour
  (a separation named *All*: every plate), outside the bleed, on a page made larger for
  them.
- **Preflight**, shown as you change settings: errors stop the export (no CMYK output
  profile; two spot inks — or an ink and the dieline — sharing a name; a layer that could
  not be drawn), warnings say what will come out other than hoped (type as a picture, a spot
  layer in process colour, artwork that stops at the cut instead of running into the bleed,
  a picture under 150 ppi, a dieline that is open or off the label, a model profile), and
  notes say what was done (fonts embedded).
- **Checked before it is written.** The assembled file is held against the PDF/X-4 rules
  — PDF 1.6 with a file identifier; the information dictionary and XMP metadata present and
  agreeing (`GTS_PDFXVersion`, `Trapped`, title, dates); exactly one `GTS_PDFX` output
  intent carrying a CMYK output profile; a TrimBox on every page, inside its BleedBox,
  inside the page; every font embedded with a ToUnicode map; no device RGB in any object or
  page content; nothing a PDF/X file may not hold (encryption, scripts, LZW, transfer
  functions…); pictures in colour spaces a press has; and each separation name standing for
  one colour. A file that breaks a rule is not written.

Not done: fonts are embedded whole rather than subset, so a file with system fonts is a
megabyte or so per font; pictures are Flate-compressed CMYK, larger than JPEG; and there is
no trapping, no total-ink check and no page-information slug. The file has been checked
here with qpdf and a strict PDF parser, and rendered with PDFium — run it through your
printer's own preflight (Acrobat's *PDF/X-4* profile, or PitStop) before a first job.

### Dielines: where the label is cut

A **dieline** is the path a finisher cuts (or kiss-cuts, creases, perforates) along. It
is a path of the **Paths panel** marked as a dieline, so it is made and edited like any
path, and it is **never part of the artwork**: no picture of the label, no process plate
and no ink's plate carries it.

- **Make one** with **Image ▸ Dieline**: *From Selected Shape* (the outlines of the
  selected shape layers), *From Selection* (the pixel selection, traced), *From Active
  Path* (the Work Path or a saved path is marked; a shape's or a mask's path is copied),
  *From Label Outline* (the label's edge, rounded corners and all) or *Draw with the Pen*
  (an empty dieline the pen draws into). Or right-click a path in the Paths panel ▸
  **Make Dieline**. Edit it with the pen and path selection tools.
- **Dieline Options…** (the same menus) set its **spot colour name** — *CutContour* by
  default, with *Dieline*, *KissCut*, *Thru-cut*, *PerfCutContour* and *Crease* one click
  away, or anything your press or cutter expects, to the letter — the colour it is shown
  in, its line weight (0.25 pt), **Overprint** (on, as a dieline should be) and its
  **Bleed** (2 mm). The dialog lists what a finisher would send back: an open path, a cut
  or a bleed that runs off the label, a name that is also a process plate's or a spot
  ink's. Several dielines, each with its own name, give several separations; dielines of
  one name share one.
- **View ▸ Dielines** shows or hides them on the canvas: the line in its colour with its
  name, and a tinted band as wide as the bleed around it.
- **Bleed**: the label is all the artwork there is, so a cut at the label's own edge has
  nowhere to bleed. **Image ▸ Dieline ▸ Add Bleed to Canvas** grows the label by just the
  missing amount, the cut and the layers staying where they are; then extend the
  background past the cut.
- **Export** (*Include dieline*, on by default):
  - **PDF** — vector or pictured, RGB or CMYK — the dieline is a **path stroked in a
    `/Separation` colour space of its name**, with overprint (`/OP true /op true /OPM 1`),
    drawn last, over everything and outside every transparency group. The page's
    **TrimBox** is the cut's box and its **BleedBox** that box plus the bleed (within the
    page). On a print sheet every label carries its own cut.
  - **SVG** has no spot colours, so the name travels the ways a cutter's software looks
    for it: a top layer whose `id` and Inkscape label are the name itself (`CutContour`),
    unfilled, stroked in the stand-in colour, with `data-dieline`, `data-spot-color`,
    `data-overprint` and `data-bleed`. Opened in this editor again it comes back as a
    dieline, not a layer.
  - **Separations** give each dieline name a plate of its own after the inks'; the
    Separations preview lists it too, and leaves it out of the ink total.
  - A PNG, JPEG or WebP, a cut-out selection, slices and the browser's own Print are
    artwork only.

### Bringing an SVG in as layers

An SVG file **dropped on the label, placed (File ▸ Place Embedded…) or pasted as a file**
comes in as layers to edit, not as a picture: rectangles and ellipses as shape layers,
every other outline as a pen-path shape (its anchors there for the path tools, compound
paths with their holes), `<text>` as type layers, embedded pictures as image layers, a
gradient on a plain rectangle as a gradient fill layer, and the file's named groups as
layer groups. It lands at its own physical size (shrunk to fit a smaller label) under one
group named for the file, as a single undo step. **File ▸ Import…** opens it as a design
of its own size instead.

Transforms are worked into the layers: something only moved, scaled and turned keeps its
kind and its rotation; anything skewed becomes a path. Style sheets, classes and
inherited attributes are followed, as Illustrator, Inkscape, Figma and Affinity write
them. What layers can't hold is said in the notice rather than guessed: clipping paths,
masks and filters are left out, a gradient on anything but a plain rectangle becomes the
colour at its middle, and pictures linked from other files can't be followed. An SVG with
nothing editable in it is placed as the picture it is; dropped on an empty image slot it
fills the slot. A label exported as SVG from here comes back with its layers, groups,
names, paper and border.

### Quick export and dragging a layer out

**Quick export…** in a layer's or group's right-click menu (Layers panel or canvas; also
**File ▸ Quick export layer…**) opens the same Export dialog for that layer or group
alone: on its own, without the label behind it, trimmed to what it draws, and named after
it (`Brand logo.png`). Format, resolution, quality, transparency and the colour profile
are all there, with the preview and the size. With several layers selected they are
exported together as one picture.

**Dragging a layer out of the window** exports it where it is dropped — the desktop, a
folder in the file explorer. Drag its row from the Layers panel, or hold **Alt** and drag
it on the canvas with the Move tool (the pointer turns to a hand; a plain drag still
moves the layer). A group, or several selected layers, come out as one file. The file
type is chosen in **Appearance ▸ Workspace ▸ Dragging layers out** (PNG to begin with;
JPEG, WebP or PDF); resolution, quality and the colour profile are those last used in
the Export dialog.

- Placing the file where it is dropped is something Chrome, Edge and other Chromium
  browsers do. In Firefox and Safari a drag that ends outside the window saves the file
  as an ordinary download instead.
- The file is made as the drag begins (on the press, or as Alt goes down). A heavy layer
  dragged away before it is ready is saved as a download too, with a note saying so.

## Assets: a library kept across projects

**Window ▸ Assets** is a library that belongs to the editor, not to a project: logos,
pictures, shapes, colour swatches and groups of layers, in named **collections**, there
whichever project is open. It is kept in this browser (IndexedDB, in a database of its
own, so pictures fit); a second editor window sees changes as they are made.

- **Adding**: select layers or a group and *Add selection* (they become one asset, with
  whatever they need to draw — the contents of smart objects inside them, uploaded
  fonts); *Add files…* for pictures (an SVG comes in as its layers, filed as a logo);
  *Add colour* for a swatch of the selected layer's colour. Assets are filed by what
  they hold — image, shape, layer group — and can be refiled (a picture that is the
  logo), renamed, moved between collections, duplicated and deleted.
- **Browsing**: thumbnails, by collection, filtered by kind and by name. A badge counts
  how often an asset is placed in the open designs.
- **Placing**: drag a tile onto the canvas, or double-click it. Images, logos and layer
  groups go in as a **smart object linked to the asset**; a lone shape goes in as a shape
  layer to edit. Either can be placed the other way (*Place as layers* / *Place linked*).
  A swatch dragged onto a shape, type or solid fill layer colours it.
- **Updating**: change what an asset holds — *Replace with selected layers* in the
  panel, or edit a placement's contents (*Edit Contents*) and *Update library asset* in
  Properties ▸ Smart Object — and **every design that placed it follows**: open designs
  at once, as one undo step ("Update library assets"), others when they are next opened.
  Each placement keeps its position, rotation and the scale it is shown at.
- A placement **edited in a design** stops following until it is sent to the library or
  reverted to it; one whose update was undone says the library has a newer version, with
  *Update from library*. *Unlink* cuts the tie. A design always holds its own copy of
  what it placed, so it opens the same where the library is missing — a shared project,
  another computer — and *Add to my library* adopts the asset there.
- **Collections as files**: *Manage ▸ Export collection…* writes `Name.assets.json` —
  a brand, portable. *Import collection…* brings one in. Assets keep their identity in
  the file, so importing a newer copy of a collection the library already has **updates**
  it (after saying what would change: new, replaced, unchanged, newer here) and the
  designs follow; *Import as a copy* puts it beside the original instead.

Swatches are not linked: changing a swatch later does not recolour layers. The library
itself has no undo — deleting asks first — and lives in this browser only: export
collections to back them up or move them.

## Colour management

A screen makes colour with light and a press with ink, and a good many screen colours —
the pure reds, greens and blues especially — have no ink that matches. The editor shows
which, what they turn into, and lets you pull them back before anything is printed.

- **Working space**: everything in a design is **sRGB IEC61966-2.1** — every colour value,
  every stored pixel, every canvas the editor draws on. Pictures with another profile are
  converted to it by the browser when they are placed. Files the editor writes say so
  (see Export, above; Batch processing tags its pictures the same way).
- **View ▸ Proof Colors** (Ctrl/⌘ + Alt + Y) shows the design on the canvas as it prints
  under the chosen print condition. The label is drawn as a picture and every pixel put
  through the condition, so it is exact for text, shapes, pictures, blend modes and
  effects alike. While you edit, the change shows at once in working colours and is
  proofed again as soon as the design holds still.
- **View ▸ Gamut Warning** (Ctrl/⌘ + Shift + Y) paints over everything that won't print
  (grey, or the colour chosen in Proof Setup). While either is on, the status bar says
  how many of the design's colours won't print, and **every colour field** with such a
  colour shows ⚠ and a swatch of the nearest colour that does: click it to use that.
- **View ▸ Proof Setup…**
  - *Device to simulate*: **Coated paper, offset (ISO 12647-2, FOGRA39)** or **Uncoated
    paper, offset (FOGRA47)**, which are built in, or an **ICC profile** you load — the
    print shop's, the one your printer's driver installed for the paper, or a standard one
    from eci.org or color.org. CMYK press profiles and RGB printer profiles both work;
    loaded profiles are kept in this browser.
  - *Rendering intent* (relative colorimetric; perceptual and saturation where the profile
    has them), *Black point compensation*, and *Simulate paper colour and black ink*,
    which shows the paper's own white and the ink's own black instead of the screen's.
  - *Colours in this design that won't print*: each with the nearest colour that does, how
    far off it is (ΔE) and its ink percentages. **Pull back** swaps it for that colour
    wherever the design uses it; **Pull all back** does the lot, as one undo step.
    (Pictures aren't in the list: the gamut warning on the canvas shows those.)
- **CMYK PDF**: in Export, a PDF's *Colour* can be **CMYK**. The pages (a label, or the
  whole print sheet) are converted to process inks for the print condition, with its
  rendering intent, and stored without loss; the file names the printing it is made for
  (a PDF/X output intent) and, for a loaded ICC profile, carries the profile. This is the
  file to send to a print shop.
- **Image ▸ Mode ▸ CMYK Color** switches Proof Colors on.

The built-in conditions are models, not measurements: the standard's colours for the
paper, the solid inks and their overprints, mixed as halftones, with grey component
replacement and the standard's ink limit (330 % coated, 300 % uncoated). Set against a
measured FOGRA39 profile, the coated model prints any ink mix within about ΔE 2.5 on
average and brings unprintable colours to within about ΔE 5 of where the profile puts
them — good for seeing what won't print, not a contract proof. A loaded ICC profile is
read exactly (its results match Little CMS to rounding) and is the one to trust for a
particular press or printer. And a proof is only as true as the screen it is seen on.

### Colour vision

Colour often carries the meaning on a label — a red warning, a green "organic", a heat
scale — and about 1 man in 12 and 1 woman in 200 can't see some of those differences. The
editor shows the label as they see it, and finds where it matters.

- **View ▸ Color Vision** ▸ *Normal Vision*, *Protanopia* (no red cones), *Deuteranopia*
  (no green cones) or *Tritanopia* (no blue cones); **Next Color Vision**
  (Ctrl/⌘ + Alt + Shift + Y) steps through them. It goes through the same proof the
  canvas uses for printing, so it is exact for type, shapes, pictures and effects, and it
  combines with **Proof Colors**: you see the *print* as they would see it. The gamut
  warning stays the colour you chose. The status bar names the viewer, beside the print
  condition when proofing.
- **Proof Setup ▸ Colour vision**: which viewer to simulate, and the **severity** — 100 %
  is the full deficiency; lower is the milder, anomalous form (deuteranomaly and the
  like), which is far more common.
- **Colours that carry meaning and look alike**, checked for all three deficiencies at
  that severity (and, while proofing, with the colours as the press prints them):
  - *Type on what is behind it*: the type's colour against the flat layers and label
    background under its middle. Type that keeps a 3:1 contrast is left alone, whatever
    its hue; type over a picture, gradient, blend mode or mask isn't judged.
  - *Layers told apart only by colour*: shapes of one kind and about one size, or type of
    one face and size, in different colours — badges, swatches, a word set in red.
  - *Colours the data chooses*: the colours a layer can take from **Labels from CSV ▸ Bind
    a layer to the data** (rules, the fallback, overrides and colour cells). Seen alone on
    each label, these must be recognisable on their own, so the bar is higher.

  Each finding shows the pair as designed and as the affected viewer sees it, how
  different they are (CIEDE2000) for everyone and for them, and where they are —
  **Select** picks those layers. **Use #…** swaps one of the two for the nearest colour
  that keeps its look for normal vision and separates the pair for all three viewers,
  mostly by lightness (one undo step; for data colours it changes the rules). **Ignore**
  remembers, with the design, a pair that something besides colour already tells apart; a
  word, symbol or pattern is the most robust fix of all. While a colour vision is shown,
  the status bar says how many pairs look alike.

The simulation is the model of Brettel, Viénot & Mollon (1997), worked out from the cone
fundamentals rather than copied; its matrices match libDaltonLens's reference to four
decimals for the red–green deficiencies (and within 0.015 for tritanopia). Milder
severities mix it with normal vision. Simulations show what is lost, not exactly what any
one person sees.

**File ▸ Print** hands the labels to the browser as text and shapes, which is what keeps
them sharp; a browser gives a page no way to carry a profile or CMYK, so its colours are
sRGB and the printer driver converts them. Where colour matters, export the print sheet
as a PDF and print that.

## Batch processing

**File ▸ Batch process…** does the same thing to a few hundred pictures and writes them
out, in the background, while the editor stays usable.

1. **Pictures.** *Add pictures…*, *Add a folder…* (every picture in it and the folders
   inside it) or drop them on the window. Files that aren't pictures are left out and
   counted. They are worked through in name order, numbers read as numbers.
2. **What to do.** Pick an **action** from the Actions panel — your own or a built-in one
   — or *None* to only convert, resize and rename. *Then run script* adds a saved script
   (see Scripts) that post-processes each picture after the action. Each picture starts as one selected
   layer exactly the size of its pixels (one picture pixel is one document pixel, so a
   filter's "2 px" means two of the picture's own), and the action plays on it step by
   step through the same code the editor uses: filters, adjustment layers, layer edits and
   styles, selections, masks, order, alignment, document changes. Two things can't run in a
   batch — *Fill* and *Reselect* — and an action with either switched on is refused up
   front, with the step named, rather than failing on every picture.
3. **Output.** *Format*: the same as each original, or PNG, JPEG or WebP for all (GIF, BMP,
   AVIF and SVG are written as PNG, since a browser reads those but cannot write them;
   JPEG is drawn on white). *Quality* for JPEG and WebP. *Size*: original, a percentage,
   fitted inside a box, or a set width, height or long edge — proportions always kept, and
   never enlarged unless asked.
4. **File names.** The original name, or one name for all; text before and after; and a
   **sequence number** (start, digits, separator), which one name for all always gets. The
   number follows a picture's place in the list, so a failure leaves a gap rather than
   renumbering the rest. Two outputs never share a name: the second becomes `name (2)`.
5. **Save to.** A folder, where the browser can write to one (Chrome, Edge): each picture
   is on disk the moment it is done, and a file already there is kept beside the new one,
   skipped or replaced, as chosen. Otherwise — or by choice — one zip, downloaded when the
   batch ends (in parts past 1 GB).

**While it runs** the window shows a progress bar, the tally (saved, failed, skipped, to
go), time taken and left, and every picture with its outcome; *Failed or skipped* lists
only the trouble. A picture that goes wrong — a damaged file, a step that can't apply, a
write that fails, or one that never finishes (given up on after five minutes) — is logged
with its reason and **skipped; the batch carries on**. *Stop batch* stops after the picture
in hand and keeps what is saved. *Run in background* closes the window: the batch goes
on, the indicator over the canvas shows how far along it is, a notice says when it is
over, and File ▸ Batch process… brings the results back. *Save log* writes what happened to
each picture as a CSV.

How it stays out of the way: converting, and any action made only of filters, runs start
to finish in the pool's Web Workers — the page never touches a pixel (about 50 ms a
picture for 1.5-megapixel JPEGs, in testing). Any other action is played on a document of
its own (never the open one, and never in the undo history) and drawn by the rasteriser
exports use, which has to run on the page: it draws big pictures a band at a time so the
editor keeps responding, but it is slower — roughly a third of a second per megapixel
under an adjustment layer — and an action that mixes pixel filters with layer changes can
still make the editor pause for a second on a 24-megapixel picture.

## Spell check

Spell check reads the words on the design's **text layers** (type on a path included) and
on **serial numbers' prefixes and suffixes**. Words it doesn't know get a subtle wavy red
underline on the canvas, and the **Spelling** panel (Window ▸ Spelling, or **Edit ▸ Check
spelling…**) walks through them.

- **Per design.** *Check spelling in this design* switches it on or off for the open design,
  and the language beside it picks the dictionary: English (US), English (UK), French,
  Spanish or Dutch. Both are saved with the design. A design that has never been set is
  checked, in the browser's language if there is a dictionary for it, otherwise English
  (US). Settings changes are undo steps.
- **Check whole document** starts at the first word it doesn't know and goes layer by
  layer: down the label, then across each row. Each layer is selected and scrolled into
  view, and the word is marked on the canvas. For each word you can:
  - click a **suggestion** to change it;
  - type a spelling and press **Change**, or **All** to change every occurrence in the
    design, each keeping its own capitals (*Teh*→*The*, *teh*→*the*, *TEH*→*THE*);
  - **Skip** it, or go back with the arrows;
  - **Ignore** it: this design stops flagging the word;
  - **Add to dictionary**: no design flags it again.

  Changes are ordinary edits of the layer's text, each one undo step. At the end the panel
  says how many skipped words are still underlined.
- **On the canvas.** Right-click an underlined word for its suggestions, *Ignore in this
  design* and *Add to dictionary*. Selecting a layer shows its first wrong word in the
  panel. While the design's spell check is on, the Properties text field says how many
  words in the layer need checking and turns the browser's own spell check off, so the
  two don't disagree about your brand terms. New mistakes are found as you type.
- **Custom dictionary.** Brand terms and product names, shared by every design and
  language and matched whatever their case (*Acme* passes *ACME*). Add words in the panel
  (several at once, separated by commas or spaces), remove them, and import or export the
  list as a text file (Hunspell `.dic` files work too). *Ignore words in CAPITALS* leaves
  acronyms and codes alone in every design. The list is kept in the browser, apart from
  the designs, so it survives Reset workspace.
- **What isn't checked.** Words containing digits (*500g*, *SKU12*), web and email
  addresses, and single letters. Hyphenated words are checked part by part. Possessives
  of known words pass.
- **Nothing reaches paper.** The underlines are CSS custom highlights over the canvas's
  own text. Type on a path, which browsers can't highlight cleanly, gets a line drawn along
  its path in a screen-only layer. Neither changes the label's markup, so prints and
  exports never carry them. In a browser without custom highlights (Firefox before 140,
  Safari before 17.2), ordinary text isn't underlined but the panel works the same.

How it works: the dictionaries are Hunspell dictionaries read by
[nspell](https://github.com/wooorm/nspell), running in a Web Worker. A dictionary is
fetched the first time its language is used and is never part of the editor's startup
code. Loading takes about a quarter of a second for English and four to five seconds for
French, without holding the editor up. Each word's verdict is remembered, so only new
words are looked up as you type. The dictionaries come from the `dictionary-*` packages:
English (US, UK) MIT and BSD; French MPL-2.0; Spanish GPL-3.0 / LGPL-3.0 / MPL-1.1; Dutch
BSD-3-Clause / CC-BY-3.0. German and Italian are left out because their dictionaries are
GPL-only, and Portuguese because its dictionary is too large for nspell to load in
reasonable time.

## Slices (carousels and other cut-up layouts)

The **Slice** tool cuts the label into pieces that are exported as pictures of their own:
lay out a carousel as one wide design, slice it, and each slide comes out as its own
image, or as a page of one PDF. It shares the Crop tool's slot: **C**, then **Shift+C**.

- **Drawing.** Drag on the label to draw a slice (Shift: square). Drag a slice to move it,
  its handles to resize it, Alt-drag to draw a new one over it. Every edge snaps to the
  guides, the label's edges and centre, the other slices' edges and, with Snap on, the
  grid. Hold Ctrl/Cmd to place it exactly. Arrows nudge the picked slice (0.5 mm, Shift
  5 mm), Delete removes it, Esc lets go. Slices always stay on the label.
- **Dividing.** In the options bar, *Divide label* cuts the whole label into equal slices,
  *Across* × *Down*, three across by default, in place of any slices there were. With a
  slice picked, it is *Divide slice* and only that slice is replaced by its pieces. The
  bar shows each piece's size. *From guides* cuts the label along every guide that
  crosses it. *Clear* removes them all.
- **Order and names.** Slices are numbered in reading order, top to bottom then left to
  right, from where they are rather than when they were drawn, so slides export in
  layout order. A slice can be given a name in the options bar; the name becomes its
  file name.
- **Exporting.** *Export slices…* (options bar, File menu, or a slice's right-click menu)
  opens File ▸ Export image or PDF… on **Slices**. Every setting there applies: PNG,
  JPEG or WebP, one file per slice in a zip (a single slice is a plain file), or **PDF**,
  one page per slice at its physical size, which is how LinkedIn carousels are uploaded.
  Resolution, quality, transparency and *Include annotations* work as for the whole
  label, and the dialog lists every slice with its pixel size and file name. The label is
  drawn once and each slice cut from it. Each cut is rounded to a whole pixel on its own,
  so neighbouring slices meet exactly: artwork running across a cut continues from one
  slide to the next with no pixel lost or repeated.
- Slices are part of the design: saved with it, undoable, kept by a duplicated design,
  and moved and trimmed with the artwork by a canvas crop. They are never drawn on the
  label, printed or included in an ordinary export. **View ▸ Slices** shows or hides
  them while other tools are in use; with the Slice tool they always show.

## Vector shapes

The **Vector** section of the tool strip holds everything that draws outlines instead of
pixels: a tool for each shape, the Pen tools and the path selection tools.

- **Shape tools** — *Rectangle*, *Rounded rectangle*, *Ellipse*, *Line*, *Polygon*, and a
  slot for the other shapes (triangle, star, arrow, heart…; right-click it or press
  Shift+U). Drag to draw; Shift keeps the sides equal, Alt draws from the centre. A *Line*
  runs from where you press to where you let go, at any angle (Shift: steps of 45°). Each
  drag makes a **shape layer**, and the layer stays live: kind, corner radius, polygon
  sides, size, **fill** and **stroke** (style, width, colour) can be changed at any time in
  the options bar or Properties. A rounded rectangle is a rectangle with a corner radius,
  so its *Corners* setting is still there afterwards.
- **Combining shapes.** Select two or more shape layers and choose **Unite**, **Subtract
  front**, **Intersect** or **Exclude overlap** — in the options bar (Move, shape and path
  selection tools), Layer ▸ Combine shapes, or the layers' right-click menu. They become
  **one shape layer with one outline**: the layer at the back of the stack stays, with its
  fill, stroke, styles and name, and the others are folded into it — so *Subtract front*
  cuts the shapes in front out of the one at the back. One undo step.
  - The outline is worked out exactly from the shapes' own curves: a circle's arc stays
    that arc, straight edges that carry on in a line become one edge, and the only new
    anchors are where outlines cross. Holes are components that subtract. The stroke
    follows the combined outline, with no seams inside.
  - It is an ordinary path afterwards: reshape it with Direct Selection, add or remove
    anchors, draw more into it with the Pen (Shape mode, with a path operation), restyle
    it, or combine it again with other shapes.
  - A shape layer drawn as several overlapping components (the Pen in Shape mode) can be
    flattened the same way: **Merge shape components**.
  - Lines have no area and are left out. A warped layer has to lose its warp first. When
    nothing would be left (intersecting shapes that don't overlap), nothing is changed and
    the editor says why. Outlines that only graze each other can occasionally not be
    resolved into one outline; the shapes are then kept as components of one layer with
    their operations — the same picture, edited the same way — and a notice says so.
- **To and from selections.** *To selection* (options bar; Select ▸ Load from shape layers;
  the layers' right-click menu) selects the area the selected shape layers cover.
  *From selection* (Select ▸ Make shape layer from selection; Layer ▸ New layer ▸ Selection
  as shape) traces the selection as a new shape layer with the Shape tool's fill and
  stroke, and the selection gives way to it. Tracing follows the selection's pixels, so
  the outline is accurate to about two of them and a traced circle is a handful of curves,
  not an exact circle. Select ▸ Load from path… and Make work path from selection… do the
  same through the Paths panel, with feather and tolerance settings.

## Fills and patterns

**Edit ▸ Fill…** (Shift+F5) fills the selected pixel layer — or the selection on it, a path
(Fill Path), or a new layer — with a colour, Content-Aware, or a **pattern**. The Paint
Bucket fills with the same settings, and a fill is recorded in actions. The bucket shares
its toolbar slot and key with the Gradient tool, which the slot shows first: **G** picks
whichever of the two was used last, **Shift+G** (or a right-click on the slot) the other.

- **Define a pattern.** Select an area and choose **Edit ▸ Define Pattern…** (or *Define*
  at the bottom of the Fill dialog): what is visible inside the selection becomes a tile,
  its shape kept as transparency. With nothing selected the whole label is the tile.
- **Make a seamless pattern.** **Edit ▸ Pattern Maker…** (any still mode, or the
  selection's right-click menu) makes a repeating tile from the **selection**, the
  selected **layer** (as it is seen — turned, masked, with its effects — on transparency)
  or the **whole label**, with a live preview of it repeating, as a fill lays it.
  - *Repeat*: **Grid**, **Brick** (each row moved along ½, ⅓, ⅔, ¼ or ¾ of a tile),
    **Half-drop** (each column dropped by the same, like wallpaper) or **Mirror** (across,
    down or both).
  - *Spacing*: clear space round the picture, so a motif repeats with room between copies.
  - *Wrap-around blend* (0–50 %): each edge is blended into what it actually meets *in that
    repeat* — in a half-drop, the neighbouring column half a tile lower — using the
    picture's own margin, so the tile comes out that much smaller. **Best seam** (the
    default) cuts along the path where the two agree most and feathers a few pixels
    either side, so a flower or a letter comes wholly from one side rather than as a faint
    double; **Even fade** cross-fades across the whole strip, softest on plain textures.
    Mirrored edges meet their own reflection and need no blend.
  - *Even out lighting*: for a photo lit from one side, which would otherwise repeat as
    light and dark tiles.

  The repeat is baked into the tile — a half-drop of ½ is two tiles across, a mirror both
  ways two by two — so the saved pattern repeats correctly laid edge to edge anywhere.
  **Save to library** puts it in the pattern library, chosen for Edit ▸ Fill and the Paint
  Bucket; **Save and Fill…** goes straight on to Edit ▸ Fill with it. It is kept with a
  plain saved tiling (no script, no seamless edges), so picking it later lays it out as
  it was made. The library lives in browser storage, so a made pattern is kept at most
  768 px along its longer side and as WebP where the browser writes it (about 30 KB for a
  photo-like tile).
- **Tiling.** *Script* lays the tile out: Tiled, Brick fill, Cross weave, Symmetry fill
  (tiles mirrored in alternate rows and columns), Random, Spiral. Then:
  - **Scale** and **Angle**;
  - **Offset X / Y** — where the tiling starts, in tiles: 50 % moves the whole pattern half
    a tile right or down. Tiles are counted from the label's corner, not the layer's, so
    fills on different layers line up;
  - for Brick fill, **Shift** every other row *or column* **By** any part of a tile (50 %
    is ordinary brickwork);
  - **Seamless** (defined patterns only) — each tile is cross-faded into its neighbours
    over that much of its width and height, so no edge shows. The tiles overlap by the
    faded strip, so they sit that much closer together. For a pattern that should not be
    blurred at its edges, *Symmetry fill* removes the seams by mirroring instead.

  The preview shows about four tiles across with all of this applied.
- **Reapplying.** *Save tiling with pattern* keeps the script, scale, angle, offsets, shift
  and seamless amount with the pattern. Picking the pattern later — in the Fill dialog or
  the Paint Bucket's list — puts them back, so the same fill can be made again on another
  layer, selection or design. *Update saved tiling*, *Use saved* and *Forget* do what they
  say. Without a saved tiling a pattern takes the settings in use.
- **The library.** Defined patterns are the **Patterns** of the preset library
  (**Edit ▸ Preset library…**, or *Manage patterns…* in the Fill dialog): each with its
  tile as a thumbnail, to rename, delete, file into groups, and **export** as a set file
  or **import** from one — with name clashes shown and decided first, like every other
  preset. A set carries the tiles and their saved tilings. Patterns can also be renamed
  and deleted where they are picked. Up to 40, each tile at most 512 px on its long side
  (they are kept in browser storage).

A fill is pixels once made: changing a pattern or its saved tiling afterwards does not
change layers already filled. Scattered layouts (Random, Spiral) place separate tiles, so
they have no offsets or seamless edges.

## Gradients

The **Gradient tool** (G) lays a gradient where you drag: it starts where you press and
ends where you let go, and the fill is shown as you drag, before anything is written.
Shift keeps the line to 45° steps; Esc abandons the drag.

- **Options bar**: the gradient (click the swatch for the Gradient window), the **style**
  — Linear, Radial, Angle, Reflected, Diamond — **Reverse**, and the **Mode** and
  **Opacity** it is laid down with. Linear runs from the press to the release; the other
  styles are centred on the press and reach the release.
- **Where it lands**: on the selected pixel layer (a new one if none is selected), inside
  the selection if there is one. With a layer mask or an alpha channel targeted, it goes
  into the mask as greys — the usual way to fade a layer out.
- **Editable fill layer**: with this on, a drag leaves a *gradient fill layer* instead of
  pixels, masked to the selection and carrying the tool's mode and opacity. It keeps its
  line: select it and, with the Gradient tool, drag again to lay it out afresh, or drag
  either end of the line shown on it. Its gradient, style and Reverse are in the options
  bar while it is selected.

**Layer ▸ New fill layer ▸ Gradient…** (and the Layers panel's fill button) makes a
gradient fill layer and opens the **Gradient window** beside the canvas, with the Gradient
tool ready: pick a swatch, a style and Reverse, and drag on the canvas to set direction
and length. *Edit colours and stops* unfolds the stop editor; Angle and Scale are offered
only until the layer has been dragged (*Fit to layer* brings them back). OK keeps the
layer, Cancel removes it, and either returns to the tool in use before. The Properties
panel still edits the same layer.

A gradient laid into pixels is pixels; a gradient fill layer stays vectors and prints at
full sharpness.

### Freeform gradients: colour points and meshes

The **Freeform Gradient tool** shares the Gradient tool's slot (G; Shift+G steps through
Gradient, Paint Bucket and Freeform Gradient). It leaves a **freeform gradient fill
layer**: an editable fill, never pixels, that comes back with its handles whenever it is
selected with the tool. Click an empty label to make one over the whole label (masked to
the selection, if there is one), seeded with four colours to change; click an existing one
to pick it.

- **Points** mode: click anywhere on the layer to drop a point in the **foreground colour**
  and drag it into place; drag any point to move it. The picked point shows its **spread**
  as a dashed ring: drag the knob on the ring (or set *Spread* in the options bar) to let
  its colour reach further into its neighbours. Each point is its own colour exactly where
  it sits, and colours blend smoothly in between (in OKLab, so two bright colours don't
  meet in grey).
- **Mesh** mode: a lattice of colour nodes (3 × 3 cells to start). Drag a node and the
  cells around it bend smoothly with it, for a liquid look. Click inside the mesh to add a
  row and a column through that spot; the new node takes the foreground colour. Columns and
  rows in the options bar make the whole lattice finer or coarser.
- In both: **Alt-click** (or **Delete**) removes the picked point, or the picked node's
  inner row and column (the mesh's edges stay); **Shift-click** recolours a point or node
  with the foreground colour; the options bar's colour swatch recolours the picked one
  live. Esc abandons a drag. Every drag, click or recolour is one undo step.
- The layer keeps **both** its points and its mesh, so switching mode (options bar, or the
  Properties panel) loses neither. The **Properties panel** lists every point with its
  colour and spread, sets the mesh size, and can reset the mesh to match the points.
- Points and nodes are stored relative to the layer's box, so the gradient moves, scales and
  rotates with the layer. It is drawn as a picture of the blend (smaller while it is being
  dragged, so the canvas keeps up); a vector PDF or SVG embeds it as a picture.

Every other fill and adjustment layer (**Layer ▸ New fill layer** / **New adjustment
layer**, or the Layers panel's half-circle button) opens its settings straight away, in a
small window beside the canvas: the colour of a Solid Color, the curve of Curves, the
sliders of Hue/Saturation, and so on. The canvas stays visible and shows each change as
it is made; drag the window's title bar to move it aside. **OK** (or Enter) keeps the
layer, **Cancel** (or Esc) removes it. Invert, Desaturate and Equalize have nothing to
set, so they are simply added. Afterwards the Properties panel edits the layer.

## Animation (Timeline panel)

**Window ▸ Timeline** makes a simple frame animation out of a design and exports it as an
animated GIF. It is built on the layers: a frame is a snapshot of **which layers and groups
are shown and where each layer sits** — nothing else is per frame, so colour, text, size,
styles and filters are the same throughout.

- **Frames.** *Create frame animation* makes the first frame from the design as it stands.
  The frame selected in the panel is the one on the canvas, and it simply *is* the layers:
  move a layer or click an eye and that frame has changed, with no "save frame" step. Click
  another frame to show and edit that one. So: pose the layers, **New frame** (a frame at
  the end holding the pose you are looking at), pose them again.
- **Duplicate**, **Move earlier / later** (or drag a frame onto another) and **Delete** act
  on the selected frame; right-click a frame for the same commands. Deleting the last frame
  ends the animation and leaves the layers as they were on it. Up to 200 frames.
- **Delay.** The field under each frame is how long it shows, in seconds (0.02–60, in
  hundredths, which is what a GIF holds). Right-click ▸ *Use … for Every Frame* copies one
  frame's delay to all.
- **Play** previews the animation on the canvas, from the first frame, as many times as
  **Looping** says — *Forever*, *Once* or a number of times. The preview is only a view:
  the design is not touched, and it stops at *Stop*, Esc, a press on the canvas or any edit.
- **Export GIF…** (also File ▸ Export animated GIF…) asks for a *Scale* (100 % is the label
  at screen size; every frame is laid out again at that size) and whether to *Keep
  transparency* (otherwise frames are drawn on white). The file carries each frame's delay
  and the loop count. Neighbouring frames that look the same are written once, shown for
  as long as both.

Frames are part of the design: they are saved with it, travel in project files, follow a
duplicated design, and adding, deleting, reordering and retiming them are undo steps.
Looking at another frame is not a step of its own. A layer made after a frame was (one the
frame has never seen) appears in that frame as it stands when the frame is next shown.

How the export stays out of the way: each frame is drawn by the rasteriser exports use
(on the page, a band at a time) and its pixels are handed straight to the pool's Web
Workers, which fit it into 256 colours and compress it. Frames are encoded independently —
several at once — so drawing the next never waits, only a few frames are in memory at a
time, and the editor stays usable; progress and Cancel are in the indicator over the
canvas. A frame with 256 colours or fewer (most labels) keeps every colour exactly;
photographs, gradients and soft shadows are reduced by median cut, per frame, so such areas
can shimmer slightly from frame to frame. Every frame is written whole (no
frame-to-frame differencing), so long animations of large pictures make large files.

## Layers panel

Each row shows what the layer is and what is on it, without opening anything:

- **Thumbnail** — the layer's own content (pixels, text, shape, smart object contents),
  drawn by the same code as the label. A smart object carries the corner badge; a plain
  adjustment layer, which draws nothing of its own, keeps its icon.
- **Mask thumbnail** next to it when the layer has a mask (ringed while the brush paints on
  it, crossed out when disabled), and badges on the name line for a vector mask, layer
  styles (with a count), smart filters or effects (count; click to fold the list), a
  generated image and a crop.
- **Blend mode and opacity** on the row itself; **double-click the name** to rename in
  place, double-click the thumbnail for blending options (or a smart object's contents).
- **Colour labels** — right-click ▸ *Colour* tints the row's eye column and thumbnail
  frame (red, orange, yellow, green, blue, violet, gray), for layers and groups.

**Drag to reorder.** A line shows where the rows will land, stepped in to the depth they
arrive at. Drop on the upper or lower half of a layer to go above or below it; on a group
to go inside it (a closed group springs open if you hover on it). To take a layer **out of
a group**, drop it above or below the group, or under the group's last row with the
pointer moved left over the indent — each indent to the left is one level out. Dropping
in the space under the last row sends the layers to the bottom of the stack. Dragging a
selected row carries the whole selection.

The gear button opens **Layers panel options**: thumbnail size (none, small, medium,
large), whether a thumbnail shows just the layer or the layer on the whole label, what is
behind its transparent parts (checkerboard, white, black or a colour of your own), and
whether blend mode and opacity show on every row. They are kept with the workspace.

## Panels: docked, floating, icons or tabs — and workspaces

Every panel (Layers, Channels, Properties, Navigator, Info, Paths, History, Character, Fonts, Brush
settings, Print run, Generative AI) can live in four ways, and a drag of its **title bar**
moves it between them:

- **Docked** in the column at either side of the canvas. Drop a panel on a dock to join
  it — a line shows which panel it lands above — or within a few pixels of a bare edge
  of the editor to start a dock there.
- **Stacked as tabs** with other panels. Drop a panel on another panel's title bar (it
  lights up) to add it as a tab there, left of the tab under the pointer. Click a tab to
  bring it to the front; click the front tab to fold the group. Drag a **tab** to move
  just that panel out; drag the **grip** at the left of the title bar to move the whole
  group — docked, floating or as icons, its tabs stay together. A panel closed from a
  group comes back into it, in front, when it is reopened.
- **Floating** anywhere over the editor. Its edges snap to the editor's edges and to
  other floating panels; drag the bottom-right corner to resize (double-click it to fit
  the contents). Clicking the title folds it to its title bar.
- **As an icon** in a narrow strip between the dock and the canvas. Click the icon to fly
  the panel out over the canvas and again to put it away; drag the icon out to float or
  dock it. The « button at the top of a dock collapses the whole column to icons, and the
  button at the top of the strip opens it out again.

Esc cancels a drag. The same moves are in each panel's ⋯ menu (*Float*, *Dock on the
left/right*, *Collapse to icon*, *Move up/down*, *Separate … from tabs*, *Close*, *Close
tab group*); moves from the menu take the whole tab group along. Closed panels come back
from the **Window** menu.

### Workspaces

A workspace is a saved arrangement: which panels are open, where each one is, which are
stacked as tabs, how wide the docks are and which bars show. Tool settings, preferences
and designs are not part of it. Switch from the **workspace button** in the menu bar (it
shows the one in use) or **Window ▸ Workspace**:

- **Essentials** — the everyday arrangement the editor starts with.
- **Retouching** — the whole left side for the canvas; navigator, layers/paths/history
  (as tabs) and brush settings on the right.
- **Layout** — layers and paths on the left; properties, character/fonts and the print
  run on the right.
- **Typography** — the Character panel and fonts up front, with layers and properties.

Move panels about and the button shows a dot: the workspace has changed since it was
picked. **Reset “…”** puts it back; **New workspace…** saves what is on screen under a
name (saving under an existing saved name replaces it); **Save changes to “…”** updates
the saved workspace in use; **Manage workspaces…** renames and deletes them. The
built-in ones can't be overwritten — save under a new name instead.

The editor always reopens exactly as it was left — the workspace in use, and any changes
made to it since. *Window ▸ Appearance & workspace ▸ Workspace ▸ Reset workspace* puts
the layout back to the start; saved workspaces, the appearance and saved themes are kept.

## Appearance & themes

**Appearance** in the top bar (or *Window ▸ Appearance & workspace…*) sets how the editor
looks. Every setting applies as it is changed, with no reload — the dialog leaves the
editor behind it undimmed so the change is seen on the real thing — and the look is
kept in this browser across sessions. Only the editor is themed: the label keeps its own
colours, as it prints.

**Theme tab**

- **Mode**: Dark, Light or **High contrast** — white on black with every edge drawn, no
  faint greys, and a heavy focus ring. The ☀ / ☾ button in the bar flips light and dark.
- **Accent colour**: six presets or a colour of your own. A colour too faint to see
  against the panels is flagged; in High contrast it is lightened until it is clear
  (4.5 : 1 against black) rather than left unreadable.
- **Density**: *Comfortable*, or *Compact* — the same text in less room, so more of the
  panels and the canvas fit on screen.
- **Corner radius**: 0–16 px, for controls, panels and dialogs.
- **Canvas — background behind the label**: the theme's own colour, a **shade** of grey
  from black to white (a slider, with Black / Dark grey / Mid grey / Light grey / White
  one click away), or a checkerboard.
- **Themes**: *Dark*, *Light* and *High contrast* are built in. **Save as new theme…**
  keeps the whole look — everything on this tab and the Components tab — under a name;
  click a theme to switch to it. A theme that has been changed since it was picked says
  *(changed)*: **Save changes** keeps the change in a saved theme, **Revert changes** puts
  it back, and saved themes can be renamed and deleted. Deleting one leaves the editor
  looking as it does. Themes are also in *Window ▸ Theme*.

**Components tab** — how the standard controls are drawn everywhere, each with a live
sample beside its settings:

| Component | Settings |
| --- | --- |
| **Buttons** | Main button *Solid / Soft / Outline*; shape *Corner radius / Pill* |
| **Text fields & dropdowns** | *Filled / Outline / Underline* |
| **Checkboxes & radio buttons** | Size *Small / Medium / Large*; checkbox shape *Square / Rounded / Circle*; chosen radio button *Filled / Dot* |
| **Switches** | *Pill / Square* |
| **Sliders** | Handle *Round / Square / Bar*; track *Thin / Thick* |
| **Menus & chosen options** | Highlight *Solid / Soft* (the row under the pointer; the chosen option of a segmented control) |
| **Keyboard focus** | Ring *Thin / Medium / Thick* |

Checkboxes and radio buttons are now drawn by the editor in the accent colour, rather
than by the browser in its own blue. The **Workspace tab** holds the layout settings,
panels and bars, keyboard shortcuts and *Reset workspace*.

The corner and canvas-backdrop settings from earlier versions are carried over the first
time this version opens.

## Languages

The editor is in **English** and **German (Deutsch)**. Every piece of text it shows — menus,
panels, dialogs, tooltips, notices, errors, the names of tools, filters and blend modes —
comes from a message catalogue, so another language is a translation file, not a change to
the code.

- **Choosing**: *Appearance ▸ Language* (a tab of Appearance & workspace), or
  *Window ▸ Language*, where each language is listed under its own name. The change is
  immediate: nothing reloads, open dialogs stay open, the undo history and the selection
  are untouched. *Automatic* follows the browser's language (German where the browser is
  set to German, English otherwise) and is the default; a choice is kept in this browser.
- **Numbers** are written as the language writes them: `12.5 mm` in English, `12,5 mm` in
  German. Number fields show the same and take **either** decimal mark — in German `12,5`
  and `12.5` are both twelve and a half (and `1.234` is one thousand two hundred and
  thirty-four, as a German spreadsheet reads it). Counts use the language's plural forms
  ("1 label", "3 labels"; "1 Etikett", "3 Etiketten").
- **Dates and times** follow the language too ("8 Dec, 14:32" / "8. Dez., 14:32"), in the
  regional form the browser asks for where it has one (`de-AT`, `de-CH`, `en-US`).
- **Keyboard shortcuts** are shown as the keys are labelled ("Strg+Umschalt+Z", "Entf").
- **Your designs are not translated.** Layer names and the text on a label stay as written.
  A new layer, a preset or a template is named in the language in use when it is made, and
  from then on the name is the design's. The same goes for the steps already in the
  History panel and for recorded actions' names.

What stays in English: messages that come from the local AI server (`ai-server/`), which
has no catalogue of its own; the rare error raised inside a background worker; and "OK".

### For developers: adding text, adding a language

```
src/i18n/locales/en.json   the catalogue: every message, by key (the original)
src/i18n/locales/de.json   a translation: the same keys
```

- Text is never written into a component. `tr("exportDialog.quality")` looks a message up in
  the language on screen; `tr("exportDialog.onePdfOfPages", { pages })` fills in values.
  Keys are typed from `en.json`, so a wrong key is a compile error.
- Messages are ICU MessageFormat: `{name}` for a value, `{count, plural, one {…} other {…}}`
  for a plural, `{kind, select, layer {…} other {…}}` for a choice. Each variant is a whole
  phrase — a sentence is never glued together from words chosen in code, because another
  language may order or inflect them differently. `trRich` is for a message with markup in it
  (`<strong>…</strong>`), which a translation may move.
- Numbers and dates go through `src/i18n/format.ts` (`numberText`, `fixed`, `parseNumber`,
  `formatDate`, `formatTime`); a number passed to `tr` as a value is written with the
  locale's decimal mark by itself.
- A table of labels a module keeps as a constant must read its messages when shown, not when
  the module loads: a getter (`get label() { return tr("…"); }`) or `perLocale(() => […])`.
- `npm run i18n:extract` moves any hardcoded text it finds into the catalogue (it reads the
  source as TypeScript does: JSX text, the attributes and properties that carry text,
  notices, sentences; interleaved values become placeholders and hand-made plurals become
  plural messages). `npm run i18n:check` — part of `npm run ci` — fails if any is left, or if a
  catalogue has a key the code doesn't use or lacks one it does.
- The tests hold the rest: every translation must have every key and fill in exactly the
  values its original does (`src/i18n/catalog.test.ts`); and under a **pseudo-locale**, in
  which every message is marked ⟦like this⟧, the editor, every menu, every dialog the menus
  open, every panel and every tool's options are swept for text that isn't marked
  (`src/App.i18n.sweep.test.tsx`) — text that never went through the catalogue, or was read
  from it once and kept.
- **A new language**: copy `en.json` to `<code>.json` and translate the values; add it to
  `LOCALES` in `src/i18n/locales.ts` and to the loaders in `src/i18n/index.ts`, and to
  `translations` in `catalog.test.ts`. A language with more plural forms than English (Polish,
  Arabic) simply spells out more variants (`few`, `many`); the editor asks the language's own
  rules which one applies.

## Info panel

*Window ▸ Info* or **F8**; it starts as a tab behind the Navigator and docks, floats, folds
to an icon or stacks as a tab like every other panel.

- **Two colour readouts** for the pixel under the pointer. Click a readout's eyedropper to
  choose what it says: Actual Colour, Proof Colour, Grayscale, RGB, Web (hex), HSB, CMYK,
  Lab or Total Ink. CMYK and Total Ink are separated for the print condition chosen in
  *View ▸ Proof Setup…*; a red **!** beside the values marks a colour that won't print.
- **Pointer X / Y**, in the document's ruler unit or — from the crosshair — millimetres,
  centimetres, inches, points or pixels (at the document's resolution).
- **W / H** of what is being dragged out (a marquee, a new layer, a measurement), else of
  the pixel selection, else of the selected layers.
- **While dragging**, the second readout gives way to the drag's own numbers, as in
  Photoshop: ΔX, ΔY, angle and distance while layers move; angle and length for a
  measurement or a gradient; scale, angle and skew during Free Transform.
- **Measure**: the picked measurement (else the last one made) — where it starts, W, H,
  angle and length, or both lengths and the angle between them for a protractor — updated
  live while it is drawn. Count markers are totalled here too.
- **Layer**: the selected layer's name, position, size, kind, rotation, opacity, blend mode,
  pixel size and effective resolution (pictures and pixel layers), font (type layers) and
  whether it is hidden, masked, linked or flipped; several layers give their count and
  combined bounds.
- **Document** status and a **hint** for the tool in hand. The gear (*Info panel options*)
  chooses the readouts, the units and which sections and status lines show: dimensions,
  profile, flattened size and layer count, zoom, current tool.

The numbers that follow the pointer are kept outside the editor's state, so moving the
mouse redraws only those few numbers. The label's pixels are read only while the pointer
is over the canvas, a moment after edits pause.

## Getting around: Navigator, zoom and Fit on screen

- **Navigator panel** (*Window ▸ Navigator*, or *View ▸ Navigator*; open by default at the
  top of the right dock). It shows the whole label in miniature with a red frame around the
  part the work area is showing. **Drag the frame to pan**; click anywhere else on the
  thumbnail to bring the view there (and keep dragging). With the thumbnail focused the
  arrow keys nudge the view. Beneath it are a typeable percentage, a **zoom slider**
  (10–800 %, logarithmic, so every bit of travel zooms by the same factor), − / + and
  **Fit**. The thumbnail redraws a moment after edits pause, so it never slows a drag.
- **Status bar.** The zoom at the right is a field: click it, type a percentage (`150`,
  `62.5%`) and press Enter. Esc puts the old value back, ↑ ↓ step through the zoom levels,
  out-of-range values clamp to 10–800 %. − / + step, and **Fit** lights while the label is
  following the window.
- **Fit on screen** — *View ▸ Fit on screen*, **Ctrl/⌘+0** or plain **0** — shows the whole
  label as large as the work area allows and keeps it fitted as the window changes.
  *View ▸ Zoom to* has 25, 50, 100, 200 and 400 %; **Ctrl/⌘+1** is 100 %.
- **Zoom tool (Z).** Its options bar has the same typeable percentage, **Fit screen**, and
  one-click 25 / 50 / 100 / 200 / 400 % buttons (the Hand tool shows them too).
- Zooming from a menu, a key, a field or the slider keeps the **middle of the view** where
  it is; Alt+scroll, pinch and Zoom-tool clicks zoom about the pointer.

## Small screens & distraction-free

- **Options bar.** When a tool's options don't fit one row they **wrap** onto more rows
  (the default), so Free Transform's *Apply*, the warp styles and every other control stay
  on screen. Or have them **scroll** in one row instead: the mouse wheel scrolls it
  sideways, and ‹ › buttons appear at whichever end has more. Right-click the bar's
  background, or *Window ▸ Layout ▸ Tool options that don't fit*.
- **Tool strip.** Dock it on the **left or right** edge: right-click its background, or
  *Window ▸ Layout ▸ Tools*. In a short window it scrolls (wheel), so the colour swatches at
  its foot are always reachable.
- **Narrow windows.** When the docks would leave the canvas under 480 px, they **fold to
  their icon strips** — the wider dock first, then the other — and panels open from the
  icons as flyouts. Widen the window and the docks are back as they were; your saved layout
  is never changed. Turn this off with *Window ▸ Layout ▸ Fold docks in narrow windows*.
- **Distraction-free mode (F).** Tucks away the menu bar, tool strip, options bar, tabs,
  status bar and every panel, docked or floating, so only the canvas is left. **F** again
  (or *Exit*, at the top edge of the window) brings everything back exactly where it was.
  It is also in *View* and *Window ▸ Layout*. A reload always opens with the menus showing.

The same layout settings are in *Appearance & workspace ▸ Workspace*.

## Move tool & Free Transform

The Move tool's options bar has **Auto-select** (on: a click picks the layer — or,
with *Group*, its whole group — under the pointer; off: clicks never change the
selection, the selected layers stay selected and drag from anywhere, and Ctrl-click
picks a layer), **Show transform controls** (the outline and handles around the
selection) and **Free transform**. Right-click with the Move tool lists every layer
under the pointer, topmost first, so you can pick one buried under others.

**Free Transform** (Ctrl+T — or Ctrl+Alt+T, since most browsers keep Ctrl+T for a new
tab; also Edit ▸ Free Transform) frames the selection whether or not transform
controls are shown:

- Drag a handle to scale (corners keep proportions; Shift frees them, Alt scales from
  the centre), drag outside the frame to rotate (Shift: 15° steps), drag inside to move.
- Ctrl-drag a corner to distort, Ctrl-drag a side to skew, Ctrl+Alt+Shift-drag a
  corner for perspective.
- Right-click for Scale, Rotate, Skew, Distort, Perspective, Warp, Rotate 180° / 90°
  and Flip horizontal / vertical. Warp bends one layer with a 4×4 Bézier mesh or a
  preset (Arc, Arch, Bulge, Flag, Wave, Fish, Rise, Inflate, Squeeze, Twist…).
  Type layers have the presets in Properties too, with distortion sliders (see *Type*).
- The options bar shows X / Y, W / H %, angle and skew to type exact values.
- Enter applies (one undo step), Esc cancels. Edit ▸ Transform ▸ Rotate / Flip apply
  straight away.

Transforms are non-destructive and work on every layer type: flips, `distort` (a
corner quad covering skew, distort and perspective) and `warp` are stored on the layer
and rendered identically on screen, in print and in the pixel compositor
(`src/lib/transform.ts`).

## Content-Aware Scale

*Edit ▸ Content-Aware Scale* (**Ctrl/⌘+Alt+Shift+C**, also on a pixel layer's right-click
menu) scales one pixel layer or picture the way Photoshop's does: drag the frame's handles
and the boring parts — flat colour, background, empty margins — give way while the subject
keeps its shape. It works by taking out (or, to grow, doubling) one-pixel-wide "seams" that
run through the lowest-energy parts of the picture: where nothing much happens, and where
removing pixels creates the fewest new edges.

- **Live preview.** The canvas shows the carved result in the layer's place (its opacity,
  effects and mask still apply) and follows the handles as they move. The seams are found
  in a background worker and kept, so reaching a size again — or shrinking a little further
  — is near-instant.
- **Handles and fields** behave as in Free Transform's scale: corners keep proportions
  (Shift frees them), Alt scales from the centre, drag inside to move. The options bar has
  X / Y, W / H % (with a link to keep them in proportion), and:
  - **Amount** (0–100 %): how much of the change is content-aware; the rest is an ordinary
    resize. 0 % is a plain scale.
  - **Protect**: the current selection or an alpha channel (*Channels* panel). Seams stay
    out of its white wherever they can.
  - **Protect skin tones** (the person icon): seams avoid skin-coloured pixels.
- **Enter applies, Esc cancels.** Applying carves the layer at full resolution in the
  background (with progress in the status bar) and is one undo step. A layer mask is carved
  through the same seams, so it still lines up. A picture becomes a plain picture filling its
  box, its crop and flips baked in; it is carved at what the document's resolution calls for
  (its own pixels if fewer), and anything is capped at 2400 px along the longer side.
- Amount and skin-tone protection are remembered. It works on one layer at a time, and not
  on text, shapes or smart objects (rasterize them first), nor on a distorted or warped
  layer. Other transforms wait until it is applied or cancelled.

Seam carving can only remove what is unimportant. On a picture with little background
(text, say), once the margins are gone the next cheapest places are the gaps between
things — protect what must keep its spacing, or lower the Amount.

## Barcodes & QR codes

The **Barcode tool** (Q) drops a code on the label as a layer of its own: click for the
usual size, or drag to set it. Pick the kind in the options bar — **QR Code**, **Code 128**
or **EAN-13** — or change it later in Properties. Layer ▸ New layer ▸ Barcode or QR code
does the same.

Its **Code** tab in Properties:

- **Value from** — where the code's value comes from:
  - *A value typed here*: a number, text or link.
  - *A layer*: any text or serial-number layer of the design. The code is remade from
    whatever that layer prints — when you edit it, on every label of a numbered run, and
    for every row of a CSV — so it always matches the text beside it. (A serial-number
    layer's prefix, padding and suffix are part of what it prints, and so of the code.)
  - *The serial number* itself, with a prefix, suffix and padding of its own, for a code
    with no number printed next to it.
- **Size** (QR) or **Width / Height**, and the **Quiet zone**: the clear margin on each
  side, in modules (a module is the code's narrowest bar), shown in mm as well. The layer's
  box is the whole symbol, quiet zone included, painted white so the margin is always
  there. Defaults are what each standard asks for: 4 modules for QR, 10 for Code 128, 11
  for EAN-13.
- **Error correction** for QR (L / M / Q / H); **Print the value under the bars** for the
  linear codes (EAN-13 gets its digits in the usual three groups).
- A **status box**: what the code says on the label being previewed, how many modules it
  is and how wide one prints — with a warning, and the size to make it, when a module is
  finer than that kind scans at (0.25 mm QR, 0.19 mm Code 128, 0.264 mm EAN-13), the quiet
  zone is under the standard's, or the bars are under 5 mm tall.

What each kind holds: QR — any text (UTF-8), up to version 40; Code 128 — plain ASCII
letters, digits and punctuation, up to 80 characters, with digit runs packed in pairs;
EAN-13 — 12 digits (the check digit is worked out) or all 13 (it is checked). A value a
kind can't hold is never padded, cut or corrected: the layer shows what is wrong in the
editor and **prints nothing**, and the **Print run** panel says how many labels of the
run are affected and which is the first — a tied code can be fine on label 1 and not on
label 10000.

**Printing.** Codes are drawn as vectors on a grid of whole modules, so the print sheet
sends exact bar edges to the printer at its own resolution; nothing is resampled. One
thing can get in the way: a browser prints anything under a CSS filter as a 300 dpi
picture. In **Grayscale mode** barcodes are therefore drawn outside the grey filter (they
are black on white already) whenever nothing above overlaps them. An **adjustment layer
above** a code, or a **layer style, mask or warp on** it, does make it a picture — it
usually still scans, and Properties and the Print run panel say so and why. Exported
images hold a code as long as a module is about three pixels or more: at 300 dpi the
default sizes are fine; at 150 dpi a dense Code 128 is not.

Duplicating a code together with the layer it is tied to ties the copy to the copied
layer. Deleting the layer a code is tied to leaves the code saying so, until it is tied
to another or given a typed value.

## Crop tool

The Crop tool (C) crops **the canvas** — the label itself — the way Photoshop's does.
Resizing the label in Properties never has to stand in for it.

- **The box.** It starts round the whole label (or round the selection, if there is
  one). Drag a handle, drag out a new box, or drag inside a box to slide it; Alt resizes
  about the centre. The size shows under the box and in the options bar.
  **Enter** (or a double-click inside, or *Apply*) crops; **Esc** (or *Reset*) puts the box
  back. Switching tools drops an unapplied crop — it is never applied by accident.
- **Ratio.** Free, Original ratio, 1 : 1, 4 : 5, 5 : 7, 2 : 3, 3 : 4, 16 : 9 or a Custom
  W : H, with a button to turn the ratio on its side. A locked box keeps its shape from
  every handle.
- **Rule of thirds** shows inside the box while it is being dragged.
- **Straighten.** Press *Straighten* (or hold Ctrl) and draw a line along something that
  should be level or upright. The picture turns to match and the box re-fits to the largest
  crop that shows no empty corner; the *Angle* field sets the turn exactly (0 undoes it).
- **Delete cropped pixels** — off by default.
  - *Off:* nothing is deleted. Layers keep whatever hangs over the new edges, hidden. Pick
    the Crop tool again and it is all shown, dimmed, with the box free to grow back over it;
    **Image ▸ Reveal all** grows the label to everything in one step.
  - *On:* pixel layers and image layers are cut down to the crop (a layer wholly outside is
    emptied, or — a picture — removed). Type, shapes and smart objects are not pixels and
    stay whole. A warped or distorted layer can't be cut and is left whole, with a note.
- **Rulers and guides.** The box's edges snap to guides (when View ▸ Snap to guides is on
  and guides are showing), to the label's own edges and to the grid when Snap is on. After
  a crop the guides, saved paths, alpha channels and the selection have all moved with the
  picture, and the rulers measure from the new corner. Guides stay level through a
  straighten. Measurements, count markers, notes and animation frames move with it too.
- A crop is one undo step, and it does not move linked layers on other designs.

To crop **one image layer** instead (its own, always-reversible crop), select it and use
*Crop this image* in the Crop tool's options, the Crop button in Properties, or
Image ▸ Crop image layer.

## Image Size & Canvas Size

A label is physical: its print size is stored in millimetres, and its **resolution** (pixels
per inch; 300 unless set) says how many pixels that is. Its pixel dimensions are never
stored; they are always

    pixels = round(print size in inches × resolution)

which is exactly what **Export** writes at that DPI, so what the dialogs say is what you get.
A design given a resolution exports at it to begin with, and new pixel layers are made at it.

**Image ▸ Image Size…** (Ctrl+Alt+I) shows the **pixel dimensions** and the **print size and
resolution** side by side. Print sizes take mm, cm, inches or points; resolution pixels/inch
or pixels/cm; pixels may be typed as a percentage. The chain button keeps width and height
in proportion.

- **Resample on:** the pixel count may change. A new **resolution** keeps the print size and
  gives pixel layers more (or fewer) pixels. A new **print size** keeps the resolution. New
  **pixels** keep the resolution and move the print size, snapped to whole pixels.
- **Resample off:** the pixels stay exactly as they are, so print size and resolution trade
  against each other: 1181 px across is 100 mm at 300 ppi, or 50 mm at 600. Width and height
  are always linked, and the pixel fields become a fixed readout. Turning Resample off puts
  the original pixels back at the print width chosen, as Photoshop does.
- **Resample method:**

  | Method | Filter | For |
  |---|---|---|
  | Automatic | Preserve details enlarging, Bicubic sharper reducing | Most work |
  | Preserve details (enlargement) | Lanczos, 3 lobes | The most detail; a faint halo can show beside hard edges |
  | Bicubic smoother (enlargement) | Mitchell–Netravali (B = C = ⅓) | Smooth enlargements with no halo |
  | Bicubic sharper (reduction) | Keys cubic, a = −0.75 | Crisp reductions; fine lines and small type stay legible |
  | Bicubic (smooth gradients) | Catmull-Rom (Keys, a = −0.5) | A balanced all-rounder |
  | Bilinear | Triangle | Simple and soft |
  | Nearest neighbour (hard edges) | Copies whole pixels | Pixel art and hard-edged graphics |

  Reducing, every filter except nearest neighbour is widened to cover each output pixel's
  whole footprint, so fine patterns average out rather than alias into moiré. Colours are
  mixed premultiplied by alpha, so soft edges against transparency keep their colour.
- **What changes.** A new print size scales the whole design: every layer's place and box
  (rotated, flipped and distorted layers exactly), type size, tracking and paragraph spacing,
  borders and corner radii, effects, guides, slices, saved paths, alpha channels, the
  selection, annotations and animation frames. **Scale styles** (on by default) scales layer
  styles too: shadow and glow sizes and distances, strokes, bevels, pattern tiles.
  Resampling gives **pixel layers and layer masks** their new pixel count with the chosen
  filter, in the background workers. **Placed pictures and smart objects** keep their own
  pixels: they are drawn from their originals at whatever resolution the label is printed,
  so shrinking them would only lose detail.
- Pixel layers hold at most 4000 px a side; the dialog warns, by name, of any that would stop
  short and at what resolution. It also warns when the result is more than a browser can
  export in one picture, and that enlarging adds pixels, not detail.
- Not scaled: smart filter settings, which are in document pixels (1/300 inch), as Photoshop
  leaves a smart filter's radius alone. Stretching width and height by different amounts
  stretches boxes along each axis; lengths with no direction (type size, stroke width) take
  the geometric mean, so a stretched label's type doesn't distort.
- One undo step; linked layers on other designs don't move.

**Image ▸ Canvas Size…** (Ctrl+Alt+C) changes the working area and leaves the artwork at its
size. Type the new width and height (mm, cm, inches, points, pixels at the label's resolution,
or percent), or turn on **Relative** to type how much to add (negative to take away). The
**anchor** grid says which part stays put; its arrows show which way the label grows or is
cut. New area shows the label's background colour. Shrinking offers **Delete cropped
pixels**, off by default, as the Crop tool: off, what falls outside is only hidden and comes
back if the label grows again. Layers, guides, slices, paths, alpha channels, the selection,
annotations and animation frames all keep their place on the artwork.

## Measure, Count & Note: the working overlay

Three tools share one slot at the foot of the tool strip (**I**; Shift+I cycles, right-click
picks). What they make is a working overlay: saved with the design and undoable, but not
layers and not part of the label.

- **Measure.** Drag a line: its length and angle show beside it and in the options bar
  (L, Angle, W, H) in the design's unit. Angles read from the horizontal, anticlockwise
  positive. Shift keeps the line on 45° steps. **Alt-drag off either end** to pull out a
  second line; the options bar then reads both lengths and the angle between them. Drag an
  end or the line to adjust; **Delete** removes the picked measurement.
- **Count.** Each click drops a numbered marker; the tally is in the options bar. Drag a
  marker to move it. **Alt-click** a marker (or right-click ▸ Remove marker, or pick it and
  press Delete) to take it off — the rest renumber, so the last number is always the
  count. *Clear* starts again.
- **Note.** Click to pin a note and type; Esc, *Done* or a click elsewhere keeps it. Click a
  pin to read or edit it (the Move tool opens pins too), drag it to move it. A note left
  empty is removed.
- **Rulers and guides.** Annotations sit in the same millimetres as the rulers. A
  measurement's ends snap to guides and to the label's edges and centre (View ▸ Snap to
  guides, with guides showing), then to the grid when Snap is on; hold Ctrl/⌘ for none.
- **View ▸ Annotations** hides and shows the overlay; **View ▸ Clear annotations** empties
  one kind or all of it.
- **Never on paper by accident.** Print and Export leave annotations out. To include them,
  ask each time: **File ▸ Print with annotations…** prints that one run with them over
  every label, and the Export dialog has *Include annotations* (composite and print sheet),
  which is off again the next time it opens. Notes are written out beside their pins.

## Selections

A selection is a soft (anti-aliased, featherable) pixel mask over the whole label,
shown with marching ants. Shift adds, Alt subtracts, Shift+Alt intersects — or pick
the mode in the options bar.

| Tool | Key | Needs the AI server? |
|---|---|---|
| Rectangular / elliptical marquee | M (Shift+M cycles) | no |
| Lasso / polygonal lasso | L (Shift+L) | no |
| Object selection — click an object, or drag a box | W | yes (SAM; GrabCut fallback) |
| Quick selection — paint over an area | W (Shift+W) | no (AI assist uses SAM when available) |
| Magic wand — tolerance, contiguous, sample all layers | W (Shift+W) | no |

**Select menu**: All, Deselect, Reselect, Inverse; **Subject**, **Background**,
**Sky** and **Objects by description…** (AI); **Select and Mask…**; Modify ▸
Border / Smooth / Expand / Contract / Feather (in mm); load a selection from a
layer's pixels or mask; **Save Selection…** and **Load Selection** keep selections as
named alpha channels (see the Channels panel).

**Select and Mask** (Ctrl+Alt+R) previews the result as an overlay, on black/white,
as a black-and-white mask or as ants. It offers an edge-detection radius with a
fine-detail (hair) mode — a guided filter that runs in the browser — smooth,
feather, contrast and shift edge. **Refine hair** uses the server's matting model
(BiRefNet-matting) when installed. Output goes to a selection, a layer mask or a
new masked layer.

**Quick Mask** (**Shift+Q**, the button under the colour swatches, *Quick Mask* in the
task bar, or **Select ▸ Edit in Quick Mask mode**) is for touching up a rough selection
by hand. The selection turns into a translucent red film over the label and the Brush is
picked, with white and black as its colours: paint **white to add** to the selection and
**black to take away** (**X** swaps them; a grey, or a soft brush, selects partly). The
Eraser, Gradient and Paint Bucket work on it too, and with nothing selected you start
from an empty mask. Press Shift+Q again, or **Done**, and the film is the selection once
more, with the tool and colours you had before. In the task bar, **Red: selection /
masked** chooses whether the film lies over what is selected or — as in Photoshop — over
what is not, and **Invert** turns the mask over. Every stroke is an undo step, and so are
entering and leaving. The mask is a temporary channel called *Quick Mask* in the Channels
panel; a design saved in the mode reopens in it. (Photoshop's key, **Q**, is the Barcode
tool here; either can be changed under Appearance ▸ Workspace ▸ Keyboard shortcuts.)

**Select Subject** and **Remove Background** always work. With the AI server running
they use its segmentation model (BiRefNet). Without it they use a built-in finder that
runs in the browser: it takes the colours along the picture's edge as background and
selects what differs from them, so it suits a subject on a fairly plain backdrop, not a
busy scene. With a picture layer selected it looks at that picture alone. Select Subject
gives an ordinary selection — add to it or cut from it with any selection tool, or open
Select and Mask. Remove Background hides the rest with a layer mask rather than erasing
it, so painting on the mask brings pixels back or hides more.

### Select ▸ Color Range…

Selects every pixel of the colours you pick — with a soft edge, unlike the magic wand —
or a family of colours or a range of tones. It opens as a panel over the canvas, so the
canvas stays clickable; whatever tool is active, clicking the canvas picks a colour.

- **Picking.** Click the canvas (or the panel's preview) to pick a colour; drag to follow
  the pointer. **Shift-click** adds a colour, **Alt-click** takes one out (the cursor shows
  + or −); drag with either to collect several. The panel's three eyedroppers do the same
  with a plain click. *Sample size* averages a 3×3 to 31×31 square, so noise in a photo
  doesn't decide the colour. Every picked colour shows as a chip; click one to remove it.
- **Tolerance** (0–100) is how different a colour may be and still be selected outright;
  **Fuzziness** (0–200) is how far beyond that the selection fades out. Both are colour
  distances in CIE L\*a\*b\*, which follows what eyes see: about 2 is the smallest
  difference most people notice. Taking a colour out removes everything within the same
  tolerance and fuzziness of it.
- **Localized color clusters** selects a colour only near where it was picked, fading out
  over *Range* (% of the label's diagonal): pick the red in one corner without the red in
  another.
- **Select** also offers *Reds, Yellows, Greens, Cyans, Blues, Magentas* (by hue, more
  strongly the more colourful — greys are left out; orange counts partly as red),
  *Highlights, Midtones, Shadows* (by brightness, with their two levels and Fuzziness) and
  *Skin tones*. Clicking the canvas switches back to sampled colours.
- **Invert** selects everything else.
- **Preview.** The thumbnail shows the result as a mask (white is selected) or the picture,
  with how much of the label is selected. On the canvas: *Quick Mask* (the unselected part
  tinted), *Grayscale*, *Black* or *White matte* (with opacity), or *None* (marching ants).
  It updates with every click and slider move.
- **With a selection already there**, choose *New, Add, Subtract* or *Intersect*; the
  preview shows the combined result.
- **OK** (or Enter) makes it the selection, as one undo step; **Cancel** (or Esc) leaves the
  selection as it was. Transparent pixels have no colour: they are never selected (and
  always are when inverted). It reads every layer, or only the selected pixel layer when
  *Sample all layers* is off in the selection tools' options.
- It is recorded in actions like any command, so an action — and a batch — can select by
  colour on every picture.
## Type: the Character panel & type on a path

**Window ▸ Character** (or *Character…* in the Type tool's options bar) holds every
character and paragraph setting in one panel. It edits all the selected text and
serial-number layers at once, as one undo step; with none selected it sets how the Type
tool styles the next text you place. The Properties panel's Character and Paragraph tabs
show the same controls.

- **Character**: character style, font, weight, size, line height, tracking (letter
  spacing), bold, italic, underline, strikethrough, all caps, small caps, colour, baseline
  shift, capitalisation, and language (what the words are hyphenated by).
- **Paragraph**: paragraph style; alignment — left, centre, right, and justified with the
  last line left, centred or right, or every line justified; vertical align (box text);
  left and right indent, first-line indent (negative hangs it), space before and after.
  Once an indent, spacing or tab stop is set, every line break starts a paragraph of its
  own.
- **Justification**: word spacing, as a percentage of the font's own word space (100 % is
  as designed). Justified lines stretch from there.
- **Hyphenation** (paragraph text): breaks words at the end of a line by the rules of the
  layer's language — English (US or UK), German, French, Spanish or Dutch — for words of at
  least *n* letters, with at least so many letters before and after the hyphen, and
  capitalised words left whole if you like. The breaks are TeX's (the `hyphen` package's
  patterns), worked out by the editor rather than the browser, so they fall in the same
  places on the canvas, in pictures, in separations and in a vector or PDF/X-4 export,
  where each broken line ends in a real hyphen. The words you typed are never changed. A
  language's patterns are fetched the first time it is used; prints and exports wait for
  them.
- **Tab stops**: click the ruler to set a stop, drag it to move it; give it a position (pt
  from the left of the box), what lines up on it — the text's start (left), middle
  (centre), end (right) or decimal point (decimal, on any character you choose) — and a
  leader to fill the space before it (dots, middle dots, hyphens, a rule, or any one or two
  characters). *Repeat* copies a stop across the box at the same spacing. Past the last
  stop, tabs fall every half inch. With tab stops set, **Tab** types a tab in the Content
  field (Shift+Tab leaves it). A paragraph with tabs is set on one line. Leaders stand on a
  grid from the box's edge, so they line up down a column; in a vector or PDF/X-4 export
  each column and each leader is a run of type of its own, exactly where it was drawn.
  (Without tab stops, tabs are the browser's own, as before.)

Settings apply to the whole layer; there is no per-word styling. Settings a layer doesn't
use aren't saved with it, so layers from before the panel load and draw as they did.

### Character and paragraph styles

**Window ▸ Styles** — a tab beside Character — holds the document's **paragraph styles**
and **character styles**: typography defined once and applied to any text or serial-number
layer. Change a style and every layer in it changes.

- **Making one**: select a type layer set as you like it and press **+** in the Styles
  panel (or choose *New style from this layer…* in the Character or Paragraph style
  menu). A paragraph style takes all of the layer's settings; a character style takes those
  that differ from its paragraph style. Its options open to name it.
- **Applying**: click a style in the panel, or pick it in the Character or Paragraph style
  menu (Window ▸ Character, and Properties ▸ Character / Paragraph). The settings the
  style defines replace the layer's own. *[None]* takes a layer out of a style and leaves
  it looking as it is.
- **A character style is laid over the paragraph style**: a "Body" paragraph style with an
  "Allergen" character style (bold, brown) on the layers that need it.
- **Changing a style** (double-click it, or the options button): a dialog with the
  Character and Paragraph controls, a preview, and **Based on** for paragraph styles —
  what a style doesn't set, it takes from the one it is based on, and changes when that
  one does. A style defines only the settings listed under *Settings this style defines*;
  take one out and the layer (or the parent style) decides it. **OK changes every layer in
  the style** — on every artboard of the document — in one undo step.
- **Overrides**: change a setting on a styled layer and the layer keeps it, even when the
  style changes; a **+** beside the style's name says so. *Clear overrides* puts the
  layer back to what its styles define; *Redefine style from layer* makes the style match
  the layer instead (and so every other layer in it).
- **Deleting** a style leaves its layers looking exactly as they did. Styles based on it
  take what it defined and are based on what it was based on.
- The count beside each style is how many layers use it (a paragraph style counts the
  layers of styles based on it); click it to select them. The styles are saved with the
  document, shared by its artboards, and copied to a new artboard. Style changes can't be
  recorded into an action.

### Glyphs

**Window ▸ Glyphs** shows characters a keyboard doesn't type, in the selected layer's font:
quotes, dashes and punctuation; spaces and breaks (no-break, thin, hair, en and em spaces,
the discretionary hyphen, tab); symbols (℮, ©, ®, ™, °, ♻, ⚠, ❄, ✓ …); maths, fractions,
superscript and subscript figures; currency; arrows; shapes; Latin accented letters; Latin
Extended-A; Greek; and the ones you used last. Search by name ("em dash", "estimated"),
by code (U+00BD) or by the character itself.

- **Click a glyph to put it into the selected text layer** where the cursor was in its
  Content field (replacing what was selected there), or at the end if the field wasn't
  used; with no text layer selected the glyph is copied instead.
- A font **uploaded to the design** adds an *Entire font* set — every character it has —
  and greys out what it lacks: such a character is drawn in a fallback font, and a PDF/X-4
  export has to embed that layer as a picture.

**Warp** bends a text or serial-number layer and leaves it type. Select the layer and open
*Properties ▸ Text ▸ Warp* (*Warp…* in the Type tool's options bar, or *Warp Text…* on the
layer's right-click menu; a serial number has it under *Numbering*).

- **Style**: None, Arc, Arc Lower, Arc Upper, Arch, Bulge, Flag, Wave, Fish, Rise, Inflate,
  Squeeze, Twist. Choosing one starts it at a bend of 50.
- **Bend** (−100 … 100) is how far it goes, and which way. **Horizontal distortion** makes
  one side taller and the other shorter; **Vertical distortion** makes the top or the bottom
  wider. **Direction** runs the style across the type or down it.
- Every change is drawn as the slider moves.
- **The type stays editable.** Change the words, the font, the size or the colour at any
  time and the warp stays. An Arc is part of a circle and an Arch follows the same curve,
  so when the words get longer or shorter the warp is made again for the new box — a
  quarter turn stays a quarter turn — rather than stretched.
- **It is drawn as type**, not as a picture of type: the layer is shown through a fine
  mesh, each cell holding the real text, so the letters are sharp at any zoom and print
  as text. (Shapes, pictures and barcodes are still warped through a filter, and a vector
  export still embeds a warped layer as a picture of that layer, as before.)
- Free Transform's Warp mode shows the same warp; drag its mesh there and it becomes a
  *Custom* warp, which the Warp controls show as such and a style replaces.

**Type on a path**: with a path showing (drawn with the Pen, picked in the Paths panel, or
the outline of the selected shape layer), click it with the Type tool and the text runs
along it. The pointer changes to an I-beam on a curve when a click will do that — within
12 px of the path. *Set Type on Path* in the Paths panel's right-click menu does the same.

- **Round a closed shape** (a circle, a badge) the type stands on the **outside**, is
  anchored **where you clicked** whatever its alignment, and runs on past the point where
  the path began, all the way round. *Flip to the other side* puts it inside, in the same
  place.
- When the words are longer than the path has room for, the rest is not drawn and
  Properties says so.

- The layer takes its **own copy** of the path, as Photoshop does; the path you clicked
  stays in the Paths panel unchanged. Select the layer and its path appears there as
  *Type Path*.
- Reshape that path with Direct Selection, Path Selection or the Pen tools and the type
  **reflows as you drag**. Moving, rotating and transforming the layer carries the path
  along; resizing it scales the type.
- Left-aligned type starts where you clicked; centred type sits on the middle of the path
  and right-aligned type ends at its end. **Position on path** (Properties ▸ Text, or the
  Character panel) moves it, **Flip to the other side** runs it back along the other side,
  and baseline shift lifts it off the path.
- It is one line: line breaks read as spaces, and type that runs past the end of the path
  is not drawn. **Release from path** turns it back into ordinary point text.

## Layer masks

Any layer can have a mask: white reveals, black hides, greys blend. It is
non-destructive and prints exactly as shown.

- Layer ▸ Layer mask ▸ Reveal all / Hide all / Reveal selection / Hide selection,
  or the mask button in the Layers panel (uses the selection if there is one).
- Click the mask thumbnail to paint on it with the brush (foreground colour as a
  grey). Shift-click turns it off, Ctrl-click loads it as a selection, and
  right-click gives invert, apply (pixel layers), load and delete.
- Delete with a selection active hides those pixels via the mask (or clears them on
  a pixel layer) — it never deletes the layer. Ctrl+J copies the selected pixels to
  a new masked layer.

## Channels panel

A tab beside Layers (Window ▸ Channels). It lists the composite (**RGB**), the **Red**,
**Green** and **Blue** channels, and the design's **alpha channels** — selections saved
under a name.

- **Eyes** decide what the canvas shows. Hide two colour channels and the third shows
  alone, as a grey picture; two together show in their colours. Alt-click an eye to show
  that channel alone; the RGB eye brings all three back. The view changes nothing in the
  design and never prints or exports.
- **Click a row** to see that channel alone *and* send edits to it (Shift-click adds a
  second colour channel). With Red alone targeted, the brush, eraser, fills, the paint
  bucket, stroked paths, the Clone Stamp and Spot Healing change only the red of a pixel
  layer — colours go in as their grey, and the eraser empties the channel. Click **RGB** to
  paint in full colour again.
- **Save selection as a channel** (footer, or Select ▸ Save Selection…) keeps the
  selection as a named alpha channel: white is selected, black is not. It is saved with the
  project and every change to it is an undo step.
- **Load a channel as a selection** with the footer button, Ctrl-click on its thumbnail
  (Shift adds, Alt subtracts, both intersect), or Select ▸ Load Selection. Colour channels
  load too: their light parts become the selection.
- **Alpha channels are pictures**: click one and paint on it with white, black or greys
  (or fill it, or stroke a path on it) to reshape the selection it holds. With the RGB eye
  on as well, it shows as a red film over what it leaves unselected.
- Right-click a row to duplicate it (any channel becomes a new alpha channel), rename or
  delete; double-click an alpha channel's name to rename in place.

A Grayscale design has one colour channel, **Gray**. Filters, adjustments and Delete act
on all colour channels whatever is targeted.

## Retouching: Clone Stamp & Spot Healing Brush

Both paint with the **brush engine**: Size, Hardness, Opacity, Flow, spacing, smoothing,
airbrush, pressure and the shape dynamics of *Brush settings* all apply (`[` `]` size,
Shift+`[` `]` hardness; Shift-click draws a straight line from the last stroke). They work
on the **selected pixel layer** (rasterize other layers first, Layer ▸ Rasterize) or, when
its mask thumbnail is targeted, on its **layer mask** in greys. A layer's mask keeps hiding
what it hides, while painting too, and a pixel selection limits the strokes to it.

| Tool | Key | Options |
|---|---|---|
| **Clone stamp** | S | Mode (every blend mode), Opacity, Flow, **Aligned**, **Sample** (Current layer, Current & below, All layers), **Ignore adjustment layers**, and **Clone source**: W/H scale (linked or not), angle, flip horizontal/vertical, and the overlay (show, opacity, clipped to the brush, auto-hide while painting, invert) |
| **Spot healing brush** | J (Shift+J cycles to Remove) | Mode (Normal, Replace, Multiply, Screen, Darken, Lighten, Color, Luminosity), **Type** (Content-aware, Create texture, Proximity match), **Sample all layers**, **Diffusion** (1–7), Opacity, Flow |

- **Clone stamp**: Alt-click sets the source (the cursor becomes a target while Alt is
  held), then paint. A crosshair shows where the brush is sampling, and the overlay
  previews the source under the brush. With **Aligned** the offset between source and
  brush carries over from one stroke to the next; without it, every stroke starts again
  from the source point. Sampling *All layers* onto an empty layer above the picture keeps
  the retouch on its own layer.
- **Spot healing brush**: paint over a blemish; when the stroke ends the area is rebuilt
  from its surroundings and **healed in**: the difference between picture and patch at the
  edge of the stroke is spread smoothly across it (a Poisson-style membrane), so the patch
  keeps its texture and takes on the surrounding tone. *Content-aware* uses the same patch
  synthesis as Edit ▸ Fill; *Create texture* weaves blocks from around the spot; *Proximity
  match* copies the nearby patch whose surroundings fit best. Low **Diffusion** keeps grain
  and fine detail, high smooths it (skin); **Replace** keeps all the grain whatever the
  Diffusion. With **Sample all layers** and no pixel layer selected, it heals onto a new
  empty layer. Everything runs in the browser; no AI server is needed.

## Toning: Dodge, Burn & Sponge

**Dodge** lightens and **Burn** darkens where you paint; the **Sponge** pushes saturation up or
down. All three share one tool slot (**O**; Shift+O cycles) and paint with the brush engine
like the retouching tools: Size, Hardness, Flow, spacing, smoothing, airbrush, pressure and
the shape dynamics all apply. They work on the **selected pixel layer** (rasterize other
layers first), never making a new one, since there would be nothing on it to tone. A layer's
mask keeps hiding what it hides while you paint; with the **mask thumbnail targeted**, Dodge
and Burn lighten and darken the mask's greys instead. A pixel selection limits the strokes,
and transparency is never changed: only the colour of what is already there moves.

| Tool | Options |
|---|---|
| **Dodge** / **Burn** | **Range** (Shadows, Midtones, Highlights), **Exposure** 1–100 %, **Protect tones**. Each has its own settings |
| **Sponge** | **Mode** (Desaturate, Saturate), **Strength** 1–100 %, **Vibrance** |

- **It builds up.** Exposure (or Strength) is how far *one stroke* goes at the peak of the
  range: 30 % on a midtone moves it 30 % of the way to white or black, and no further however
  long you scrub. Paint again to go further. Flow and the airbrush build up *within* a stroke
  towards that limit, so a low Flow gives very gentle, gradual work.
- **Range** weights the change smoothly by tone: Shadows works most on the darks and fades out
  to nothing at white, Highlights the other way round, Midtones most on middle greys.
- **Protect tones** changes only brightness, keeping hue and saturation (a bright colour gives up
  only as much colour as it must to stay in gamut). Off, each colour channel is toned on its
  own, which shifts colours as darkroom-style dodging does.
- The **Sponge** keeps brightness and hue; saturating stops at the most vivid colour that
  brightness allows. **Vibrance** goes easy on colours already near where the stroke pushes
  them: vivid ones when saturating, muted ones when desaturating.
- Exposure and Strength stand where the brush's Opacity is for the Brush, so they never change
  the Brush tool's opacity.

## Smart objects & smart filters

A smart object keeps the original layers untouched inside it, so everything done to
it can be changed or undone later — exactly as in Photoshop.

- **Layer ▸ Smart Objects ▸ Convert to Smart Object** (also on the layer's right-click
  menu) puts the selected layers or groups — any kind, any number — inside one smart
  object layer, where the topmost of them was. **Filter ▸ Convert for Smart Filters**
  does the same for one layer.
- **Transforms are non-destructive.** Scale, rotate, skew, distort or warp a smart object
  as often as you like: its contents are redrawn from the originals each time, never
  resampled. **Reset Transform** brings back the original size, upright and unmirrored.
- **Edit Contents** (or double-click the layer's icon) opens the original layers in a
  tab of their own. Every change there updates the smart object at once, and undoes
  with it; close the tab when you are done.
- **Getting the original back:** **Convert to Layers** takes the layers back out, in a
  group, with the smart object's position, scale, rotation and flips applied (it asks
  first if smart filters, a layer style or a mask would be lost). **Rasterize** turns
  the smart object into a pixel layer, with its smart filters baked in.
- **Linked instances:** duplicating a smart object (Ctrl+D) makes an instance that shares
  its contents — edit one and they all change. **New Smart Object via Copy** makes an
  independent copy. **Replace Contents…** swaps in an image (instances keep their
  transform and filters); **Export Contents…** saves the contents as a design file.

### Smart filters

A filter run on a smart object becomes a *smart filter*. It is listed under the layer
in the Layers panel and never touches the contents:

- each filter has its own eye; the **Smart Filters** row's eye switches them all off;
- double-click a filter to change its settings; the sliders button sets its **blending
  options** (mode and opacity);
- drag filters to reorder them (they apply bottom to top); right-click for Edit, Disable,
  Delete, Clear Smart Filters and the filter mask;
- the **filter mask** decides where the filters show. Running a filter with a pixel
  selection active makes the mask from the selection (or add one from the right-click
  menu). Shift-click its thumbnail to turn it off, Ctrl-click to load it as a selection.

On a pixel layer or an image, a filter changes the pixels (inside the selection only,
if there is one); undo brings them back. On type, shapes and fill layers the editor asks
first — **Convert to Smart Object** (filter stays editable) or **Rasterize**.

### Filter ▸ Blur

All eleven of Photoshop's blur filters, with their settings. Each works as a smart filter
(editable, maskable, with blending options) and on pixel layers and images.

| Filter | Settings |
| --- | --- |
| **Average** | none — fills the layer (or the selection) with its average colour |
| **Blur** / **Blur More** | none — a light softening, and one about three times as strong |
| **Box Blur…** | Radius 1–2000 px |
| **Gaussian Blur…** | Radius 0.1–1000 px |
| **Lens Blur…** | Iris: Shape (triangle–octagon), Radius 0–100, Blade Curvature, Rotation. Specular Highlights: Brightness, Threshold. Depth Map: Source (None / Transparency), Blur Focal Distance, Invert. Noise: Amount, Uniform / Gaussian, Monochromatic |
| **Motion Blur…** | Angle −360…360° (dial), Distance 1–2000 px |
| **Radial Blur…** | Amount 1–100, Method Spin / Zoom, Quality Draft / Good / Best, Blur Center (click the preview) |
| **Shape Blur…** | Radius 5–1000 px, twelve kernel shapes |
| **Smart Blur…** | Radius 0.1–100, Threshold 0.1–100, Quality Low / Medium / High, Mode Normal / Edge Only / Overlay Edge |
| **Surface Blur…** | Radius 1–100 px, Threshold 2–255 levels |

How they behave:

- **Transparency is respected.** Blurs work on premultiplied colour, so a shape's edge
  softens without a dark fringe.
- **Blurs spread past the layer's box**, as in Photoshop. A blurred smart object is drawn
  with the margin its filters need; a pixel layer grows by it (unless it has a mask, distort
  or warp, or a selection is active — then the blur stays inside). Images keep their frame:
  at its edge the outermost pixels repeat, like at the edge of a Photoshop canvas.
- **The dialog previews the whole layer**, shrunk to fit, with radii to scale — a blur
  depends on what is a radius away, and on the layer's centre and average.
- **Speed does not depend on the radius.** Gaussian is the true bell curve (within 1 %): its
  own kernel at full size up to 6 px, and on a reduced copy beyond. Box uses running sums,
  Motion a running sum along sheared rows, Shape and Lens kernel rows from prefix sums,
  Surface and Smart a sliding histogram. Radial's Draft and Good work in polar coordinates;
  **Best** samples every pixel's own arc and is the slowest filter here on large layers.
- Lens Blur has no layer-mask depth source yet (Transparency and None only) — unlike
  Photoshop, though, it works as a smart filter.

### Filter ▸ Blur Gallery

Field Blur, Iris Blur, Tilt-Shift, Path Blur and Spin Blur, placed with pins on the layer in a
full-window workspace, as in Photoshop. Any mix of them is **one filter** — a single "Blur
Gallery" smart filter on a smart object (re-open it to edit every pin), or a one-off change of a
pixel layer's pixels. Type and shapes are offered conversion first, as with every filter.

| Blur | On the canvas | Settings |
| --- | --- | --- |
| Field Blur | Click to add pins; drag the ring round a pin to set its blur | Blur per pin (0 px keeps that spot sharp); the blur blends between pins |
| Iris Blur | Ellipse handles size and turn it, the square knob rounds it, the inner dots set the feather | Blur, Focus, Feather, Roundness, Width, Height, Rotation |
| Tilt-Shift | Inner handles set the sharp band, outer ones the fade, the square ones turn it | Blur, Distortion, Symmetric Distortion, Angle, Focus band, Feather |
| Path Blur | Click to place points (Enter or double-click finishes); click a selected path to add a point; red arrows set each end's speed | Basic / Rear Sync Flash, Speed, Taper, Centered Blur, Start and End Point Speed |
| Spin Blur | Ellipse handles squash and turn it to match a wheel's perspective; the ring sets the angle | Blur Angle, Feather, Width, Height, Rotation |

- **Effects** (Field, Iris, Tilt-Shift): Light Bokeh, Bokeh Color and Light Range. **Motion
  Effects** (Path, Spin): Strobe Strength, Flashes and Flash Duration. **Noise**: Uniform,
  Gaussian or Grain; Amount, Size, Roughness, Color and Highlights — added only where the picture
  was blurred, so blurred areas keep the grain of the sharp ones.
- Several irises or tilt-shift bands keep **each** subject sharp; Field Blur adds on top.
- Pins are tied to the layer, so they follow it through any transform; blurs are in document
  pixels like every other blur, and spread past the layer's edge.
- Keys: Delete removes the selected pin or point, P toggles the preview, H hides the pins,
  Ctrl/⌘+Z steps back, Enter applies, Esc cancels. High Quality uses more blur levels and motion
  samples.
- The preview renders in the filter worker — a small draft while dragging, full size when the
  pointer is let go. Field, Iris and Tilt-Shift blur at a ladder of radii (true disc bokeh, on a
  reduced copy for large radii), so cost does not grow with the number of pins; Path and Spin
  trace each pixel's motion in two passes (a coarse weighted one, then a short even one), about
  √length samples per pixel. Not yet: Photoshop's Save Mask to Channels and Selection Bleed.

### Filter ▸ Camera Raw Filter

**Filter ▸ Camera Raw Filter…** (Shift+Ctrl+A) opens Photoshop's photo editor as a full-window
workspace. Like every filter, it is a re-editable smart filter on a smart object, or a one-off
change to a pixel layer's pixels (type and shapes are offered conversion first). It opens on a
clean slate each time; presets bring a look back.

| Tool | What it does |
| --- | --- |
| **Edit** | Profile (7 basic and 15 creative profiles with Amount; Color / Black & White) · Basic (White Balance As Shot / Auto / Custom and its eyedropper, Temperature, Tint, Exposure, Contrast, Highlights, Shadows, Whites, Blacks, **Auto**, Texture, Clarity, Dehaze, Vibrance, Saturation) · Curve (parametric with movable splits; point curves for RGB, Red, Green, Blue; Refine Saturation; Targeted Adjustment) · Color Mixer (HSL or Color view; B&W Mix in Black & White) · Point Color · Color Grading (Shadows, Midtones, Highlights and Global wheels, Blending, Balance) · Detail (Sharpening with Masking; Luminance and Color noise reduction) · Optics (Remove Chromatic Aberration, Distortion, Vignette, Defringe with its fringe selector) · Geometry (Upright Auto / Level / Vertical / Full / Guided, manual Vertical, Horizontal, Rotate, Aspect, Scale, Offset, Constrain Crop) · Effects (Grain; post-crop Vignetting in three styles) · Calibration |
| **Masking** | Subject, Sky, Background, People and Objects (from the local AI server), Brush, Linear and Radial Gradient, Color Range, Luminance Range; combine them with Add / Subtract / Intersect, invert, rename, duplicate, show the overlay; each mask has Amount, all of Camera Raw's local sliders and a Color tint |
| **Remove / Heal** | Remove (finds its own source), Heal and Clone, as spots or brushed strokes, with Size, Feather and Opacity; drag a spot's source to change it |
| **Red Eye** | Red Eye and Pet Eye (with Catchlight), Pupil Size, Darken |
| **Lens Blur** | Blur Amount, five bokeh shapes, Boost, Focal Range, click-to-focus, Subject focus, and a view of the depth |
| **Presets** | Built-in presets, previewed on hover, with an Amount; save, rename and delete your own (kept in this browser) |

- A histogram with clipping warnings (U shadows, O highlights) and the RGB under the pointer;
  Color Sampler (up to 9 readouts); zoom (Ctrl/⌘ + / − / 0, Z, Ctrl+wheel) and pan (H, Space);
  Before/After views (Y cycles, Q swaps, P preview); each panel's eye hides it while held, and its
  reset puts it back; Ctrl/⌘+Z / Shift+Ctrl/⌘+Z; Enter applies, Esc cancels.
- Masks, spots, eyes and guides are tied to the layer, so they follow any transform. They are
  placed on the corrected picture, after Geometry.
- The preview renders in the filter worker: a small draft while dragging, full size when the
  pointer is let go. About 0.4 s for a 1000 × 700 picture with a dozen panels on.

Where it differs from Photoshop:

- There is no raw decoding and no lens-profile database, so Use Profile Corrections is missing;
  Distortion, Vignette and Chromatic Aberration are corrected by hand (CA radially only).
- Profiles are original looks built on the editing controls, not camera calibration tables.
  Temperature and Tint are relative shifts (−100…100), as Photoshop shows for non-raw images,
  not Kelvin.
- Shadows, Highlights, Texture and Clarity use edge-aware smoothing rather than Adobe's
  methods, so extreme settings can show slight halos.
- Lens Blur works on an **estimated** depth map (position, sharpness and, if available, the AI
  subject), not Photoshop's AI depth, and blur can bleed across depth edges.
- AI masks need the AI server (see `ai-server/`); without it, they are greyed out.
- Range masks measure the picture before its colour and tone are changed. Brush Flow applies
  per stroke rather than building up dab by dab.
- Not built: Denoise / Enhance (AI), Generative Remove, Depth Range masks, Auto B&W Mix, and the
  profile browser's favourites. Some views (Visualize Spots, the sharpening edge mask, Point
  Color's range view) are drawn approximately.

### Filter ▸ Filter Gallery

**Filter ▸ Filter Gallery…** opens Photoshop's gallery of artistic and stylised effects as a
full-window workspace: the live preview on the left, the filters by folder in the middle, the
chosen filter's settings and the **effect layers** on the right. Stack as many effect layers as
you like (up to 16): they apply bottom to top, each to the result of those beneath it, and the
whole stack is **one filter** — a single "Filter Gallery" smart filter on a smart object
(double-click it to edit every layer), or a one-off change of a pixel layer's pixels. Type and
shapes are offered conversion first. Each of the six folders is also its own Filter submenu
(Filter ▸ Artistic ▸ Watercolor…, …), which opens the gallery on that filter.

| Folder | Filters |
| --- | --- |
| **Artistic** | Colored Pencil, Cutout, Dry Brush, Film Grain, Fresco, Neon Glow, Paint Daubs, Palette Knife, Plastic Wrap, Poster Edges, Rough Pastels, Smudge Stick, Sponge, Underpainting, Watercolor |
| **Brush Strokes** | Accented Edges, Angled Strokes, Crosshatch, Dark Strokes, Ink Outlines, Spatter, Sprayed Strokes, Sumi-e |
| **Distort** | Diffuse Glow, Glass, Ocean Ripple |
| **Sketch** | Bas Relief, Chalk & Charcoal, Charcoal, Chrome, Conté Crayon, Graphic Pen, Halftone Pattern, Note Paper, Photocopy, Plaster, Reticulation, Stamp, Torn Edges, Water Paper |
| **Stylize** | Glowing Edges |
| **Texture** | Craquelure, Grain, Mosaic Tiles, Patchwork, Stained Glass, Texturizer |

All 47 have Photoshop's controls, ranges and factory settings (Texturizer, Rough Pastels,
Underpainting and Conté Crayon share Brick / Burlap / Canvas / Sandstone with Scaling, Relief,
Light and Invert; Glass has Blocks / Canvas / Frosted / Tiny Lens). The settings panel changes
to suit the filter picked, and each filter comes back with the settings you last gave it.

- Click a filter to put it on the selected effect layer; **Shift-click** adds it as a new layer.
  **New effect layer** duplicates the selected one; the eye hides a layer; drag or use the arrows
  to reorder; Delete removes one.
- Beyond Photoshop: the **thumbnails show your own picture**; filters can be **searched** (by
  name, folder or what they do); each effect layer has its own **Opacity and Blend mode**;
  **Split view** (\\) compares before and after with a draggable divider; Ctrl/⌘+Z and
  Shift+Ctrl/⌘+Z undo and redo inside the gallery; **New pattern** lays grain, strokes and cells
  out afresh.
- The Sketch filters (and Neon Glow, Diffuse Glow, Stained Glass, Grain's Sprinkles and Stippled)
  draw with the **foreground and background colours**, taken from the toolbar when the gallery
  opens and kept with the filter, so a smart filter renders the same tomorrow. Swap, Black & white
  or Use document colours change them.
- Zoom (Fit, 25–400 %) is in document pixels. P toggles the preview, Enter applies, Esc cancels.
- Sizes (brushes, tiles, cracks, textures) are in document pixels, and every pattern is laid out on
  the layer itself, so the preview matches the result and a smart filter's texture doesn't move
  when filters beneath it spread the layer.
- The preview renders in the filter worker: a quick draft as soon as anything changes, then the
  full preview once it settles.

Where it differs from Photoshop: the filters are original implementations of the same looks, not
Adobe's code, so results differ in detail; Texturizer has no Load Texture, and Glass no custom
texture file.

### Filter ▸ Liquify

**Filter ▸ Liquify…** (Shift+Ctrl+X) opens Photoshop's Liquify as a full-window workspace: the
tools down the left, the picture in the middle, the Properties on the right. On a smart object it
is a **smart filter** — the warp is kept as a mesh, so double-clicking "Liquify" in the Layers
panel re-opens it with everything still editable; on a pixel layer or an image it changes the
pixels (inside the selection, if there is one).

| Tool | Key | What it does |
| --- | --- | --- |
| **Forward Warp** | W | Pushes pixels the way you drag. Shift-click draws a straight push from the last point |
| **Reconstruct** | R | Paints the distortion away, back towards the original |
| **Smooth** | E | Evens out a distortion |
| **Twirl Clockwise** | C | Turns pixels while you hold or drag; **Alt** turns counter-clockwise |
| **Pucker** / **Bloat** | S / B | Pull pixels towards the brush's centre / push them away; **Alt** swaps them |
| **Push Left** | O | Moves pixels to the left of the way you drag (up: left, down: right); **Alt** the other way |
| **Freeze Mask** / **Thaw Mask** | F / D | Paint (or erase) a mask over areas the other tools must leave alone; **Alt** swaps them |
| **Face** | A | Drag handles on a face to change its features |
| **Hand**, **Zoom** | H, Z | Move around (or hold Space); click to zoom in, Alt-click out |

The Properties, as in Photoshop:

- **Brush Tool Options** — Size (1–15000 px, in document pixels; `[` and `]` step it, Shift for
  bigger steps), Density (how far the full effect reaches towards the brush's edge), Pressure,
  Rate (how fast a tool held still works), Stylus Pressure (a pen's pressure scales Pressure) and
  Pin Edges (the layer's edges stay put, so warping never pulls in transparency).
- **Face-Aware Liquify** — Select Face, then **Eyes** (Size, Height, Width, Tilt — each eye on its
  own or linked — and Distance), **Nose** (Height, Width), **Mouth** (Smile, Upper Lip, Lower Lip,
  Width, Height) and **Face Shape** (Forehead, Chin Height, Jawline, Face Width), each −100…100,
  with Reset and All. With the Face tool the same things are handles on the face itself.
- **Load Mesh Options** — Load Mesh…, Load Last Mesh, Save Mesh…. A mesh is stored in fractions of
  the layer, so it fits any layer it is loaded on.
- **Mask Options** — Replace, Add, Subtract, Intersect or Invert the freeze mask with the
  **Selection**, the layer's **Transparency** or its **Layer Mask**; None, Mask All, Invert All.
- **View Options** — Show Image, Show Face Overlay, Show Mesh (Small / Medium / Large, any colour),
  Show Mask (any colour), and Show Backdrop: the design's other layers (All Layers, or one of
  them) In Front, Behind or Blended, at any opacity.
- **Brush Reconstruct Options** — Reconstruct… (take back any share of the distortion; frozen areas
  stay) and Restore All.

Also: Preview (P), zoom 12.5–800 % in document pixels, undo and redo of every stroke, slider and
mask change (Ctrl/⌘+Z, Shift+Ctrl/⌘+Z), Enter applies, Esc cancels. The preview is drawn with the
same code that makes the result, a brush dab at a time.

Where it differs from Photoshop:

- **Finding faces.** Photoshop finds faces and their features itself. Here faces are found by the
  browser's own face detector where it has one (Chromium's, where enabled), or by the local AI
  server ("Detect faces" asks its text segmenter for faces and places the features where they sit
  on most faces). Without either, **Add face** puts an outline on the picture and **Place
  features** lets you drag it and its eye, nose and mouth dots into place — the sliders then work
  the same. Because the features may be placed rather than measured, check them before a strong
  adjustment.
- **The mesh** has up to 257 nodes along the layer's longer side: a brush narrower than about
  1/85 of that side works like one that wide.
- The warps are original implementations of the same tools, not Adobe's code, so a stroke differs
  in detail; mesh files are this editor's own (JSON), not Photoshop's `.msh`. Show Guides isn't
  there, and the backdrop isn't offered for a layer that is turned, flipped or warped on the canvas.

### Filter ▸ Vanishing Point

**Filter ▸ Vanishing Point…** (Alt+Ctrl+V) opens Photoshop's perspective editor: draw the planes
of a picture — a wall, a floor, the sides of a box — and clone, paint, move selections and paste
pictures **on those planes, in perspective**. From a plane's four corners the editor works out the
camera and the plane's true proportions, so a brush is round on the plane (and an ellipse on
screen), a clone keeps its size as the plane recedes, and planes torn off at an angle land where
they really are.

| Tool | Key | What it does |
| --- | --- | --- |
| **Edit Plane** | V | Select a plane; drag a corner to reshape it, an edge to stretch it, the inside to move it. **Ctrl-drag an edge** to tear off a plane at right angles; **Alt-drag** a torn-off plane's far edge (or set **Angle**) to swing it |
| **Create Plane** | C | Click the four corners of something flat and rectangular; Backspace takes the last corner back. Dragging an edge of an existing plane tears a new one off |
| **Marquee** | M | Drag a selection on a plane (Shift: square; double-click: the whole plane). **Alt-drag** it to copy its contents somewhere else; **Ctrl-drag** (or Move Mode: Source) to fill it from somewhere else. Feather, Opacity, Heal, Move Mode |
| **Stamp** | S | **Alt-click** a plane to set the source, then paint with it — on that plane or any other. Diameter, Hardness, Opacity, Heal, Aligned |
| **Brush** | B | Paint a colour. Diameter, Hardness, Opacity, Heal, Brush Color |
| **Transform** | T | Scale (from the opposite side; Shift keeps proportions), turn (outside a corner; Shift: 15° steps) and move a floating selection. Flip, Flop, W, H, Rotate |
| **Eyedropper** | I | Take the Brush's colour from the picture |
| **Measure** | R | Drag a measurement on a plane: its length and angle on the surface. Type a length you know and every measurement is scaled to it |
| **Hand**, **Zoom** | H, Z | Move around (or hold Space); click to zoom in, Alt-click out |

- **Blue** planes are good; **yellow** ones have corners that no rectangle seen in perspective
  makes (move a corner); **red** ones cross over and can't be worked on.
- Planes that hang together share **one surface**, unfolded flat like a cardboard box: a stroke, a
  selection or a moved copy runs **around the corner** onto the next plane.
- **Heal**: Off copies as is; Luminance takes on the brightness of where it lands; On takes on its
  colour and shading too — the texture you clone keeps its detail.
- **Paste** (Ctrl/⌘+V, or Menu ▸ Paste picture…) puts a picture on the layer as a floating
  selection; drag it onto a plane and it takes on the plane's perspective. Ctrl/⌘+C copies a
  marquee, Ctrl/⌘+V pastes it floating, Ctrl/⌘+D deselects, Backspace deletes what floats.
- **Menu**: Show Edges, Show Measurements, **Render Grids** and **Render Measurements** (draw them
  into the result), **Export DXF…** and **Export 3DS…** (the planes as they stand in space, with
  texture coordinates), Clear all edits.
- A stroke painted inside a marquee stays inside it. `[` and `]` size the brush; every change
  undoes and redoes (Ctrl/⌘+Z, Shift+Ctrl/⌘+Z); P toggles the preview.

Beyond Photoshop: here Vanishing Point is a **smart filter**. Every edit is kept as what was done
on the planes' surface — not as pixels — and replayed to draw the result, so a filter can be
re-opened later with its planes, strokes, copies and pasted pictures all still there: move a
plane and its edits move with it, undo one from last week, or replace the smart object's contents
and have the same edits land on the new picture. As in Photoshop, a layer's planes are still
there the next time you open Vanishing Point on it: they are taken from a Vanishing Point smart
filter already on the layer, or — until the editor is closed — from the last one applied to it.

Where it differs from Photoshop:

- Brush sizes, feathers and measurements are in the plane's own pixels (about the picture's,
  where the plane was first drawn), not Photoshop's.
- A copy or a pasted picture is clipped to the planes of the surface it sits on; the Stamp and
  Brush work on planes only, not on the bare picture.
- Not built: Export for After Effects (.vpe), Link Measurements to Grid, exported textures (DXF
  and 3DS hold the geometry and texture coordinates only), and importing 3D layers.
- The cloning, healing and perspective are original implementations, not Adobe's code, so results
  differ in detail. Heal carries the surroundings' light and colour smoothly across the edit; it
  is not Photoshop's healing algorithm.

### Edit ▸ Puppet Warp

**Edit ▸ Puppet Warp** (also on a layer's right-click menu, and under *Reshape* on a smart
object's panel) lays a mesh over everything drawn on the layer and lets you bend it with pins,
as in Photoshop. On a smart object it is a **smart filter** — double-click "Puppet Warp" in the
Layers panel and the pins are all still there to move again; on a pixel layer or an image it
changes the pixels, and the layer grows to hold whatever was pulled past its edge. Type, shapes
and fills ask to be converted or rasterized first.

- **Pins** — click the picture to drop a pin (keep the button down to drag it at once). Drag a
  pin and the picture bends between it and the other pins, which hold their parts still: pin a
  shoulder and a hip, then drag the hand. Shift-click selects several pins, which move together;
  the arrow keys nudge the selected pins (Shift: ten times as far).
- **Delete** — Alt-click a pin, press Delete for the selected ones, or **Remove All Pins**.
- **Rotate** — hold Alt near a selected pin and a ring appears: drag it to turn the mesh about
  the pin (Shift: 15° steps). *Rotate* in the options bar then reads **Fixed** with the angle,
  which can be typed too; **Auto** lets the mesh turn about the pin as it likes again.
- **Mode** — *Rigid* keeps every part its size (a jointed paper puppet), *Normal* gives a
  little, *Distort* lets parts grow as pins pull apart and shrink as they close in.
- **Density** — *Fewer Points*, *Normal*, *More Points*: how fine the mesh is. **Expansion**
  — how far the mesh reaches past the outline of what is drawn (px). Changing either re-meshes
  and keeps the pins and the warp.
- **Pin Depth** — *Forward* / *Backward*: where the mesh folds over itself, the part by the
  higher pin lies on top.
- **Show Mesh** (Ctrl/⌘+H); hold H to hide the pins for a look at the picture.
- Ctrl/⌘+A selects every pin, Ctrl/⌘+D none; Ctrl/⌘+Z and Shift+Ctrl/⌘+Z undo and redo; Space
  is the hand; Ctrl/⌘ + / − / 0 zoom; **Enter commits, Esc cancels**. *Show Backdrop* draws the
  design's other layers behind the one being warped.

How it works: the mesh is solved "as rigid as possible" — every vertex's neighbourhood may turn
(and, in Normal and Distort, scale) but not shear — with each pin gripping the mesh around it,
so the picture bends without pinching at the pins. The mesh as it stands is what is saved, so
the result is exactly what the workspace showed, at any resolution.

Where it differs from Photoshop: it opens as a full-window workspace (like Liquify) rather than
on the canvas; a smart filter spreads at most 512 px past its layer's box, and a cropped or
*Cover*-fitted image keeps its frame (what is pulled past it is cut off) — convert it to a smart
object or rasterize it first if you need the room.

### Edit ▸ Perspective Warp

**Edit ▸ Perspective Warp** changes the angle a picture seems to have been taken from, or
stands its lines upright, in Photoshop's two steps. Like Puppet Warp it is a smart filter on a
smart object — re-open it and the planes are where you left them, on the Warp step.

- **Layout** (L) — drag on the picture to draw a plane (or click for one of a handy size), then
  drag its four corners onto the corners of a face: a wall, a side of a box. Draw another for
  the next face and bring its edge near the first one's: both edges light up blue, and letting
  go **joins** them. Drag inside a plane to move it (joined planes move as one); Delete removes
  the selected plane.
- **Warp** (W) — drag the corners. Each face is carried by its own perspective, so its straight
  lines stay straight; joined faces stay joined, and the rest of the picture follows the
  nearest face.
- **Straighten** — Shift-click an edge to stand it upright or lay it level, whichever it is
  nearer: it turns yellow and stays straight as its corners are dragged (Shift-click again to
  free it). The three buttons do it for every edge at once: *Automatically straighten near
  vertical lines*, *Automatically level near horizontal lines*, *Auto warp to horizontal and
  vertical*. **Remove Warp** puts every corner back where the layout had it.
- H shows or hides the grid; the arrow keys nudge the selected corner (Shift: ten times as far);
  Ctrl/⌘+Z and Shift+Ctrl/⌘+Z undo and redo; **Enter commits, Esc cancels**. Going back to
  Layout keeps the warp: a corner moved there takes its warp along.

A corner stops where its plane would fold over: a plane must stay one a perspective can carry.

### Image ▸ Mode

**Image ▸ Mode** sets the design's colour mode — RGB Color, Grayscale, Duotone, CMYK Color or Lab
Color — and 8 or 16 bits/channel; the tab shows it when it isn't RGB/8 (e.g. "Gray/8").

- **Grayscale** shows, prints and rasterises the design in grey. Nothing is thrown away: switching
  back to RGB brings the colour back. The Filter Gallery previews in grey and picks grey
  foreground and background colours.
- **Duotone…** prints the design as a greyscale picture in one to four inks — see Duotone below.
- As in Photoshop, the **Filter Gallery needs 8-bit RGB, Grayscale or Duotone**. In CMYK, Lab or 16-bit its
  menu items say "(needs RGB/8)" and offer to convert the design to RGB; changing a design to such
  a mode switches its Filter Gallery smart filters off (after asking), in smart object contents
  too, and they can't be switched back on until the mode allows them. Edit Contents opens in the
  document's mode.
- CMYK, Lab and 16-bit record the mode the design is meant for and restrict filters as Photoshop
  does. The design's colours stay sRGB (the working space); choosing CMYK Color switches on
  View ▸ Proof Colors, which shows them as they print — see Colour management.

### Duotone: a greyscale picture in two, three or four inks

**Image ▸ Mode ▸ Duotone…** prints the design as a monotone, duotone, tritone or quadtone: its
greys carried by one to four inks, each on a curve of its own. The classic use is a photograph
in black and one spot colour — richer than black alone, on a two-colour press.

- **Inks.** Each is a process ink (Black, usually) or one of the design's spot inks
  (Window ▸ Spot inks); "New spot ink…" makes one. Name it as the print shop knows it: the
  name is the plate's. An ink prints once, so each can be chosen for one row only.
- **Curves.** Each ink's curve says how much of it prints for every grey, from paper white (left)
  to the darkest grey (right): drag points, click the line to add one, double-click to remove.
  Typically black is held back to the shadows and the colour carries the midtones. The curve
  always starts at no ink, so paper stays bare. The table beside it reads the ink at 25, 50, 75
  and 100 % grey.
- **Presets** to start from: black with a warm red, sepia, cool blue, green or metallic gold; two
  spot colours with no black; a one-ink cyanotype; warm and cool tritones; a neutral quadtone.
  Choosing one adds its spot inks to the design (or uses the design's own of that name). Their
  names are plain ones — rename them to the inks actually run.
- **What you see** is the plates laid over each other, the way View ▸ Separations preview lays
  them. Nothing is thrown away: the layers keep their colours, the duotone is kept when the mode
  is left, and RGB Color brings the colour back.
- **What prints** is those inks and no others:
  - **Separations** (View ▸ Separations preview, and Export ▸ Separations) make one plate per
    ink of the duotone — Black and a spot ink are two plates, not six. A duotone of spot inks
    alone has no process plate at all.
  - **CMYK PDF** pages are DeviceN pictures of exactly those inks, by name.
  - **PDF/X-4** keeps shapes and type as vectors, painted in the duotone's inks (a DeviceN
    colour of them); pictures are written as the inks' amounts. The colour bar, if asked for,
    is patches of the duotone's inks, and the preflight says which inks the job prints in.
  - RGB exports, SVG and printing from the browser have no inks to name: they show the look.
- **Layers in a spot ink of their own keep it.** A logo put in the duotone's red prints solid on
  that same plate; a varnish stays a plate of its own. The duotone is what would otherwise have
  been process colour. On the canvas such a layer is drawn over the duotone in its ink's own
  colour, as long as no other layer lies over it; one that is covered (or that has only its
  fill or stroke in an ink) is shown through the duotone with the rest — the Separations
  preview always shows it as it prints.
- A barcode in a duotone prints in the duotone's inks, one over the other. For a code that must
  scan off a press, put it in one ink (Properties ▸ Spot ink): it then prints on that plate alone.
- Edit Contents of a smart object opens in Grayscale: the picture the inks are made from.

### Filter ▸ Noise

All of Photoshop's noise filters, with their settings. Radii are in document pixels
(1/300 inch), so a filter covers the same distance on paper at any layer size.

| Filter | Settings |
| --- | --- |
| **Add Noise…** | Amount 0.1–400 %, Distribution Uniform / Gaussian, Monochromatic |
| **Despeckle** | none — blurs everything except edges |
| **Dust & Scratches…** | Radius 1–500 px, Threshold 0–255 levels |
| **Median…** | Radius 1–500 px |
| **Reduce Noise…** | **Luminance Noise**: Luminance 0–100 %, Preserve Details. **Colour Noise**: Colour 0–100 %. **Detail**: Sharpen Details, Remove JPEG Artifact. Advanced ▸ Per Channel: Strength and Preserve Details for Red, Green and Blue |

Reduce Noise treats the two kinds of noise apart: *Luminance* smooths grain in the tones
with an edge-preserving blur (*Preserve Details* keeps more texture), *Colour* blurs only
the colour, removing coloured blotches without softening the picture. Luminance is
Photoshop's Strength shown as a percentage (Strength 6 is 60 %); projects saved before
read the same.

### Filter ▸ Sharpen

**Smart Sharpen…** sharpens by undoing a blur:

- **Amount** 1–500 %, **Radius** 0.1–64 px (document pixels), **Reduce Noise** 0–100 % —
  detail of less contrast than this is left alone, so grain doesn't turn gritty.
- **Remove**: *Gaussian Blur* (classic unsharp masking), *Lens Blur* (the default: finer
  edges) or *Motion Blur*, with its **Angle**.
- **Edge Halos** — not in Photoshop. Sharpening draws a bright rim on the light side of an
  edge and a dark rim on the other. **Reduce Light Halos** and **Reduce Dark Halos** hold
  each back on its own: at 100 % no pixel goes brighter (or darker) than the brightest (or
  darkest) pixel beside it within the radius. Both are 0 % by default, so the factory
  result is ordinary Smart Sharpen. Edges stay crisp at 100 %, but much of what reads as
  "sharp" is the overshoot itself, so middle values are often the best balance — light
  halos usually show more than dark ones.
- **Shadows / Highlights** (folded away): *Fade Amount*, *Tonal Width* and *Radius* for
  each, to sharpen the darkest and lightest tones less.

Only luminance is sharpened — the same change goes into red, green and blue — so edges get
crisper without coloured fringes. See-through pixels are left as they are.

Like every filter, both work on the selected pixel layer or image (inside the selection,
if there is one, as one undo step), or as a smart filter on a smart object; the dialog has
the live preview square and the Preview checkbox that shows the result on the canvas.

### Filter ▸ Distort

Photoshop's Distort filters, with their settings: they warp, bend and reshape the picture
geometrically, along curves, waves or a displacement map. They share the **Distort** submenu
with the Filter Gallery's three (Diffuse Glow, Glass, Ocean Ripple) and are a group of their own
under **Add a smart filter**.

| Filter | Settings |
| --- | --- |
| **Displace…** | Horizontal Scale and Vertical Scale −999 to 999 %, Map (Clouds, Streaks, Blocks, or **Choose picture…** for one of your own), Displacement Map: Stretch To Fit / Tile, Undefined Areas: Wrap Around / Repeat Edge Pixels |
| **Pinch…** | Amount −100 to 100 %: squeezes towards the centre, or pushes out from it |
| **Polar Coordinates…** | Rectangular to Polar / Polar to Rectangular |
| **Ripple…** | Amount −999 to 999 %, Size: Small / Medium / Large |
| **Shear…** | A curve from the top of the layer to the bottom (click to add points, drag to bend, drag off the side or press Delete to remove), Undefined Areas: Wrap Around / Repeat Edge Pixels |
| **Spherize…** | Amount −100 to 100 %, Mode: Normal / Horizontal only / Vertical only |
| **Twirl…** | Angle −999 to 999° |
| **Wave…** | Number of Generators 1–999, Wavelength and Amplitude Min / Max 1–999 px, Scale Horiz. / Vert. 0–100 %, Type: Sine / Triangle / Square, **Randomize**, Undefined Areas: Wrap Around / Repeat Edge Pixels |
| **ZigZag…** | Amount −100 to 100, Ridges 0–20, Style: Around Center / Out From Center / Pond Ripples |

The picture is bent inside the layer's own box, about its centre; the box stands in for
Photoshop's canvas. Pinch, Spherize, Twirl and ZigZag work in the ellipse that fills it. In a
displacement map, red moves the layer across and green down: middle grey (128) leaves it,
lighter pulls it up and to the left, darker down and to the right — 128 px at 100 %. A picture
of your own is kept with the filter at up to 128 px a side; Tile repeats it at its original size.
Wave keeps its generators fixed per filter, as Add Noise keeps its grain, until **Randomize**.

### Filter ▸ Other

Photoshop's Other filters, with their settings, and Convert to Alpha. They are the last submenu
of the Filter menu and a group of their own under **Add a smart filter**.

| Filter | Settings |
| --- | --- |
| **Convert to Alpha…** | Colour to remove (white by default), Transparency Threshold and Opacity Threshold 0–100 %. Each pixel becomes as transparent as it can and still look the same over that colour, so soft edges survive |
| **Custom…** | A 5 × 5 grid of weights (−999 to 999; the middle box is the pixel itself), Scale 1–9999, Offset −9999 to 9999. Each pixel becomes the weighted sum of its neighbours ÷ Scale + Offset |
| **High Pass…** | Radius 0.1–1000 px. Keeps edges and detail, turns the rest middle grey — blend with Overlay or Soft Light to sharpen |
| **HSB/HSL…** | Input Mode and Row Order: RGB / HSB / HSL. Rewrites red, green and blue as hue, saturation and brightness (or lightness), each 0–255, or back |
| **Maximum…** | Radius 0.2–500 px, Preserve Squareness / Roundness. Spreads light areas (and what is drawn on a transparent layer) |
| **Minimum…** | Radius 0.2–500 px, Preserve Squareness / Roundness. Spreads dark areas (and chokes what is drawn) |
| **Offset…** | Horizontal (px right) and Vertical (px down), ±30000. Undefined Areas: Set to Transparent / Repeat Edge Pixels / Wrap Around |

Offset moves the picture inside the layer's own box, which stands in for Photoshop's canvas:
Wrap Around on a layer the size of a tile brings its seams to the middle. Roundness is the exact
disc up to a radius of about 40 pixels of the layer and a 24-step approximation of it beyond.

Each dialog has a preview square (a patch at 100 %; the whole layer for blurs, distortions and Offset), a **Preview** checkbox for the canvas, and
**Reset** to Photoshop's defaults; it reopens with the settings you used last.
**Filter ▸ Last Filter** (Ctrl+Alt+F) runs the last filter again with the same settings.
Add Noise keeps its grain fixed per filter, so a smart filter looks the same on every
redraw and print.

Filters run in Web Workers at print resolution, so the editor stays usable while a
heavy one renders — keep painting, moving layers or zooming. Anything that takes more
than a moment shows in the **progress indicator** in the corner of the canvas (what is running,
on which layer, how far along), with **Cancel** where it can be stopped: a cancelled
filter leaves the layer as it was. Smart filters re-render in the background behind
whatever you are doing, and the previous picture stays up until the new one is ready.
The workspaces (Camera Raw, Filter Gallery, Blur Gallery) show their own percentage,
and drop a render the moment its settings change. If a layer is edited or moved while a
filter is still running on it, the result is discarded rather than pasted over the edit.

Filtered smart objects are drawn from the label's own HTML (fonts, layer styles and
all) through an SVG `foreignObject`; where a browser refuses that, the canvas
compositor the selection tools use stands in.

## Generative editing

Results land on **new layers** carrying the selection as their mask, so they can be
hidden, re-masked or deleted. Each request makes 1–4 results (3 by default, as in
Photoshop); flip between them or *Generate more* in the Generative AI panel. The
alternatives are kept for the session — the chosen one is saved with the design, and
after a reload *Generate more* rebuilds the request from the layers underneath.

| Feature | Where | Model capability |
|---|---|---|
| Generative fill (prompt, or empty = fill from surroundings) | task bar, AI panel, Edit menu | `inpaint` (`remove` when no prompt) |
| Generative replace | AI panel | `inpaint` |
| Prompt-free removal of a selection | task bar, AI panel | `remove` (LaMa) |
| Remove tool — paint over things | J (Shift+J from Spot Healing) | `remove` |
| Generative expand / outpainting | Image menu, task bar | `inpaint` or `remove` |
| Text to image (fills the selection, if any) | AI panel | `generate` (LCM Dreamshaper, SDXL, FLUX.1 schnell…) |
| Generate similar (variations) | Image menu, task bar | `variations` |
| Edit with instructions | AI panel | `edit` (Qwen-Image-Edit, InstructPix2Pix) |
| Remove background (as a mask) | Image menu, task bar | `subject` (BiRefNet); built-in finder without the server |

Each capability's model can be chosen in AI panel ▸ Models (★ marks the one recommended
for this computer) or in **Edit ▸ AI models…**, which also downloads and deletes models.
The server lists every configured model, rates how well it suits the hardware, and greys
out the ones whose packages are not installed.

## Modes: Pixel, Vector, Retouch, Motion

The switcher in the menu bar arranges the whole editor for one kind of work at a time, so
the tools, menus and panels of the others stay out of the way.

| Mode | For | Tool strip | Menus | Panels (first time) |
|---|---|---|---|---|
| **Pixel** (Alt+1) | Painting and compositing | Marquee, lasso and selection tools; Brush, Eraser, Gradient / Paint Bucket; Crop | Select and Filter; Fill, Define Pattern, Content-Aware Fill, adjustment layers, pixel layers | Navigator / Info, Properties, Layers with Channels and History; Brush settings as an icon |
| **Vector** (Alt+2) | Laying out a label | Type, serial number, barcode; the shape tools, Pen and path selection tools; Crop, Measure / Count / Note | Find and Replace, Check Spelling, new type / number / barcode / shape layers, Combine Shapes, annotations and slices — no Select or Filter menu | Layers and Paths on the left; Properties, Character / Fonts and Print run on the right |
| **Retouch** (Alt+3) | Correcting photographs | Selection tools; Spot Healing / Remove, Clone Stamp, Dodge / Burn / Sponge; Brush, Eraser; Crop | Select and Filter; fills, warps, Content-Aware Scale, adjustment layers | The Retouching workspace |
| **Motion** (Alt+4) | Animating a label over time | None: Move, Hand and Zoom sit under the preview | File, Edit, Layer, View, Window and a Motion menu — no Select or Filter, no transforms | A workspace of its own: see [Motion](#motion) |
| **All tools** (Alt+0) | Work that crosses modes | Everything | Everything | As the editor was before modes |

- **Each mode remembers its own panels.** Rearrange them, switch away and back, and they
  are where you left them; Window ▸ Workspace switches the current mode's arrangement.
- **Nothing is out of reach.** A tool of another mode can still be picked by its key (or by
  a command that needs it): it appears at the foot of the tool strip, borrowed, with a
  button to switch to its own mode. Every panel is in the Window menu, every tool in
  Help, and Window ▸ Mode switches too.
- Switching to a mode that lacks the tool in use picks the Move tool. In Vector the Layers
  panel makes no pixel layers and the Quick Mask button is gone; with a picture selected,
  the task bar offers Image Trace (in Pixel too).
- A workspace saved before modes existed opens in Vector, laid out for it; the arrangement
  it had is kept for All tools.

## Motion

Motion mode (Alt+4, or the switcher) replaces the editor with a workspace for animating a
design over time. Each design is a **composition** with a duration, a frame rate and a
track per layer; a design that was never animated is simply a still.

| Area | What it holds |
|---|---|
| **Project** (left) | The compositions (every open design, with its length; **+** makes a new one), buttons to add a picture, text or a shape, and the pictures in use — click one to add it again. |
| **Preview** (middle) | The canvas at the playhead, editable as ever: select, move, resize, rotate. Under it: Move / Hand / Zoom, Fit, the transport (start, frame back, play, frame forward, end), the timecode, loop and **Export…**. |
| **Layers & arrangement** (right) | The Layers panel — order, groups, visibility, blending — and under it the inspector: the composition's settings with nothing selected, a layer's Position, Size, Rotation and Opacity and its in and out points with one selected. |
| **Timeline** (bottom) | A row per layer with its clip; a row per animated property with its keyframes; the ruler and playhead; zoom and Fit. |

- **Animating.** ⏱ beside a property starts animating it with a keyframe at the playhead.
  From then on, changing that property anywhere else in time — dragging the layer in the
  preview, typing a value — sets a keyframe there. ◆ adds or removes a keyframe at the
  playhead without changing anything. ⏱ again stops: the keyframes go and the layer keeps
  what it shows. Properties that are not animated change for the whole motion.
- **Keyframes.** Click one to go to it, drag it to move it in time, right-click for its
  easing to the next one (linear, ease in, ease out, ease in and out, hold), Delete to
  remove it. ◀ ▶ on a layer's row jump between its keyframes.
- **Clips.** Drag a clip to slide it (keyframes and all), its ends to trim when the layer
  appears and disappears; Motion ▸ Trim in / out point to playhead does the same for the
  selected layers.
- **Keys.** Space plays and pauses, Home / End go to the ends, `,` and `.` step a frame
  (with Shift, ten). Undo, save, zoom, layer order, grouping and delete work as elsewhere;
  the keys of painting, selections and paths wait for their own modes.
- **Export** (File ▸ Export video or GIF…) writes a WebM video at the composition's frame
  rate — recorded as it is drawn, so it takes as long as the motion runs, and browsers
  write it without a length in its header (players work the length out as they play) — or
  an animated GIF at 10–50 fps, at 10–400 % scale.
- The other modes, print and the still exports show the layers' own values, without the
  motion: it is only applied in Motion mode and in its export.
- Not included: video or audio files as footage. A composition animates the layers a
  label can hold — type, shapes, pictures, pixel layers, groups.

`src/lib/motion/` holds it: `motion.ts` (keyframes, easing, posing a design at a time and
editing — pure), `clock.ts` (the playhead, outside React so playback redraws only the
preview), `useMotion.ts`, `export.ts`; `src/components/motion/` the workspace and its areas.

## Compare (before / after)

**View ▸ Compare before / after** (**Y**) lays the label as it *was* over the label as it
*is*, for when a grade or a retouch has gone on long enough to lose track of the
original. A bar along the top of the canvas has the controls; nothing about comparing
is an edit — it makes no undo step and is not saved.

- **Split** — a divider across the label, before on one side and after on the other.
  Drag it (or use the arrow keys; double-click centres it). The bar turns it to divide
  top and bottom instead, and swaps the sides.
- **Before / After** — the whole label one way or the other. **\\** flips between them,
  from anywhere: one press to see the original, one to come back. While the before
  shows, a click on the canvas also brings the after back rather than editing what
  can't be seen (panning and zooming carry on).
- The canvas stays live in Split view: sliders, brushes and handles work as ever, the
  after side follows every change, and the before stays put.

**Compare with** chooses what "before" is:

| Compare with | The before is |
|---|---|
| **As opened** | The document as it was when first opened in this session. Kept apart from the undo history, so it is still there after a hundred brush strokes have pushed the original out of it. |
| **Pinned at …** | The label as it was when **Pin current** was pressed: a reference of your own choosing ("after the colour was right, before the retouch"). Up to eight per document, for the session. |
| **Without the selected layers** | The label with those layers off: what a retouch layer or an adjustment layer adds. Also in a layer's right-click menu. |
| **Selected layers without filters, effects and styles** | The same layers plain — smart filters, filter graph, effects and layer styles off; pixels, masks, opacity and blend mode kept. |
| **Whole label without adjustments, filters and effects** | Everything ungraded: adjustment layers off and every layer plain. |
| **A step of the history** | The label as any undo step left it, newest first. Each step in the History panel also has a compare button (◫). |
| **Another layer, in place of the selected ones** | A layer of your choosing — typically a hidden original — shown instead of the selection. |
| **Another open document** | Another design, scaled to fit when its size differs. |

The before is drawn by the same code as the canvas, so it is exactly what was on screen —
through Proof Colors and the Channels panel's view too. A step that has since left the
history is said to be gone rather than silently replaced.

## Extensions: adding filters and tools without touching the editor

A filter or a tool can be added as an **extension**: one JavaScript file, loaded in
**Edit ▸ Extensions…**. Nothing in the editor's own code changes. An extension's
filters appear under **Filter ▸ Extensions** and its tools in the **Extension** slot at
the foot of the tool strip.

- **Adding**: *Add extension…* (or drop the `.js` file on the dialog). The file is
  loaded once to see what it provides. One that doesn't load, registers nothing, or asks
  for an API version this editor doesn't have is not added, and the dialog says why.
  Adding a file with the same id again replaces the old one.
- **Switching on and off**: each extension has a switch. *Restart* starts it afresh;
  *Remove* deletes it; *Switch all off* stops them all. Extensions and their on/off state
  are kept in this browser.
- **Filters** run like the built-in ones: on a pixel or image layer they change its
  pixels (inside the selection, as one undo step); on a smart object they are added as
  a smart filter with blending options and a filter mask, and can be edited again. The
  dialog has the usual preview.
- **Tools** paint on the selected pixel layer (or a new one), inside the selection. A
  stroke is one undo step.
- **Options** are described by the extension — sliders, numbers, toggles, lists,
  colours, text, notes — and drawn by the editor with its own controls, in the filter's
  dialog or the options bar. The list can depend on the current values.
- A design that uses an extension's filter still opens without the extension: the
  filter stays on its layer, shows as *(extension missing)*, and has no effect until the
  extension is back.

### The sandbox

Every extension runs in a **worker thread of its own, inside a hidden frame that has no
origin**. It is handed copies of pixels and hands pixels back; that is the whole of what
it can do.

- It cannot reach the page, your designs, storage (IndexedDB, caches, cookies) or the
  network: the frame's content policy forbids every request, and the network and
  storage are removed from its scope as well.
- What it sends back is checked: a manifest field by field, a picture's size and byte
  count, a tool's write against the layer's bounds. Values it is given are fitted to
  the controls it declared.
- Every call has a **time limit** (10 s for a preview, 15 s plus 4 s per megapixel up to
  3 minutes for a whole layer, 5 s for a step of a stroke). An extension still busy
  when its time is up — a loop that never ends — is ended there and then; the editor
  never waits on it and never freezes. The next call starts it afresh.
- **Three failures in a row** (out of time, crashed, flooding the editor with messages)
  switch the extension off, with a notice. A call that works clears the count.
- If the editor did not finish starting its extensions last time, none is started the
  next time: they are switched off, to be switched back on one at a time.
- A tool works on a copy of the layer. If it fails mid-stroke, the copy is thrown away
  and the layer is as it was.

Where a browser can't start the frame, the extension runs in a **plain worker**
instead, and the dialog says *Reduced isolation*. It still can't hang or crash the
editor and has no storage or `fetch`, but a script could still load code from an
address, so only add extensions you trust there.

One thing no browser sandbox can stop is an extension that allocates memory until the
tab itself runs out. The start-up guard above is the way back from that.

### Writing one

[`examples/extensions/starter.js`](examples/extensions/starter.js) is a commented
extension with two filters, a tool and a command; [`label-studio-extension.d.ts`](examples/extensions/label-studio-extension.d.ts)
has the types. In short:

```js
labelStudio.register({
  api: 1,                       // the API version this file was written for
  id: "example.invert",
  name: "Invert",
  version: "1.0.0",
  filters: [{
    id: "invert",
    name: "Invert",
    options: [{ type: "slider", id: "amount", label: "Amount", min: 0, max: 100, default: 100, unit: "%" }],
    apply(image, values, context) {            // image: { width, height, data } — RGBA, a copy
      const d = image.data, k = values.amount / 100;
      for (let i = 0; i < d.length; i += 4)
        for (let c = 0; c < 3; c++) d[i + c] += (255 - 2 * d[i + c]) * k;
      return image;                            // same size, or it is refused
    },
  }],
  tools: [{
    id: "dots",
    name: "Dots",
    async onMove(stroke) {                     // also onStart, onEnd
      const p = await stroke.read(stroke.point.x - 4, stroke.point.y - 4, 8, 8);
      p.data.fill(255);
      await stroke.write(p);
    },
  }],
});
```

- `apply(image, values, context)`: `context.scale` is picture pixels per document pixel,
  `context.margin` the transparent room around the layer (declare `reach` to get some),
  `context.preview` whether this is the dialog's preview, `context.progress(0…1)` reports
  progress. It may be `async`.
- A stroke has `surface` (`width`, `height`, `scale`), `values`, `color` (the foreground
  colour), `point`, `points`, a `state` object of its own, and `read(x, y, w, h)` /
  `write(patch)`.
- Inside the sandbox there is `OffscreenCanvas`, `createImageBitmap`, timers, typed
  arrays and the rest of plain JavaScript. There is no DOM, `fetch`, `importScripts`,
  `Worker`, `indexedDB` or `FontFace`.
- **Versioning**: `api: 1` is a promise kept. A later editor adds new versions beside
  it; an extension asking for a version the editor doesn't have is refused by name.
  `labelStudio.apiVersions` lists what is provided (1 and 2).
- **Commands (`api: 2`)**: an extension can also declare `commands` — things it does to
  the *documents* rather than to pixels: `{ id, name, options, run(app, values) }`. They
  appear under **File ▸ Scripts** and in the script console, and `app` is exactly the
  object a script is handed (see Scripts, below): one API for both. A command runs only
  when chosen, on a copy of the documents; what it makes of them is checked and applied
  as one undo step.

Not in the API: extension filters in **batch processing** (the file fails with a
message saying so), tools on masks and channels, and reading the *pixels* of layers other
than the one being filtered or painted.

## Scripts: a console and an API over the documents

For what an action can't express — fifty variants made by a rule, layers renamed from a
pattern, a decision per picture in a batch — there is a script console and a JavaScript
API over the document model.

**File ▸ Scripts ▸ Script console…** opens a window that floats over the editor without
blocking it: an editor with line numbers (Tab indents, **Ctrl/⌘+Enter** runs, **Ctrl/⌘+S**
saves), the output, and a searchable **Reference** of the whole API.

```js
// One label per flavour, from the open one.
const base = app.activeDocument;
for (const [i, flavour] of ["Lime", "Lemon", "Orange"].entries()) {
  const doc = base.duplicate(`${base.name} – ${flavour}`);
  doc.layer("Title").text = flavour.toUpperCase();
  for (const band of doc.find({ type: "shape", name: /^band/i })) band.fill = i % 2 ? "#222222" : "#f4d03f";
}
console.log("made", app.documents.length - 1, "labels");
```

- **A script is the body of an async function** with `app`, `console` and `labelStudio`
  to hand. Documents, layers and groups are the editor's own model as plain objects:
  read and set their properties (`name`, `x`, `width`, `text`, `fill`, `typography`, …)
  directly. On top of that:
  - `app`: `documents` (the whole project), `openDocuments` (those with a tab),
    `activeDocument`, `document(name)`, `createDocument()`, `selection`, `print`
    (`startNumber`, `count`, `gap`), `actions`, `batch`.
  - a document: `layers`, `layer(name)`, `find(query)`, `add()` / `addText()` /
    `addShape()` / `addImage()` (made as the editor makes them), `group()`,
    `duplicate()`, `delete()`, `activate()`, `openTab()` / `closeTab()`, and
    `await doc.play("Action name")` to play one of the editor's actions on it.
  - a layer: `set()`, `duplicate()`, `remove()`, `moveTo()`, `bringToFront()`,
    `sendToBack()`, `moveToGroup()`; a group: `layers`, `ungroup()`, `remove()`.
  - The console's Reference tab lists every member; the same list, as TypeScript, is
    [`label-studio-extension.d.ts`](examples/extensions/label-studio-extension.d.ts). A
    test holds the two, and the API itself, to one set of names.
- **It works on a copy.** The documents are copied into the sandbox, the script changes
  the copy — immediately, with nothing to await — and when it ends, what it made is
  read back field by field through the checks a saved project goes through, and becomes
  the documents as **one undo step** ("Script: name"). A script that throws (the line is
  given), is stopped, or runs out of time (30 s) **changes nothing**. If the documents
  were edited by hand while it ran, its result is refused rather than laid over the edit.
- **Sandboxed**, in the same sandbox extensions run in: a worker thread of its own inside
  a frame with no origin — no page, no network, no storage, none of the editor's
  objects. Pictures, masks and fonts never go in at all: a script sees a short token in
  their place, and they are back where they were when the documents return. A loop that
  never ends does not hold the editor up: **Stop** ends the sandbox on the spot. Printing
  is capped (500 lines a run), and so is what a run may hand back.
- **Saved scripts**: *Save* keeps a script under a name (in this browser), listed in the
  console and under **File ▸ Scripts**, where choosing one runs it again without opening
  the console. *Save as new*, *Delete* (asks first), *Download* / *Open file…* (a `.js`
  file) are beside it. What is in the editor is kept between visits, saved or not.
  Three examples come with the editor: variant labels, renaming from a pattern, and a
  batch caption.
- **In a batch**: File ▸ Batch process… ▸ *Then run script* runs a saved script on every
  picture after the action, on that picture's own document. `app.batch` says which
  picture it is (`index`, `count`, `fileName`). A picture the script fails on is logged
  with the reason and skipped, like any other failure.
- **The plugin system uses the same API.** An extension's command (`api: 2`) is handed
  the same `app`, built by the same code, so the two can't drift apart; `labelStudio.app`
  is that object too, and `labelStudio.register()` is simply not for scripts.

Not in it: reading or writing pixels from a script (that is a filter's or a tool's job),
exporting files, and the editor's own windows — a script changes documents, and nothing
else.

## Real-time collaboration: accounts, shared projects, live cursors & comments

Several people can work on one project at the same time. Everyone sees the others'
cursors, selections and changes as they happen, and anyone in the project — including
people who can only view — can pin comments to parts of the work.

### Running the server

Collaboration needs the small server in `collab-server/` (no extra dependencies; Node 22.18+
for built-in SQLite and TypeScript):

```sh
npm run collab          # listens on http://127.0.0.1:8787
```

| Setting          | Default                                   | Meaning |
| ---------------- | ----------------------------------------- | ------- |
| `COLLAB_PORT`    | `8787`                                    | Port to listen on |
| `COLLAB_HOST`    | `127.0.0.1`                               | `0.0.0.0` to accept connections from the network |
| `COLLAB_DB`      | `collab-server/data/collab.db`            | The database file (accounts, projects, comments) |
| `COLLAB_ORIGINS` | the dev/preview addresses and the desktop app | Comma-separated editor origins allowed to connect, or `*` |

In the editor, the server address is under *Sign in ▸ Server*.

### Accounts and profile

Click **Sign in** in the title bar (or *File ▸ Sign in…*) and **create an account** with a
name, email and password, or sign in to an existing one. **Your profile** sets your name
and the colour your pointer, avatar and comments carry for everyone else. You can change
your password (other devices are signed out), **sign out**, **sign out everywhere**, or
delete the account (which deletes the shared projects you own).

### Sharing a project and permissions

*File ▸ Shared projects… ▸ Share the open design* puts a copy of the open design (with its
artboards) on the server as a project you own, and opens it — your own copy stays as it is.
From **Share** the owner then invites people, as:

- **Can edit** (editor) — changes the work like the owner;
- **Can view** (viewer) — sees everything live and can comment, but can't change anything
  (the editor stops it, and the server refuses it independently).

Invite someone **by the email of their account** (they accept the invitation under
*Shared projects*), or create an **invite link** with a role and an optional expiry and
send it privately; links are shown once and can be revoked. The owner can change a
member's role or remove them at any time, and it takes effect at once for anyone who has
the project open. Only the owner can rename, invite or delete; others can leave.

### Working together

- **Who's here**: avatars of everyone with the project open appear in the title bar; click
  one to go to the design they're on.
- **Live cursors and selections**: other people's pointers carry their name, and the layers
  they've selected are outlined in their colour.
- **Live changes**: edits arrive within a fraction of a second. The *Activity* list in the
  Collaboration panel says who moved, added, removed or restyled what; recent changes
  flash briefly in the author's colour.
- **Undo is yours**: *Undo* only takes back your own steps — never someone else's.
- **Losing the connection**: you keep working; your edits are sent when you're back, and
  what others did meanwhile arrives.
- While a shared project is open, it is saved on the server rather than in this browser;
  leaving it puts your own workspace back as it was.

### Comments

The **Comment tool** (`K`) works for editors and viewers alike. Click the work to pin a
numbered comment there; others can reply, the author can edit or delete their messages,
and the thread can be resolved (and reopened). The **Collaboration** panel (*Window*) lists every thread,
open or resolved; clicking one takes you to its pin.

### Good to know

- Simultaneous edits to the *same property* of the same layer: the last one to reach the
  server wins. Different properties or different layers never collide.
- Emails are not verified (prefer invite links for people you don't know), and there is no
  password-reset email yet — the server is meant
  for a team on a network you trust, or behind HTTPS on a server you run.
- The sign-in token is kept in the browser's local storage; *Sign out everywhere* revokes it.
- Passwords are stored as scrypt hashes; login attempts are rate-limited.

## Artboards: several canvases in one document

A document can hold several **artboards** — the front and the back of a label, or one
label in three sizes. Each artboard is a canvas of its own, with its own size and its
own layers, and every tool works on it as on any design. They share the document's
name, fonts, unit, resolution and colour mode, and are saved together in the project.

- **Adding one**: *Image ▸ Artboards ▸ New artboard…* (also in the tab strip's **+** menu
  and the **+** at the end of the artboard bar). Give it a name and a size, and start it
  *Blank* or as *A copy of* the open artboard. A copy at another size can have its
  layers **scaled to the new size** (type, strokes and effects with them, from the
  top-left corner) — that is how one label is kept in several sizes. The first time, the
  design you had becomes "Artboard 1".
- **The artboard bar** appears under the tabs once a document has artboards. It lists
  them with a live thumbnail and their size. Click one to work on it; **double-click its
  name to rename it**; its **⋯** button (or a right-click) has *Artboard options…*,
  *Duplicate artboard*, *Move left / right*, *Include in exports and prints* and *Delete
  artboard*. *Image ▸ Artboards ▸ Previous / Next artboard* steps through them.
- **Resizing**: *Artboard options…* sets the artboard's name and its width and height
  (the layers stay where they are), and the document's name. *Image ▸ Image Size…* and
  *Canvas Size…* work on the open artboard as they always did — Image Size scales the
  artwork with it.
- **One document, one tab**: the tab is the whole document and comes back to the
  artboard it last showed. Closing the tab, *File ▸ Duplicate design* and *Delete
  design…* act on the document with all its artboards, and Home shows it as one project.
  Deleting an artboard never deletes a document's last one. Every one of these is an
  undo step.

**Exporting.** With more than one artboard, *File ▸ Export image or PDF…* lists them
under **Artboards**, each with a tick and a number:

- *Flattened composite*: every ticked artboard is exported, as many **copies** as its
  number says. Copies count up from *Start at*, so an artboard with a serial number
  gives 001, 002, 003. One picture is one file; several go into one zip
  (`Jar-Front.png`, `Jar-Back-01.png`, …); a PDF gets a page per copy, each at its
  artboard's own size.
- *Print sheet*: every ticked artboard gets its own sheets, with that many **prints** on
  them. An artboard filled from a CSV prints a label per row, whatever its number.
- *Selection* and *Slices* are of the open artboard only.

The preview and the size shown are of the open artboard (or the first one ticked). The
ticks and numbers are kept with the document.

**Printing.** For a document with artboards the Print run panel shows the same list —
*Artboards to print* — and **Print** prints every ticked artboard as many times as its
number says, each numbered from *Start at*. *How many* is the open artboard's number. A
design without artboards prints its run as before.

## Auto layout frames

Arranging a label by hand means moving everything again whenever a text gets longer. An
**auto layout frame** does it for you: it keeps its layers in a row or a column with a
set gap and padding, sizes itself to what is in it, and when one layer grows the others
move along instead of overlapping.

- **Making one**: select layers (or a group) and choose *Layer ▸ Add Auto Layout*
  (**Ctrl+Alt+G**, also in the canvas and Layers context menus and under *Arrange* in
  Properties). The frame keeps the arrangement the layers already have: a row if they sit
  side by side, a column if they are one above another, the gap they are usually apart,
  the edge or middle they line up on. A shape or picture lying behind the others becomes
  the frame's **background** — pinned to its four edges, with its margins as the padding —
  so a badge's box grows with its text. A frame is a group with a layout: it shows in the
  Layers panel with its own icon, and the same command (or *Remove auto layout*) makes it
  an ordinary group again, leaving the layers where they are.
- **The frame's controls** (Properties, with the frame selected): *Direction* (row or
  column), *Gap*, *Padding* on each side, *Alignment* across the direction, and for width
  and height *Hug* (as big as the content) or *Fixed*. A hugging frame *grows from* its
  left, centre or right (top, middle, bottom), so a right-aligned price stays put on the
  right as it lengthens. A fixed frame can *distribute* its layers at the start, centre,
  end, or with the *space between* them shared out. Dragging a frame's handles on the
  canvas resizes it — the layers keep their sizes and are laid out again — instead of
  scaling them. *Add background* puts a rectangle behind the content.
- **The order** is the Layers panel's: the top layer is first in the row or column.
  Drag a layer on the canvas past its neighbours and it takes that place; drop it and it
  snaps into line. Hidden layers take no room.
- **Each layer in a frame** (Properties ▸ Arrange, or the Group tab for a nested frame)
  is *Fixed* (its own size), *Stretch* (takes the room the frame has, along or across the
  direction) or, for paragraph text, *Hug* (as tall as its words — the default, which is
  what makes text push its neighbours down). *Pinned* takes a layer out of the flow and
  holds it to the frame's left, right, both sides or centre (and top, bottom, both or
  middle) at the distance it has; pinned to both sides it stretches with the frame.
- **Frames nest**: make a frame of some of a frame's layers, or of a frame and its
  neighbours — a row of a badge and a weight inside a column of title and text. The inner
  frame is laid out first and takes its place in the outer one.
- **Everywhere text changes**: typing, find and replace, scripts and actions, linked
  layers — and a **CSV print run**, where every record is laid out for its own words.

Good to know: a frame draws nothing itself (its background is an ordinary layer), so it
prints and exports exactly as the layers do. Point text, type on a path, serial-number
layers, turned or warped layers and ordinary groups inside a frame keep their own size —
they are placed, not stretched. Scaling several selected layers of a frame together
scales the layers but not the gap and padding. Nudging a flow layer with the arrow keys
does nothing lasting (the frame puts it back): reorder it, or pin it. A pinned layer is
not counted when the frame hugs its content.

## Color Palette: schemes from a colour, colours from a photo

**Edit ▸ Color Palette…** makes a set of colours that go together, and puts them in the
asset library as swatches. It also opens from the Assets panel (**Make a palette…**) and,
on the picture side, from a picture layer's right-click menu (**Extract Palette…**).

**From a colour.** Start from a base colour — the selected layer's, or the foreground
colour — and choose a rule. Each gives five colours, the base first:

| Rule | What it gives |
| --- | --- |
| Complementary | the base, a shade and a tint of it, the colour opposite, a tint of that |
| Analogous | the base and its neighbours either side, *Spread* degrees apart |
| Triadic | three hues a third of the way round, and a tint and a shade of the base |
| Split complementary | the base and the two hues either side of its opposite (*Spread*) |
| Square | four hues a quarter of the way round, and a tint of the base |
| Monochromatic | one hue, from dark to light |

- **The wheel**: drag the big marker (the base) to turn the whole scheme and make it more
  or less colourful; drag any other marker to nudge just that colour — the nudge stays as
  the base moves. Focus a marker and the arrow keys do the same (left/right turn it, up/down
  move it out or in; Shift for bigger steps). **Lightness** and a hex field change the
  selected colour; *Put every colour back on the rule* undoes the nudges.
- **Which wheel**: *Painter's (red–yellow–blue)*, the default, where red faces green and
  blue faces orange, as on most design tools; or *Light (red–green–blue)*, where red faces
  cyan and blue faces yellow.
- Colours are worked in OKLCH, so turned hues keep the base's lightness (a yellow is not
  suddenly brighter than the blue it came from) and every colour is one the screen can
  show.

**From an image.** Pull the main colours out of the selected layer, the selection, the
whole label, or a photo from your computer (**Open a picture…**).

- You get the biggest colour first, then the biggest one that is clearly a *different*
  colour, and so on. Lighter and darker shades of one area (the lit and shaded side of a
  wall, the grain of a table) count as one colour, so a small lid or label gets a place
  before a third shade of the background does. Spare places go to shades only once every
  distinct colour has one. Each colour is one the picture really has, never a blend of two
  areas, with its share of the picture.
- **Colours** sets how many (2–10). **Favour vivid colours** weights pixels by how colourful
  they are, so a small bright accent can beat a large dull background.
- Each colour's dot shows where it was found. Select a swatch and click the picture to take
  the colour there instead, or type a hex value. **Make a scheme from this colour** takes an
  extracted colour to the other side as the base.

**Into the library.** Give the palette a name and choose where it goes: **A new
collection** (named after the palette), or a collection you already have — a brand kit.
Colours the collection already has a swatch of are not added twice, and the swatches are
named after the palette ("Sea glass 1", "Sea glass 2"…). The Assets panel then opens on
that collection, and the swatches work like any other: drag one onto a layer, or
double-click to colour the selection.

## Focus Stack

**File ▸ Focus Stack…** makes one picture that is sharp throughout out of several frames
of the same subject focused at different depths — the way to get a whole product sharp
when one exposure can't hold it. With two or more picture or pixel layers selected,
**Edit ▸ Auto-Blend Layers…** opens it on those.

- **Frames**: add up to 16 picture files (or drop them on the dialog), or start from the
  selected layers. Files are sorted by name, as a camera numbers them; the arrows reorder.
  The first frame becomes the bottom layer, the base.
- **Auto-align the frames** (on): refocusing changes a lens's magnification a little, and
  a tripod gets nudged, so each frame is scaled, turned and shifted onto the middle one.
  Frames are first placed by the features they share, then corrected by comparing the
  pictures themselves from small to large — which still works when two frames are sharp in
  quite different places — to a fraction of a pixel. A frame that isn't the same picture is
  left where it is, and named. Switch it off for a focusing rail or frames already aligned.
- **Sharpness threshold** (0–100, 15 to start): how sharp a spot has to be to choose its
  own frame. Clear detail takes the frame that is sharpest there; plain areas, where
  nothing tells the frames apart, follow the detail near them rather than flickering
  between frames on noise. **Lower** it and more pixels decide for themselves (at 0, every
  one: the most detail, and speckle in plain areas); **raise** it and the choice is made in
  broader, calmer regions (fewer halos, at the risk of fine detail between regions staying
  soft). It is measured against the stack's own sharpest parts, so one setting suits a soft
  stack and a crisp one.
- **Detail radius**: the neighbourhood sharpness is judged over. Larger is steadier on noisy
  frames; smaller follows fine edges more closely.
- **Feather**: how softly one frame gives way to the next in the masks.
- **Crop to the area every frame covers** (on): aligned frames don't quite cover each other
  at the edges; this trims to what they all share.
- **Hide the source layers**, when the frames were layers.

The result lands on top of the label as a group called **Focus stack**: one pixel layer per
frame, aligned, each with a **layer mask** — white where that frame is used. The group
shows the finished, sharp picture, and nothing is flattened: to fix a halo round an edge or
a ghost where something moved, paint on a mask (white to bring that frame in, black to let
the layers beneath show). The masks are made so the stack of layers comes out as exactly
the chosen blend; the bottom layer's mask is white throughout, so painting an upper mask
black always shows something. The editor says which frames, if any, are the sharpest
nowhere (their masks are black, and they can be deleted). One undo takes it all away.

Frames are read at up to 4000 px a side (less for many frames, to keep within what a
browser tab should hold) and the masks at up to 2048 px. It runs in the background and can
be cancelled.

## Style Transfer

**Filter ▸ Style Transfer…** (Pixel and Retouch workspaces) restyles a layer after a
reference image — a painting, a texture, a brand look — or one of nine built-in styles.

- **Style**: Oil paint, Watercolour, Ink sketch, Pop poster, Vintage print, Pastel chalk,
  Two-ink print, Kraft paper and Linen canvas are painted by the editor itself (no bundled
  artworks, nothing to download), or **Use your own image…**. A reference's *look* is
  taken, not what it shows; it is shrunk to 512 px and kept inside the filter.
- **Strength** (0–100 %, 60 to start) dials how far the layer is pushed; at 0 it is
  untouched. **Preserve colours** keeps the layer's own colours, so only lightness,
  brushwork and surface change (Linen canvas starts that way).
- **Shape the look**: *Simplify* gathers fine detail into still, brush-like areas;
  *Texture* is how much of the style's surface — brush marks, grain, weave — is laid on;
  *Mark size* (25–400 %) is the size of the style's marks relative to the layer.
- **Limit to**: the whole layer, the pixel selection (the default when there is one), or
  the layer's mask — to restyle just part of a label.
- **Apply as** (on a picture or pixel layer): a **smart filter** — the layer becomes a
  smart object, and the filter can be re-opened with a double-click, masked, hidden,
  re-ordered or removed — or straight into the **layer's pixels**. On a smart object it is
  always a smart filter; type and shapes are offered conversion first, as for any filter.

**Two ways it is drawn**

| | What it does | Needs |
|---|---|---|
| Built-in engine | Matches the style's colours (the optimal-transport map between the two colour distributions), palette, local contrast and surface, and simplifies detail with an edge-keeping filter. A *look* match: it does not re-draw the picture in the style's strokes. | Nothing: it runs in the browser, and is what the preview shows at once |
| **Render with AI** | The AI server's model re-draws the picture in the style | The local AI server and a style model (Edit ▸ AI models…) |

The AI model is the one the **profile** names for this computer, as for the other AI tools:

| Profile | Model | Notes |
|---|---|---|
| Lite | Neural style (VGG-19), 512 px | Runs without a graphics card: a minute or two per picture on a laptop CPU, about 1 GB of memory |
| Standard | Neural style HD, 1024 px | For a graphics card (4 GB); the same 575 MB download |
| Quality | SDXL + IP-Adapter (style) | Re-imagines the picture; needs 14 GB of graphics memory (7 GB with offloading). Fine detail such as small type is redrawn and can change |

With no server, or no model that fits, the built-in engine is what you get — the tool
always works. *Automatic* picks the highest of these that runs well here.

An AI rendering is **kept inside the filter**, so the filter is drawn without the server
from then on, survives a reload, and exports like anything else. Strength then *fades*
it; pushing past the strength it was made at, or changing the style, Mark size or the
layer's contents, needs **Render again** — until then the built-in engine draws the look,
and the dialog says so. The rendering is made at up to 1536 px and laid over the layer
with the layer's own fine detail put back, so edges stay sharp at print size.

## Sky Replacement

**Edit ▸ Sky Replacement…**, with one picture or pixel layer selected, finds the sky in
a product or outdoor shot, masks it, and puts a new sky behind it — the horizons lined up
and the foreground's colour and light matched so it doesn't look pasted in.

- **Finding the sky**: with the AI server running, its *Select by description* model finds
  it (the same one Select ▸ Sky uses). Without one, the built-in finder does: it places the
  sky border column by column, learns the sky's and the land's colours, keeps only sky
  that reaches the top of the photo (and patches seen through branches above the
  horizon), and then decides the edge at full size from the colours just either side of
  it — so no rim of the old sky is left round trees and rooftops. The dialog says which
  one found it. If no sky is found, **Replace sky** still sets everything up, to paint the
  sky in by hand.
- **Sky**: eight built-in skies (Clear blue, Fair clouds, Golden hour, Sunset, Twilight,
  Overcast, Stormy, Starry night), painted by the editor at the resolution the label
  prints at — *New clouds* draws another variation — or **Use your own picture…**. A
  picture of your own that has land in it is lined up by its own horizon; one that is all
  sky is taken as such.
- **Edge**: *Shift edge* takes in more sky (right) or keeps more of the photo (left);
  *Fade edge* softens the transition.
- **Sky fit**: the horizons meet by themselves; *Horizon* moves the new one up or down,
  *Scale* enlarges the sky, *Position* slides it, *Flip the sky* mirrors it.
- **Match lighting** (0–100 %, 50 to start): how far the foreground's colour and
  brightness move toward the new sky's. The change is measured from the old and new
  skies' average colours, in linear light.
- **Mask** view shows the sky in a red wash, to judge the edge before applying.

Nothing is baked in. The result is ordinary layers, in one undo step:

| Layer | What it is | To tweak it |
|---|---|---|
| Foreground lighting | Exposure, clipped to the photo | its Exposure slider, opacity |
| Foreground colour | Photo Filter, clipped to the photo | its colour, density, opacity |
| *the photo* | untouched pixels, with a new **layer mask** (white = photo, black = sky) | paint the mask, Select and Mask, disable it |
| Sky – *name* | a picture layer behind the photo, cropped to its box | move, scale, crop or replace it |

The mask lives on the photo, so it stays registered to the photo's pixels whatever is done
to the sky. After applying, the photo stays selected with its mask targeted, ready to
paint. If the photo already had a mask, *Keep the layer's own mask too* combines the two
instead of replacing it.

## Merge to Panorama

**File ▸ Merge to Panorama…** makes overlapping photos into one panorama. With two or
more picture or pixel layers selected, **Edit ▸ Auto-Align Layers…** opens the same
dialog with those layers already in it.

- **Photos**: drop them on the dialog or use *Add photos…* (up to 16). The selected
  layers are listed too, marked *From a layer*. Shoot from one spot, with each photo
  overlapping the next by about a third.
- **Layout**:
  - *Perspective* keeps the middle photo as it is and draws the others onto its plane.
    Straight lines stay straight but the ends stretch, so it suits panoramas up to
    about 100° across.
  - *Cylindrical* wraps the photos round a cylinder and unrolls it. Any width works and
    nothing stretches, but horizontal lines bow.
  - *Reposition* only moves the photos, never turning or stretching them. Use it for
    scans of a large flat original.
  - *Auto* picks Perspective for narrower panoramas and Cylindrical for wider ones. If
    Perspective would fold or overstretch a photo, Cylindrical is used instead and you
    are told so.
- **Blend images together** finds a seam through each overlap that follows where the
  two photos look most alike, so it goes round things rather than through them. The
  seams are then feathered.
- **Even out exposure and colour** gives each photo a gain per colour channel so the
  overlaps agree. The typical photo keeps its exposure and the odd one out is brought
  to it. What is left after that (vignetting, a sky brighter at one end) is smoothed
  away from each seam, so no step shows.
- **Auto-crop to a clean rectangle** crops to the largest rectangle the photos fill,
  with no empty corners.
- *Hide the layers it is made from* (shown when some photos are layers) hides the
  originals rather than deleting them.

The result lands on top of the label as a group called **Panorama**: one pixel layer per
photo, warped into place and fitted inside the label. Each layer has a **layer mask**,
and the masks do the blending. Paint on a mask to move a seam or bring back something
that moved between shots; the stack adds up exactly to the blend. Without blending, the
layers are just lined up and stacked. The whole merge is one undo step. A photo that
overlaps none of the others is left out, and you are told which one.

The panorama is at most 4,000 px on its longer side, the largest a pixel layer holds.
Each photo is read at no more than that needs (up to 2,400 px). The work runs in the
background job pool, with a progress bar and *Cancel*.

## Image Trace

**Image ▸ Image Trace…** (also in the right-click menu of a picture, a pixel layer or a
smart object) turns pixels into vector shapes — an imported logo or a scan of artwork
into layers that scale to any size, recolour and reshape. The dialog's preview *is* the
trace, redone as the settings change, so what **Trace** puts on the label is exactly
what is shown.

| Setting | What it does |
|---|---|
| **Preset** | Starting points: Black and white logo, Line art / sketch, Silhouette, 3 / 6 / 16 colours, Shades of grey. |
| **Mode** | **Threshold** — black and white: everything darker than the *Threshold* (1–255) is the shape; *Invert* traces the light areas instead. **Greys** — posterize to 2–16 evenly spaced greys. **Colour** — posterize to 2–16 colours picked from the picture itself. Each grey or colour is a layer. |
| **Detail** | How closely the paths follow the picture. Low gives few, tidy anchor points (a circle is two); high follows it to within half a pixel. |
| **Smoothing** | Evens out rough pixel edges before outlining — scans, JPEG fringes, ragged edges. |
| **Corners** | How readily a turn becomes a corner point rather than a curve. |
| **Ignore specks under** | Leaves out areas smaller than so many square pixels: dust and noise. |
| **Ignore white** | Leaves the paper out, so only the artwork becomes shapes and the label shows through around it. |
| **Stack colours** | Each colour also lies under the colours above it, so no hairline gap can show between them; the paper under a logo is one plain shape. Off cuts the colours to fit side by side. |

- **Preview**: *Result*, *Outlines* (the paths over the faded original) or *Original*; Fit,
  2× and 4×. Under it are the colours of the result: click a swatch to **recolour** it,
  untick one to **leave it out**. The line below counts colours, paths and anchor points —
  the number to watch when trading fidelity for tidy paths.
- **Output — Shape layers**: one real vector shape layer per colour, named after its
  colour, in a group when there are several, just above the original — which is hidden
  (*Keep the original*) or replaced. Each is an ordinary shape layer: change its fill
  and stroke in Properties, reshape it with the Direct Selection tool (A), add styles,
  combine it with other shapes. On the canvas a click picks the layer whose colour is
  under the pointer, not merely the box on top.
- **Output — Paths**: one path per colour in the Paths panel, to fill, stroke, load as a
  selection or use as a vector mask. The picture itself stays as it is.
- Straight sides come out as straight sides and corners as corner points — a blunted
  (anti-aliased) corner is put back where its two sides meet — and the in-between
  colours of anti-aliased edges are not outlined as shapes of their own.
- The whole trace is one undo step. A layer that is rotated, flipped, cropped or masked
  is traced as it shows, and the shapes land exactly on it. Settings are remembered.

Pictures are traced at their own resolution, up to 1400 px on the longer side (small ones
are enlarged to 400 px first). A colour holds at most 500 shapes — the dialog says when
the smallest were left out — and a design 200 layers. A photograph at 16 colours and
full detail can run to many thousands of anchor points, which the dialog warns about:
the label gets slower to draw and to save.

## Filter graph

**Filter ▸ Filter graph…** (also in a smart object's right-click menu and on its *Smart
Filters* row in the Layers panel) opens a smart
object's filtering as a graph of nodes instead of a list. A layer that isn't a smart
object yet is converted first, so nothing in it is ever changed. Pictures flow left to
right, and every node shows its own picture, so what each step does is seen where it
happens.

| Node | What it is |
|---|---|
| **Contents** | The layer's own contents, untouched. |
| **Layer** | Another layer of the design — where it lies on the label, or stretched to fill this one. Drawn even when hidden, so a texture or a mask can be kept out of sight. |
| **Mask source** | This layer's filter mask or layer mask, a saved selection (alpha channel), or the current selection kept in the node. A grey picture: it can go through filters (blur to feather, Levels to tighten) like any other. |
| **Filter** | Any filter of the Filter menu, with its own dialog (double-click), blend mode and opacity. |
| **Adjustment** | Any adjustment — Curves, Hue/Saturation, Black & White… — or a fill (Solid Color, Gradient, Pattern), set in the panel on the right. |
| **Blend** | *Top* laid over *Base* with a blend mode and opacity, like a layer over the layers beneath. |
| **Mask mix** | One picture where a mask is white, another where it is black. Any picture can be the mask (its brightness is used); leave *Where black* empty to cut out. |
| **Output** | What the layer shows. |

- **Wire** by dragging from the dot on a node's right edge to an input (or the other way).
  An input takes one wire; an output feeds as many as you like — that is a **branch**.
  Drop a wire on empty space to add a node already wired. Loops are refused.
- **Add** with *Add node* or **A**: a searchable list. With a wire selected the node goes
  on that wire (double-click a wire does the same); with a node selected it branches off it.
- **Reorder** by dragging a node onto another wire: it leaves where it was (the chain
  closes up behind it) and joins there.
- **Disable** with the eye on a node, or **B**: a bypassed node passes its main input
  straight through. **Delete** closes the chain behind the node; **Ctrl+D** duplicates.
- The panel on the right shows the selected node larger, its settings, and each of its
  inputs as a list to pick from — the whole graph can be wired from the keyboard.
- *Tidy up* lines the nodes up in columns; the wheel pans, Ctrl+wheel zooms, **F** fits.
- Every change is an undo step (Ctrl+Z works in the editor) and shows on the label at
  once. Only what a change is upstream of is drawn again, and a branch used twice is
  drawn once.

A layer with a graph shows one **Filter graph** row in the Layers panel in place of a row
per smart filter; its eye still switches all the filtering off. Filters added from the
Filter menu go on at the end of the graph. A graph that is a plain chain can be turned
back into a list of smart filters (*Back to a filter list*). Graphs are saved with the
design; one holds up to 48 nodes.

- Adjustment nodes are drawn the way adjustment layers are, by the browser. Equalize is
  not offered: it is worked out from the layers beneath an adjustment layer.
- A layer input ignores this layer's rotation: it is taken through the unrotated box.

## Copy, paste and clear layer styles

A layer's style can be copied whole and put on other layers. "Style" means
everything the Layer Style dialog edits: the layer's **opacity**, its **blend
mode**, **fill opacity**, channels, knockout and **Blend If**, and **every
effect** — all its strokes, drop and inner shadows, outer and inner glows,
bevel & emboss, satin, and the colour, gradient and pattern overlays, each
switched on or off as it was. The layer's content, size, mask and the image
adjustments listed under an image layer stay its own.

- **Right-click a layer ▸ Copy Layer Style** (or **Layer ▸ Layer Style ▸ Copy
  Layer Style**). It is greyed out when the layer has no style.
- **Paste Layer Style** puts the copied style on every selected layer at once,
  in place of their own styles, as one undo step. The menu says whose style it
  is: *Paste Layer Style (from “Title”)*. The copied style lasts the session
  and can be pasted on any open design. A selected group pastes onto every
  layer in it.
- **Clear Layer Style** strips the selected layers back to plain: no effects,
  normal blending, 100% opacity. Greyed out when there's nothing to clear.
- **Alt-drag a layer onto another** in the Layers panel to copy its style
  there. The target row is outlined and tagged *Copy style here*, and nothing
  moves in the stack. Without Alt, or from a layer with no style, the drag
  reorders as usual.
- **Drag a layer's fx badge onto another** to move its style there (the first
  layer is left plain); hold **Alt** to copy it instead. This also works
  while the Layers panel is filtered.

Adjustment layers have no pixels of their own, so they take only the blend
mode and opacity of a pasted style. Effects that use the global light follow
the light of the design they are pasted on.

The logic is in `src/lib/styleClipboard.ts`.

## Files that can't be opened

Every file that comes in — **File ▸ Open project…**, **File ▸ Import…**,
**Place Embedded…**, **Replace image…**, a smart object's **Replace
Contents…**, a file dropped on the canvas, a paste, and the pictures the photo
tools and Data Merge take — is checked all the way through **before anything
changes**. A file that can't be used is refused with a message that names it and
says what's actually wrong, and the editor is left exactly as it was:

- **What it really is**, from its first bytes, not its name: *"Couldn't open
  “photo.png”: it's a PNG picture, not a label project. To put a picture on a
  label, use File ▸ Place Embedded…"*. The same goes for PDFs, Photoshop files,
  ZIP archives, fonts, text files and so on. HEIC, TIFF and Photoshop pictures
  are named as kinds browsers can't show, with a suggestion to save them as JPG or PNG.
- **Cut short or damaged.** A project or design file that *ends early* (an
  unfinished save, download or copy) is told apart from one *damaged inside*.
  Pictures are checked for being whole: a PNG must reach its end chunk with every
  checksum right, and a JPEG, GIF, WebP or BMP its end marker or stated length.
  Browsers happily draw the top half of a cut-off picture, so without this
  check it would have come in half grey.
- **Not what it claims.** JSON that isn't label designs (a `package.json`, `{}`)
  is no longer imported as an empty "design". A project saved by a newer version
  of the editor is refused rather than read wrong. Exported designs picked in
  Open project point you to Import, and a layer of a type the editor doesn't
  know is left out rather than turned into an empty text layer.
- **Too big to handle.** Over 300 MB for a project or design file, 100 MB or 100
  megapixels for a picture, or 8 MB or 50,000 parts for an SVG is refused up
  front, rather than freezing the page while it's read or drawn.
- **Forgiving where it can be.** Files saved with a byte-order mark or in UTF-16
  open as normal, and a gzip-compressed project is unpacked and opened.
- **Nothing left half-done.** No confirmation is asked for a file that can't be
  opened, a bad picture never replaces a good one, and the Palette keeps the
  picture it had. Fonts are checked to actually load before they're added, and
  the dictionary, script and CSV pickers refuse files that aren't text.

As a last safety net, if something that came in still can't be drawn, that
step is undone at once, with a message, rather than leaving a blank page. Any
other drawing failure shows a panel offering **Undo the last change**, **Try
again** or **Reload**.

A project whose fingerprint doesn't match (edited outside the editor, or
partly damaged) still opens, as before, with a warning to check that
everything is there: everything in it is checked and repaired on the way in.

The checks live in `src/lib/fileKind.ts` (what a file is, size limits),
`src/lib/pictureFiles.ts` (pictures) and `src/lib/documentFiles.ts` (projects
and designs).

## Pasting a picture

Copy a picture — a screenshot, **Copy image** in a browser, an image file in
your file manager — and press **Ctrl+V** (**⌘V** on a Mac), or choose
**Edit ▸ Paste**. It goes in as a new layer:

- **Where you're looking.** It's centred on the part of the label in view,
  so zoomed in on one corner, it lands in that corner rather than off-screen.
  It comes in at its natural size, scaled down to fit 80% of the label if it's
  bigger, and always wholly on the label.
- **Named, selected, one undo step.** A screenshot or copied picture is called
  *Pasted image*; a file copied from your file manager keeps its own name. The
  new layer is selected, and the paste is one step, *Paste image*, in the
  history.
- **Paste twice, see two.** Pasting the same picture again puts the copy a
  step down and to the right, so it doesn't hide exactly on top of the first.
- **From web pages too.** If what you copied is the page's markup for a
  picture rather than the picture itself, the picture is fetched from its
  address. Some sites don't allow that: you'll be told, and right-click ▸
  **Copy image** on the page always works. Copied text that merely has a
  picture in it (a paragraph with an icon) is left alone.

Ctrl+V pastes into a text field when you're typing in one, and does nothing
behind an open dialog or with only text on the clipboard. Safari sends no
paste event for ⌘V when nothing editable has focus, so there the editor asks
for the clipboard itself, and Safari may show a small **Paste** button to
confirm. Edit ▸ Paste always asks: the first time, the browser may ask your
permission to read the clipboard.

The reading is in `src/lib/clipboardImages.ts`; placing is shared with
drag-and-drop (`placeFiles` in `src/App.tsx`).

## Dragging images in from the desktop

Drag image files from a folder or the desktop onto the canvas and they become
new layers, named after their files.

- **While you drag over the canvas** a dashed frame lights up round the work
  area and says what letting go will do: *Drop to add the image as a new
  layer*, *Drop to add 3 images as new layers*, and — when other kinds of file
  are in the drag — how many will be skipped. If nothing in the drag is an
  image the frame turns red (*Only images can be dropped here*), the pointer
  shows "no drop", and nothing happens if you let go.
- **One image** lands centred where you dropped it, at its natural size, scaled
  down to fit 80% of the label if it is larger. Dropped at the label's edge or
  out on the dark area around it, it is nudged just far enough to lie wholly
  on the label. Dropped on an empty image placeholder, it fills that instead.
- **Several images** are all added, side by side in a tidy grid around the
  drop point so none hides another, stacked in the order given, all selected,
  and as one undo step.
- **Anything that isn't an image is left out, by name**, in one message, and
  the images in the same drop still go in. That includes a file that is an
  image in name only (a renamed document, an empty or damaged file): it is
  turned away rather than added as a blank layer. Folders are turned away too.
- **Missing the canvas is harmless.** A file dropped on a panel, the toolbar
  or Home does nothing, rather than the browser opening it in place of the
  editor.

Formats: JPG, PNG, GIF, WebP, AVIF, SVG (which comes in as editable shapes)
and BMP. Exported designs (`.json`) and projects dropped on the canvas are
imported, as before.

Before a drop, a browser tells a page only how many files there are and their
types, and some (Firefox) not even the types. So the highlight turns a drag
away only when every file is plainly something else; anything it can't judge
is let through and checked by its contents once dropped. The pieces:
`src/lib/imageDrop.ts` (what a drag carries), `placementFor` / `placementsFor`
and `inspectImage` in `src/lib/imageFiles.ts`, `src/lib/fileDropGuard.ts`, and
`placeFiles` in `src/App.tsx` (shared with paste and File ▸ Place Embedded…).

## Unsaved work: warned before it's lost, and only then

The editor keeps your work by itself: every change is written to this browser
within a moment, and closing a document tab never deletes the design (it
stays on Home and under File ▸ Open design). So closing a tab, reloading or
closing the window normally just happens, with no questions.

It asks first only while something exists nowhere else:

- **An edit in progress, not yet applied** on that document: a Free Transform
  or Content-Aware Scale that has moved something, an image or label crop
  you've drawn, or a filter dialog or workspace (Liquify, Puppet Warp,
  Camera Raw, Vanishing Point, Blur Gallery…) whose settings you've changed.
  Just opening one, or putting its settings back, doesn't count.
- **Changes this browser refused to store** (it's full) that autosave hasn't
  caught yet.
- **Edits to a shared project made while the connection is down**, which wait
  in memory until it comes back.

Closing a tab over an edit in progress opens a small dialog listing what would
be lost, with **Keep editing** (also Esc, or a click outside) and **Discard
and close**. Closing a tab over anything else doesn't ask: the design and its
changes are already kept. Reloading or closing the window while anything is at
risk brings up the browser's own "Leave site?" prompt. Browsers don't let a
page choose that prompt's wording, and only show it once you've clicked or
typed in the page.

For new code: report what would be lost with `useUnsavedWork(() => … ? { what, document } : null)`
(`src/components/useUnsavedWork.ts`). The check runs only when a tab closes or
the page is leaving, never on render. `document` is the design's
`documentKey`, or `null` for something only leaving the page loses. The
registry is `src/lib/unsavedWork.ts`.

## Toasts: how something went

Anything that takes a while and finishes out of sight — an export, a batch,
an AI tool — says how it went with a toast at the foot of the window:

- **Success** (green tick): it worked, e.g. *Exported Jar.png (48 KB).*
- **Error** (red warning): it didn't, and why.
- **Info** (blue "i"): something worth knowing, e.g. a tip or "select a layer first".

A toast leaves on its own after about four seconds (seven for an error, a
little longer for a long message). Resting the pointer on one keeps it there
until the pointer leaves; the × sends it away at once. Several at once stack,
newest lowest, up to four — past that the oldest make room, errors last. The
same message sent again while it still shows is not stacked twice: its time
starts over.

Every message the editor already gave through `notify` in `App.tsx` is now a
toast, so they all stack instead of replacing one another. Export (the Export
dialog, GIF, motion and the JSON exports), a finished batch and Remove
Background report as successes.

To use it from new code, call `notify("success" | "error" | "info", message)`
(hooks and dialogs receive it as a prop). The pieces: `src/lib/toasts.ts` (the
list and the timings), `src/components/useToasts.ts`, and
`src/components/Toasts.tsx` (the stack).

## Reset to defaults

The settings-heavy dialogs carry one shared **Reset to defaults** button. One
click puts every control in the dialog back to its default value; while
everything is already at its default the button is disabled (and its tooltip
says so), so it is clear there is nothing to reset. Putting the controls back
by hand turns it off again too.

It is on: every filter dialog (including extension filters and a smart
filter's blending options), every adjustment, each effect in the Filter
Gallery, Camera Raw, Image Trace, Style Transfer, Sky Replacement, Focus
Stack, Merge to Panorama, Pattern Maker, Export, New Guide Layout, and the
Layers and Info panel options. On the Layer Style pages the existing *Reset to
Default* (the partner of *Make Default*) is disabled the same way.

What it leaves alone, on purpose:

- **What you chose to work on** — which sky, which photos, which style or
  pattern source. Only the settings are reset.
- **A noise filter's seed.** The grain pattern is not a setting, so a reset
  keeps the grain you have rather than rolling a new one.
- **Equalize** has no settings of its own, so its button is always off.
- **Export** goes back to the export's own defaults, not to what you used
  last time.
- Dialogs whose *Reset* means "back to how this opened" (Image Size, Layer
  Style, Content-Aware Scale) keep that meaning, and the pin-and-mesh
  workspaces (Liquify, Puppet Warp, Blur Gallery, Vanishing Point) keep their
  own restore tools.

For a new dialog: render `ResetToDefaults` (`src/components/ResetToDefaults.tsx`)
with `atDefaults={sameSettings(current, defaults)}` — `sameSettings`
(`src/lib/sameSettings.ts`) compares by value and takes a list of keys that are
not settings (`["seed"]`, `["id"]`).

## Memory & scratch disks

**Edit ▸ Memory & scratch disks…** (or the *Memory* read-out at the right of the status
bar) measures memory when you open it, and again each time you press **Refresh**. Every
figure shows its change since the check before.

- **Usage** — this tab's JavaScript heap (Chrome, Edge and other Chromium browsers only),
  decoded pictures on screen, all projects (every project is in memory, open in a tab or
  not), the undo history in memory and on scratch disks, unused AI results, and what is
  saved in browser storage. With the AI server running: its process memory, loaded
  models, graphics memory and the computer's free memory.
- **Scratch disks** — apart from the most recent undo steps (10 by default), the undo
  history moves its images out of memory onto scratch disks and reads them back when you
  undo that far. Switch on as many disks as you like and order them. They fill in order:
  a disk counts as full when its free space would drop below *Keep free on each disk*
  (1 GB by default), and the next one takes over. Switching a disk off or reordering takes
  effect immediately, and data already on a disk stays readable.
  - *Browser storage* (IndexedDB) is always available and on by default.
  - With the AI server running, every drive on the computer is listed with its free
    space, and you can add any folder by its full path. RAM-backed file systems such as
    `tmpfs` are never offered. Undo steps on these drives are lost if the server stops.
  - Scratch files are deleted when the tab closes (browser storage) or the server stops
    (other drives). **Edit ▸ Clear undo history** frees both memory and scratch space.
- **Tips** — recommended practices, in the editor and on the computer. Tips about what
  the latest check found come first, with the numbers: an undo history holding a lot of
  images, a picture far larger than it prints at 300 dpi, unused AI results, loaded
  models, low free memory. Some have a one-click fix (clear undo history, clear unused
  results, unload models). **Help ▸ Reduce memory use…** opens this page.

## Architecture

```
src/lib/autoLayout/  auto layout frames (pure TypeScript, unit tested)
  model.ts             what a frame and a frame child hold; what a saved file may hold
  engine.ts            reflowFrames(prev, next): reads what an edit meant, lays every frame out
  commands.ts          make a frame from an arrangement, remove, pin, background
  measure.ts           type measured in the browser (point size, paragraph height at a width)
src/lib/settle.ts    what every edit ends with: point text refitted, frames laid out
src/lib/selection/   pixel selection engine (pure TypeScript, unit tested)
  mask.ts              selection type, combine/invert, grid ↔ mm
  shapes.ts            anti-aliased polygon / ellipse / brush-stroke rasteriser
  morph.ts             exact distance-transform expand/contract, feather, smooth, border
  wand.ts              magic wand, classic quick selection
  refine.ts            Select and Mask (guided filter edge refinement)
  contour.ts           marching-ants outline (closed loops)
  compose.ts           renders the label/layers to pixels for analysis and AI input
  useSelection.ts      selection state, tool gestures, AI selection commands
src/lib/masks.ts     layer masks: geometry (rotation, crop, flips), CSS, storage
src/lib/barcode/     barcode layers
  qr.ts                QR Code encoder: versions 1–40, four error levels, numeric / alphanumeric / byte (pure)
  linear.ts            Code 128 (sets B and C) and EAN-13 as rows of modules (pure)
  index.ts             the kinds; a code's value (typed, tied to a layer or the serial number); layout in
                       whole modules; what would stop it scanning (pure)
  run.ts               every label of a print run checked: codes that can't be made, or come out too fine
  print.ts             staying vector on paper: which codes step out of the Grayscale filter, why one can't
src/components/BarcodeFields.tsx   the Properties panel's Code tab
src/lib/crop/        the Crop tool on the canvas
src/lib/artboards.ts artboards: the designs of one document — adding, copying at a size, order, output counts (pure)
src/lib/scripting/   scripts and extension commands: the document API inside the sandbox (guestApi.ts), what goes in
                     and what is believed of what comes out (session.ts), running one (engine.ts), saved scripts
                     (store.ts), the console's log (runs.ts), the written reference (reference.ts), examples
src/lib/extensions/  the extension API: what an extension may declare (api.ts), the sandbox (sandbox.ts, guest.ts),
                     one running extension with its time limits (host.ts), installing and switching (manager.ts),
                     filter stacks run in passes (pipeline.ts), a tool's stroke and its checked surface
src/lib/panorama/    Merge to Panorama: features, matching, RANSAC, layouts, seams, gains, masks (pure, unit tested)
  canvasCrop.ts        the box (handles, ratios), Straighten and its re-crop, the stage (label + what hangs
                       over it), and the cropped design: layers, guides, paths, selection (pure)
  pixels.ts            Delete cropped pixels: what the canvas keeps of a layer, and cutting it down
  useCanvasCrop.ts     the crop in progress, applying it as one undo step, Reveal All
src/components/CropTool.tsx   the crop box on the canvas: dragging, snapping, the thirds, the Straighten line
src/lib/imageSize/   Image Size and Canvas Size
  model.ts             units, the pixel rule (as Export's), the dialog's draft and every edit to it, what applying does (pure)
  resample.ts          the resampler: Lanczos, Mitchell, Keys cubics, bilinear, nearest; premultiplied, filtered when reducing (pure)
  scale.ts             a design at a new print size: boxes, type, borders, effects, styles, guides, paths, annotations, frames (pure)
  canvasSize.ts        the anchor, units, relative sizes and the crop box Canvas Size applies (pure)
  apply.ts             Image Size applied: scaled, pixel layers and masks resampled in the job pool, channels and selection moved
src/components/ImageSizeDialogs.tsx   the Image Size and Canvas Size dialogs
src/lib/animation/   frame animation (the Timeline panel)
  frames.ts            frames as snapshots of layer visibility and position; add, duplicate, move, delete, select (pure)
  gif.ts               the GIF encoder: 256 colours a frame (exact, or median cut), LZW, the file's blocks (pure)
  export.ts            draws each frame and has the job pool encode it; joins the file
  useAnimation.ts      the panel's commands, and playing the frames on the canvas
src/lib/spelling/
  text.ts              words, verdicts, issues in check order, fixes, case matching, settings (pure)
  core.ts              the Hunspell dictionaries through nspell, one per language
  spellWorker.ts       the spell check worker; engine.ts asks it (or the page, without workers) and keeps verdicts
  dictionaries.ts      where each language's dictionary files are (fetched when first used)
  userDictionary.ts    the custom dictionary and the CAPITALS preference, kept in the browser
  useSpelling.ts       spell check for the active design: issues, the walk through them, every fix
src/components/SpellingPanel.tsx      the Spelling panel
src/components/spellingHighlights.ts  the underlines on the canvas, and what is under a right-click
src/lib/slices.ts               slices: dividing, from guides, reading order, names, kept on the label through a crop (pure)
src/components/SliceTool.tsx    the Slice tool on the canvas; SliceOptions.tsx its options bar
src/lib/paths/boolean.ts        unite / subtract / intersect / exclude on outlines, exactly, from their own curves (pure)
src/lib/paths/combineShapes.ts  combining shape layers into one; merging a layer's components
src/lib/channels/    the Channels panel
  channels.ts          what is shown and targeted (view state), one channel of a picture, an edit held
                       to some channels, stored alpha channels (pure)
  paint.ts             an alpha channel as a paint target; writing a stroke into the targeted channels
  useChannels.ts       the view per document; saving, loading, duplicating and deleting alpha channels
src/lib/textLayout.ts   type: the CSS a typography becomes, paragraphs, point text, type on a path
src/lib/color/oklch.ts  OKLCH conversions and bringing colours into gamut
src/lib/color/palette.ts colour schemes on the painter's or the light wheel, nudged swatches
src/lib/color/extract.ts the distinct main colours of a picture
src/lib/warpText.ts     warp for type: preset settings kept true to the box, and the mesh that draws type warped
src/lib/typography.ts   reading a typography back (clamped; optional settings kept only when on)
src/lib/retouch/     the Clone Stamp, Spot Healing Brush, Dodge, Burn and Sponge
  settings.ts          their options and how stored ones are read back (pure)
  tone.ts              Dodge, Burn and Sponge: ranges, Exposure, Protect Tones, Vibrance, their options (pure)
  clone.ts             where a brushed point copies from: source, aligned anchor, scale/rotate/flip (pure)
  heal.ts              spot healing: proximity match, texture, content-aware, the healing membrane (pure)
  source.ts            what they sample (the layer, or the label from it down or all of it) in any target's pixels
src/lib/smartObjects.ts  smart objects: convert, linked sources, Convert to Layers, contents tabs (pure)
src/lib/smartRender.ts   filtered smart objects: rasterise contents, run filters, cache by identity
src/lib/filterOps.ts     filters on layers (smart or destructive), filter masks, Rasterize
src/lib/colorMode.ts     Image ▸ Mode: colour modes, what the Filter Gallery needs, converting
src/lib/color/       colour management
  spaces.ts            the working space (sRGB) and the connection space: XYZ and L*a*b* under D50, Oklab, ΔE (pure)
  condition.ts         a print condition: device values for a colour, the colour device values print as
  press.ts             the built-in conditions: ISO 12647-2 coated and uncoated as Neugebauer models, separations (pure)
  icc.ts               ICC profiles read as print conditions: the lookup tables each way, the paper white (pure)
  proof.ts             a colour proofed exactly; the 33³ table pictures go through; the gamut check; separating to inks (pure)
  srgbProfile.ts       the working space as an ICC profile, for the files the editor writes (pure)
  designColors.ts      the flat colours a design uses, and swapping them (pure)
  profileStore.ts      loaded ICC profiles, kept in IndexedDB
  useColorManagement.ts  the conditions on offer, the one in use and its table; prefs.ts what the workspace remembers
src/components/ProofOverlay.tsx      the label as it prints, drawn over the live label on the canvas
src/components/ProofSetupDialog.tsx  View ▸ Proof Setup…
src/lib/filters/
  noise.ts             Add Noise, Despeckle, Dust & Scratches, Median, Reduce Noise (pure)
  sharpen.ts           Smart Sharpen, with light and dark halo control (pure)
  blur.ts              Average, Blur, Blur More, Box, Gaussian, Lens, Motion, Radial, Shape, Smart, Surface (pure)
  blend.ts             blend modes and mask mixing on pixels
  galleryCatalog.ts    the Filter Gallery's folders and 47 filters, with their controls (pure)
  galleryEngine.ts     the 47 filters on pixels: Kuwahara painting, textures, cells, strokes (pure)
  filterGallery.ts     Filter Gallery settings and its stack of effect layers (pure)
  index.ts             the filter catalogue: names, defaults, limits, how far each reaches
  stack.ts             runs one filter, or a stack of them, over pixels (pure)
  liquify.ts           Liquify's settings, tools and face sliders; packing the warp mesh for saving (pure)
  liquifyEngine.ts     the warp: brush dabs on the mesh, the freeze mask, face moves, drawing it (pure)
  vanishingPoint.ts    Vanishing Point's settings, tools and limits (pure)
  vpGeometry.ts        planes in space from four corners, torn-off planes, the unfolded surface (pure)
  vanishingPointRender.ts
                       replays the edits on the planes: clone, paint, copies, pasted pictures, heal (pure)
  vpExport.ts          the planes as DXF and 3DS
  meshWarp.ts          draws a picture through a triangle mesh: what both warps below end in (pure)
  puppetWarp.ts        Puppet Warp's settings and modes; packing its mesh for saving (pure)
  puppetWarpEngine.ts  the mesh over what is drawn, and the as-rigid-as-possible solver that bends it (pure)
  perspectiveWarp.ts   Perspective Warp's planes: the map they make, joining, straightening (pure)
  perspectiveWarpRender.ts
                       the planes' map as a fine grid, drawn (pure)
  cameraRawRender.ts, filterGalleryRender.ts
                       the doors to the two big engines, kept out of the startup code
  runner.ts            runs a stack through the job pool (below)
src/lib/jobs/        heavy pixel work off the main thread
  pool.ts              a pool of Web Workers: priorities, cancellation, progress; inline where there are none
  pixelWorker.ts       a pool worker
  tasks.ts             the jobs: render (decode → room → filter stack through the mask → trim → PNG),
                       Content-Aware Fill, decode, encode, convert (batch), gifFrame (one frame of an
                       animated GIF) (pure; what pulls in every engine)
  codec.ts             decoding and PNG encoding with OffscreenCanvas, for workers
  render.ts            the main thread's side: renderPixels, decodePixels, encodePng, with <canvas> fallbacks
  progress.ts          how an engine's loop reports how far it is (reportProgress, progressSpan)
  activity.ts          what the editor is busy with, for components/ActivityIndicator.tsx
src/components/warp/stageWorker.ts, stageSurface.ts
                       the warp workspaces' picture, drawn in a worker on their own canvas (OffscreenCanvas)
src/lib/lazyComponent.tsx  components whose code loads on demand (components/lazy.ts lists them)
src/lib/layerOps.ts  selection × layer operations (mask from selection, Ctrl+J, …)
src/lib/layers.ts    the layer tree over a flat array: groups, moves, and where a drag in the panel lands (pure)
src/i18n/            the editor's language
  index.ts             the locale in use; tr / trRich (messages by key); perLocale; switching, remembering, starting
  message.ts           ICU messages: values, plurals, selects — compiled once, filled in on demand (pure)
  format.ts            numbers and dates as the locale writes them; reading a number a person typed
  locales.ts           the languages there are; matching a browser's; the pseudo-locale
  locales/*.json       the catalogues: en.json is the original
  sweep.ts             for tests: what is on screen that did not come from the catalogue
scripts/i18n/        extract.mjs (hardcoded text → catalogue), catalog.mjs (unused / missing / untranslated keys)
src/lib/theme.ts     the appearance (mode, accent, density, corners, canvas, component styles) as CSS variables and
                     data- attributes on the root element; saved themes; contrast checks (pure, plus the hook)
src/components/AppearanceDialog.tsx  Appearance & workspace: the Theme, Components and Workspace tabs
src/lib/workspace.ts panel layout (docked / floating / icon / tab groups), where a dragged panel drops, snapping; Layers panel options
src/lib/workspaces.ts named workspaces: the presets, saving, switching, "changed since" (pure)
src/components/LayerList.tsx, LayerThumb.tsx   the Layers panel's rows and their live thumbnails
src/components/Dock.tsx, usePanelLayout.tsx    dock columns, icon strips, floating panels, tab groups and dragging between them
src/components/WorkspaceDialogs.tsx             the workspace switcher, New workspace… and Manage workspaces…
src/components/Retouch.tsx, RetouchOptions.tsx  Clone Stamp, Spot Healing and the toning tools on the canvas (strokes, Alt-click source, overlay) and their options
src/lib/ai/
  types.ts             capabilities, request/response shapes, the AiProvider interface
  http.ts              provider for the local server (sync calls + job queue, cancel)
  regions.ts           which part of the label a model sees, at what resolution
  useAi.ts             connection, model catalogue, the running job
  useGenerative.ts     fill / remove / expand / generate / similar / edit / variations
src/lib/scratch/
  pager.ts             moves old undo steps' images to scratch disks and back (pure)
  store.ts             scratch disks: browser (IndexedDB) and server drives, fill order
  useScratch.ts        keeps disks, settings and the AI server in step
src/lib/project/
  format.ts            the project file: envelope, checksum, versions; big strings in or beside it (pure)
src/lib/autosave/
  disks.ts             where autosaves go: IndexedDB, files through Tauri's fs plugin, memory (tests)
  store.ts             versions on a disk: shared pictures, which are kept, crash-safe write order
  session.ts           whether the session before this one closed properly
  useAutosave.ts       saving after changes, recovery at start-up, the versions list
src/lib/memory.ts    memory measurement (heap, designs, image sizes from headers)
src/lib/memoryTips.ts recommended practices built from a measurement
ai-server/           Python (FastAPI) model server with a pluggable registry
```

### Adding models

- **Another model of a supported kind** (a different SAM, an SDXL fine-tune, …): add
  an entry to `ai-server/models.toml`. It appears in the editor's model picker.
- **A new architecture**: drop an adapter file into `ai-server/label_ai/adapters/`
  implementing the capabilities it serves — see the server README.
- **A new kind of backend** (in-browser ONNX, another local runtime): implement
  `AiProvider` from `src/lib/ai/types.ts` and pass it to `useAi`.

### Performance

- **Startup** loads only what opening a design needs. The filter engines run in the
  worker, and the big dialogs (Camera Raw, Blur Gallery, Filter Gallery, Liquify, Vanishing
  Point, Puppet Warp, Perspective Warp, Layer Style, Memory, Models, New project, adjustment editors) are separate files,
  fetched in the background once the editor is idle or the first time one opens. Add a dialog to
  `src/components/lazy.ts` to give it the same treatment; `src/test/startupCode.test.ts`
  fails if startup code imports an engine or one of these dialogs directly.
- **Heavy pixel work runs in a pool of Web Workers** (`src/lib/jobs`), up to four,
  started as needed. A layer is decoded, given room, filtered, trimmed and compressed
  to a PNG entirely in a worker (OffscreenCanvas); the main thread only sends the
  request and receives a data URL. Jobs have a priority — a dialog's live preview
  (`interactive`) goes before a command (`user`), which goes before smart filters
  re-rendering (`background`), and background work never takes the last free worker.
  A job takes an `AbortSignal`: a queued one is dropped, a running one stops at its next
  pause or has its worker terminated and replaced. Engines report progress with
  `reportProgress(fraction)` from their outer loop (free when nobody listens); wrap long
  work in `withActivity(label, detail, ({ signal, onProgress }) => …)` to show it in the
  indicator. Where OffscreenCanvas or workers are missing (older Safari, tests) the same
  code runs with a `<canvas>` or on the main thread, with the same pixels.
- **Big embedded pictures are shown through blob: URLs** (`src/lib/displayUrl.ts`). A
  layer's pixels live in the design as a data: URL, and every `<img>` given one makes
  the browser parse the whole file again on the main thread — once on the canvas, once
  per thumbnail, once per label on the print sheet: seconds, for a large layer. `Label`
  hands the DOM a short blob: URL to the same bytes instead, shared by all of them. The
  design is unchanged, and rasterising still inlines the data: URLs it needs.
- **Puppet Warp and Perspective Warp draw in a worker** too: their canvas is handed over
  with `transferControlToOffscreen`, and only the newest mesh is drawn, so pins and
  corners follow the pointer however large the layer is.
- **The print sheet** is always in the page (so any way of printing works) but never
  holds an edit up: it updates at low priority, waits for a drag to finish, and is
  brought up to date by the browser's `beforeprint` event.
- **Labels** redraw only the layers that changed (`sameView` in `Label.tsx`). Keep
  edits immutable — a changed layer must be a new object, an unchanged one the same.

## Development

```bash
npm run ci                       # typecheck, lint, unit + integration tests, build
cd ai-server && pytest -q        # server tests (no GPU or PyTorch needed)
```

## License

[MIT](LICENSE) © 2026 Emmanuel Jesse Quarcoo
