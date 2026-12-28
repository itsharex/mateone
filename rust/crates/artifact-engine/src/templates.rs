use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::types::{ArtifactCapabilities, ArtifactKind, FileInput};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactTemplate {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub kind: ArtifactKind,
    pub icon: String,
    pub capabilities: ArtifactCapabilities,
    pub design_notes: String,
    #[serde(default)]
    pub supports_blender: bool,
}

fn caps_from_json(val: serde_json::Value) -> ArtifactCapabilities {
    let mut map = BTreeMap::new();
    if let Some(obj) = val.as_object() {
        for (k, v) in obj {
            map.insert(k.clone(), v.clone());
        }
    }
    ArtifactCapabilities(map)
}

pub fn artifact_templates() -> Vec<ArtifactTemplate> {
    vec![
        ArtifactTemplate {
            id: "docs".into(),
            name: "Document Studio".into(),
            description: "Editorial live Markdown document with auto TOC outline, split editor, db autosave, print/PDF, and Markdown export.".into(),
            category: "2d".into(),
            kind: ArtifactKind::Docs,
            icon: "file-text".into(),
            capabilities: caps_from_json(json!({ "db": {}, "comments": {}, "downloads": {} })),
            design_notes: "Clean editorial typography, live outline sidebar, persistent db autosave, and one-click export.".into(),
            supports_blender: false,
        },
        ArtifactTemplate {
            id: "slides".into(),
            name: "Slides Deck".into(),
            description: "16:9 interactive presentation studio with slide rail, layout switcher, speaker notes, presenter mode, and print-to-PDF.".into(),
            category: "2d".into(),
            kind: ArtifactKind::Slides,
            icon: "presentation".into(),
            capabilities: caps_from_json(json!({ "db": {}, "comments": {}, "downloads": {} })),
            design_notes: "Crisp 16:9 stage with slide navigation, keyboard presenter mode, and one slide per printed page.".into(),
            supports_blender: false,
        },
        ArtifactTemplate {
            id: "motion".into(),
            name: "Motion Studio".into(),
            description: "16:9 keyframe motion graphics studio with timeline scrubbing, easing curves, layer inspector, and PNG snapshot export.".into(),
            category: "2d".into(),
            kind: ArtifactKind::Motion,
            icon: "film".into(),
            capabilities: caps_from_json(json!({ "db": {}, "downloads": {} })),
            design_notes: "Interactive HTML5 Canvas timeline with smooth easing curves and editable animated layers.".into(),
            supports_blender: false,
        },
        ArtifactTemplate {
            id: "design".into(),
            name: "Design Canvas".into(),
            description: "Interactive UI/visual artboard with dot grid, draggable layers, property inspector, and vector SVG export.".into(),
            category: "2d".into(),
            kind: ArtifactKind::Design,
            icon: "palette".into(),
            capabilities: caps_from_json(json!({ "db": {}, "comments": {}, "downloads": {} })),
            design_notes: "Direct-manipulation canvas with live property editor, layer hierarchy, and crisp SVG export.".into(),
            supports_blender: false,
        },
        ArtifactTemplate {
            id: "sheets".into(),
            name: "Spreadsheet".into(),
            description: "Formula-capable interactive spreadsheet (=SUM, =AVG, =MIN, =MAX, =COUNT) with formula bar, db persistence, and CSV export.".into(),
            category: "2d".into(),
            kind: ArtifactKind::Sheets,
            icon: "table".into(),
            capabilities: caps_from_json(json!({ "db": {}, "downloads": {} })),
            design_notes: "Zero-CDN spreadsheet engine supporting cell formulas, range evaluation, and instant CSV/JSON download.".into(),
            supports_blender: false,
        },
        ArtifactTemplate {
            id: "data".into(),
            name: "Data Dashboard".into(),
            description: "Interactive analytics dashboard with KPI cards, responsive Canvas bar/line/donut charts, sortable table, and CSV export.".into(),
            category: "2d".into(),
            kind: ArtifactKind::Data,
            icon: "bar-chart-3".into(),
            capabilities: caps_from_json(json!({ "db": {}, "downloads": {} })),
            design_notes: "Combines KPI summary tiles, zero-CDN high-DPI charts, search/sort table, and theme switching.".into(),
            supports_blender: false,
        },
        ArtifactTemplate {
            id: "whiteboard".into(),
            name: "Whiteboard".into(),
            description: "Collaborative freehand, rectangle, arrow, and sticky-note whiteboard with undo/redo and PNG export.".into(),
            category: "2d".into(),
            kind: ArtifactKind::Whiteboard,
            icon: "sparkles".into(),
            capabilities: caps_from_json(json!({ "db": {}, "room": {}, "comments": {}, "downloads": {} })),
            design_notes: "Crisp HTML5 Canvas whiteboard with vector-style sticky notes, arrow connectors, and instant PNG export.".into(),
            supports_blender: false,
        },
        ArtifactTemplate {
            id: "scene3d".into(),
            name: "3D WebGL Scene".into(),
            description: "Interactive procedural 3D studio with orbit/zoom, PBR-inspired lighting presets, wireframe, camera bookmarks, and PNG export.".into(),
            category: "3d".into(),
            kind: ArtifactKind::Scene3d,
            icon: "box".into(),
            capabilities: caps_from_json(json!({ "downloads": {}, "comments": {} })),
            design_notes: "Offline procedural 3D engine with zero CDN dependency; upgrades seamlessly into MateOne Three.js PBR Studio.".into(),
            supports_blender: false,
        },
        ArtifactTemplate {
            id: "blender".into(),
            name: "Blender PBR 3D Studio".into(),
            description: "Rust-orchestrated Blender Python (bpy) + glTF 3D scene artifact with scene.mate3d.json manifest and one-click headless GLB compilation.".into(),
            category: "3d".into(),
            kind: ArtifactKind::Blender,
            icon: "boxes".into(),
            capabilities: caps_from_json(json!({ "downloads": {}, "comments": {}, "assets": {} })),
            design_notes: "Ships editable build_scene.py + scene.mate3d.json ready for one-click Blender 4/5 compilation into versioned .glb + .blend + PNG stills.".into(),
            supports_blender: true,
        },
    ]
}

pub fn find_template(id: &str) -> Option<ArtifactTemplate> {
    let key = id.trim().to_ascii_lowercase();
    artifact_templates()
        .into_iter()
        .find(|t| t.id == key || (key == "3d" && t.id == "scene3d"))
}

fn escape_html_text(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

pub fn render_template_files(
    template_id: &str,
    title: &str,
) -> Option<(ArtifactTemplate, String, BTreeMap<String, FileInput>)> {
    let tpl = find_template(template_id)?;
    let safe_title = escape_html_text(if title.trim().is_empty() {
        &tpl.name
    } else {
        title.trim()
    });
    let raw_html = match tpl.id.as_str() {
        "docs" => include_str!("../templates/docs.html"),
        "slides" => include_str!("../templates/slides.html"),
        "motion" => include_str!("../templates/motion.html"),
        "design" => include_str!("../templates/design.html"),
        "sheets" => include_str!("../templates/sheets.html"),
        "data" => include_str!("../templates/data.html"),
        "whiteboard" => include_str!("../templates/whiteboard.html"),
        "scene3d" => include_str!("../templates/scene3d.html"),
        "blender" => include_str!("../templates/blender.html"),
        _ => return None,
    };
    let html = raw_html.replace("{{TITLE}}", &safe_title);
    let mut files = BTreeMap::new();

    if tpl.id == "scene3d" {
        let manifest = json!({
            "format": "mate3d/v1",
            "title": if title.trim().is_empty() { tpl.name.as_str() } else { title.trim() },
            "engine": "procedural-webgl",
            "preset": "architectural_pavilion",
            "lighting": "studio",
            "cameraBookmarks": [
                { "name": "Hero", "position": [6.5, 4.5, 7.5], "target": [0.0, 1.4, 0.0], "fov": 45 },
                { "name": "Aerial", "position": [0.5, 11.0, 9.0], "target": [0.0, 0.5, 0.0], "fov": 45 },
                { "name": "Front", "position": [0.0, 2.4, 9.5], "target": [0.0, 1.5, 0.0], "fov": 42 }
            ]
        });
        files.insert(
            "scene.mate3d.json".into(),
            FileInput::Text {
                content: serde_json::to_string_pretty(&manifest).unwrap_or_else(|_| "{}".into()),
                content_type: Some("application/json; charset=utf-8".into()),
            },
        );
    } else if tpl.id == "blender" {
        let manifest = json!({
            "format": "mate3d/v1",
            "title": if title.trim().is_empty() { tpl.name.as_str() } else { title.trim() },
            "engine": "blender",
            "preset": "architectural_pavilion",
            "lighting": "studio",
            "cameraBookmarks": [
                { "name": "Hero", "position": [8.0, 5.2, 9.2], "target": [0.0, 1.8, 0.0], "fov": 45 },
                { "name": "Aerial", "position": [0.0, 12.5, 10.5], "target": [0.0, 1.0, 0.0], "fov": 45 },
                { "name": "Eaves Detail", "position": [4.2, 3.2, 4.2], "target": [0.0, 2.6, 0.0], "fov": 40 }
            ]
        });
        files.insert(
            "scene.mate3d.json".into(),
            FileInput::Text {
                content: serde_json::to_string_pretty(&manifest).unwrap_or_else(|_| "{}".into()),
                content_type: Some("application/json; charset=utf-8".into()),
            },
        );
        files.insert(
            "build_scene.py".into(),
            FileInput::Text {
                content: include_str!("../templates/default_blender_scene.py").to_string(),
                content_type: Some("text/x-python; charset=utf-8".into()),
            },
        );
    }

    Some((tpl, html, files))
}
