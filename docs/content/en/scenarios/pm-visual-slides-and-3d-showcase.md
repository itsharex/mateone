# Executive Deliverables Without Extra Apps: PPTX Decks, Readable CJK Tables, PDFs & 3D Scenes

Finishing a proposal often stalls at the last mile: Markdown tables crush left labels into vertical ribbons, exported HTML shows raw syntax, desktop Print/PDF refuses to open, and 3D mockups require a specialist. MateOne handles PPTX downloads, CJK-aware tables, native PDF printing, and interactive Three.js 3D scenes inside one workspace.

![Aerial 3D showcase rendered via MateOne and Blender 5.3.1, exportable as interactive GLB in the inspector.](../../../public/tutorials/blender/yuanmingyuan-aerial.png)

## Scenario: Preparing a Morning Leadership Briefing

You need a 6-slide business PPTX deck, a dense comparison table mixing short labels and long prose, and a printable PDF handout for external partners—plus an interactive 3D visual if the pitch involves physical space or hardware.

## Generate, Preview, and Download PPTX Files Cleanly

- Use the **PPT Design** scenario app to outline and build `.pptx` deliverables.
- Even when paths contain percent-encoded non-ASCII filenames, the inspector decodes them properly, displays real byte size, and offers **Open with System App**, **Reveal**, and UTF-8 RFC 5987 **Download**.
- For browser-only meetings, generate a single-file interactive HTML slide deck alongside it.

## CJK-Aware Tables, Full GFM HTML Export, and Native PDF Print

- **Readable Wide Tables**: Column sizing accounts for wide CJK glyphs and inline chips so prose columns never crush label columns. Wide tables scroll with edge fades, expand in a fullscreen modal, and copy clean TSV.
- **True Reading Scale**: `90%–125%` appearance scaling applies directly to prose, headings, tables, and code blocks, paired with an Eye-Care Green preset.
- **Clean Export & Print**: Standalone HTML export converts full GFM Markdown with wrapped long paths; desktop printing uses native `desktop_print_webview` for reliable PDF export.

## Add Interactive 3D Showcases When Slides Aren't Enough

- Follow the [Blender 3D guide](../workspace/blender-mcp.md) to export `.glb` assets via headless CLI or `uvx blender-mcp` and orbit them right inside the inspector.
- Publish scenes to **Artifacts** to pin spatial 3D review comments on exact angles and materials; see [Artifacts & Devices](../workspace/artifacts-and-devices.md).

## Pre-Delivery Checklist

- Open generated `.pptx` and PDF files once natively to verify pagination and fonts.
- Expand wide comparison tables fullscreen before sharing screenshots.
- Managed projects automatically ignore `*.blend` and `*.glb` so large binaries stay out of Git history.
