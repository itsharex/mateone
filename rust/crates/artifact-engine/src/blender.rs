use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use regex::Regex;
use serde::{Deserialize, Serialize};
use tokio::process::Command;
use tokio::time::timeout;

use crate::assets::AssetUploadInput;
use crate::scene3d::{preset_blender_script, preset_info, Scene3dManifest, SceneBoundingBox, SceneObjectInfo};
use crate::security::{new_short_hex, sanitize_display_text};
use crate::store::{ArtifactStore, PublishResult};
use crate::types::{ArtifactCapabilities, ArtifactKind, FileInput, PublishRequest};
use crate::{ArtifactEngineError, Result};

const DEFAULT_COMPILE_TIMEOUT_SECS: u64 = 90;
const MAX_COMPILE_TIMEOUT_SECS: u64 = 300;
const MAX_LOG_BYTES: usize = 128 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlenderStatus {
    pub available: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub binary_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    pub platform: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlenderCompileRequest {
    /// Existing artifact ID to publish a new compiled version to; creates new if omitted.
    #[serde(default)]
    pub artifact_id: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub preset: Option<String>,
    /// Custom Blender Python (`bpy`) scene script. If omitted, uses the preset script.
    #[serde(default)]
    pub script: Option<String>,
    #[serde(default)]
    pub lighting: Option<String>,
    #[serde(default)]
    pub render_preview: bool,
    #[serde(default)]
    pub preview_width: Option<u32>,
    #[serde(default)]
    pub preview_height: Option<u32>,
    #[serde(default)]
    pub timeout_secs: Option<u64>,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub agent: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlenderCompileResult {
    pub publish: PublishResult,
    pub manifest: Scene3dManifest,
    pub used_blender: bool,
    pub compile_log: String,
}

/// Cross-platform Blender binary discovery (macOS / Windows / Linux).
pub fn detect_blender_binary() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("MATEONE_BLENDER_PATH") {
        let p = PathBuf::from(explicit.trim());
        if p.is_file() {
            return Some(p);
        }
    }

    if let Ok(path_var) = std::env::var("PATH") {
        let sep = if cfg!(windows) { ';' } else { ':' };
        let exe_name = if cfg!(windows) { "blender.exe" } else { "blender" };
        for dir in path_var.split(sep) {
            if dir.is_empty() {
                continue;
            }
            let cand = Path::new(dir).join(exe_name);
            if cand.is_file() {
                return Some(cand);
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        for p in [
            "/opt/homebrew/bin/blender",
            "/usr/local/bin/blender",
            "/Applications/Blender.app/Contents/MacOS/Blender",
        ] {
            let pb = PathBuf::from(p);
            if pb.is_file() {
                return Some(pb);
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        for p in [
            "/usr/bin/blender",
            "/usr/local/bin/blender",
            "/snap/bin/blender",
        ] {
            let pb = PathBuf::from(p);
            if pb.is_file() {
                return Some(pb);
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        for root in [
            r"C:\Program Files\Blender Foundation",
            r"C:\Program Files (x86)\Blender Foundation",
        ] {
            let dir = Path::new(root);
            if let Ok(entries) = fs::read_dir(dir) {
                let mut found: Vec<PathBuf> = entries
                    .flatten()
                    .map(|e| e.path().join("blender.exe"))
                    .filter(|p| p.is_file())
                    .collect();
                found.sort();
                if let Some(latest) = found.pop() {
                    return Some(latest);
                }
            }
        }
    }

    None
}

pub async fn probe_blender_status() -> BlenderStatus {
    let platform = std::env::consts::OS.to_string();
    let Some(bin) = detect_blender_binary() else {
        return BlenderStatus {
            available: false,
            binary_path: None,
            version: None,
            platform,
        };
    };

    let version = match timeout(
        Duration::from_secs(6),
        Command::new(&bin)
            .arg("--version")
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .output(),
    )
    .await
    {
        Ok(Ok(out)) => String::from_utf8_lossy(&out.stdout)
            .lines()
            .next()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        _ => None,
    };

    BlenderStatus {
        available: true,
        binary_path: Some(bin.display().to_string()),
        version,
        platform,
    }
}

/// Static safety check on Blender Python scene scripts to block obvious host-escape calls.
pub fn validate_blender_script(script: &str) -> Result<()> {
    if script.trim().is_empty() {
        return Err(ArtifactEngineError::Invalid(
            "Blender scene script cannot be empty".into(),
        ));
    }
    if script.len() > 512 * 1024 {
        return Err(ArtifactEngineError::TooLarge(
            "Blender scene script exceeds 512 KiB limit".into(),
        ));
    }

    let banned_patterns = [
        (r"\bsubprocess\b", "subprocess module is forbidden"),
        (r"\bos\.system\s*\(", "os.system is forbidden"),
        (r"\bos\.popen\s*\(", "os.popen is forbidden"),
        (r"\bshutil\.rmtree\s*\(", "shutil.rmtree is forbidden"),
        (r"\bsocket\b", "network sockets are forbidden"),
        (r"\burllib\b", "network urllib calls are forbidden"),
        (r"\bhttp\.client\b", "network http.client calls are forbidden"),
        (r"\brequests\b", "network requests module is forbidden"),
        (r"\b__import__\s*\(", "dynamic __import__ is forbidden"),
        (r"\bctypes\b", "ctypes native FFI is forbidden"),
        (r"\beval\s*\(", "eval() is forbidden"),
        (r"\bexec\s*\(", "exec() is forbidden"),
    ];

    for (pat, msg) in banned_patterns {
        if let Ok(re) = Regex::new(pat) {
            if re.is_match(script) {
                return Err(ArtifactEngineError::Forbidden(format!(
                    "Blender script safety check failed: {msg}"
                )));
            }
        }
    }
    Ok(())
}

/// Compiles a parametric preset or custom Blender Python (`bpy`) script into a versioned
/// interactive 3D Artifact containing `.glb`, `.blend`, optional preview `.png`, `scene.mate3d.json`,
/// and editable `build_scene.py`.
pub async fn compile_blender_scene(
    store: &ArtifactStore,
    req: BlenderCompileRequest,
    base_url: &str,
) -> Result<BlenderCompileResult> {
    let preset_id = req
        .preset
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("architectural_pavilion")
        .to_string();
    let pinfo = preset_info(&preset_id);

    let script = req
        .script
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| preset_blender_script(&preset_id))
        .to_string();
    validate_blender_script(&script)?;

    let title = req
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| sanitize_display_text(s, 120))
        .unwrap_or_else(|| pinfo.name.clone());
    let lighting = req
        .lighting
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&pinfo.default_lighting)
        .to_string();

    let status = probe_blender_status().await;
    if !status.available {
        return Err(ArtifactEngineError::Internal(
            "Blender binary not found on this machine. Install Blender or set MATEONE_BLENDER_PATH.".into(),
        ));
    }
    let Some(blender_bin) = status.binary_path.as_deref().map(PathBuf::from) else {
        return Err(ArtifactEngineError::Internal("Blender path unavailable".into()));
    };

    // Ensure target artifact exists before uploading compiled assets.
    let target_id = if let Some(existing) = req.artifact_id.as_deref().filter(|s| !s.trim().is_empty()) {
        let _ = store.get(existing)?;
        existing.to_string()
    } else {
        let mut init_caps = BTreeMap::new();
        init_caps.insert("downloads".into(), serde_json::json!({}));
        init_caps.insert("comments".into(), serde_json::json!({}));
        init_caps.insert("assets".into(), serde_json::json!({}));
        let init = store.publish(
            PublishRequest {
                html: Some(
                    include_str!("../templates/blender.html")
                        .replace("{{TITLE}}", &title),
                ),
                title: Some(title.clone()),
                description: req.description.clone().or_else(|| Some(pinfo.description.clone())),
                kind: Some(ArtifactKind::Blender),
                label: Some("Initialized Blender 3D artifact".into()),
                agent: req.agent.clone().or_else(|| Some("blender-pipeline".into())),
                capabilities: Some(ArtifactCapabilities(init_caps)),
                ..Default::default()
            },
            base_url,
        )?;
        init.meta.id
    };

    let work_dir = std::env::temp_dir().join(format!("mateone-bpy-{}", new_short_hex(8)));
    fs::create_dir_all(&work_dir)?;
    let user_script_path = work_dir.join("build_scene.py");
    let runner_path = work_dir.join("_mateone_runner.py");
    fs::write(&user_script_path, &script)?;

    let preview_w = req.preview_width.unwrap_or(960).clamp(320, 1920);
    let preview_h = req.preview_height.unwrap_or(600).clamp(240, 1080);
    let runner_py = build_runner_python(
        &user_script_path,
        &work_dir,
        req.render_preview,
        preview_w,
        preview_h,
    );
    fs::write(&runner_path, runner_py)?;

    let timeout_secs = req
        .timeout_secs
        .unwrap_or(DEFAULT_COMPILE_TIMEOUT_SECS)
        .clamp(15, MAX_COMPILE_TIMEOUT_SECS);
    let start = Instant::now();

    let output = timeout(
        Duration::from_secs(timeout_secs),
        Command::new(&blender_bin)
            .arg("--background")
            .arg("--factory-startup")
            .arg("--python-exit-code")
            .arg("1")
            .arg("--python")
            .arg(&runner_path)
            .env("MATEONE_OUTPUT_DIR", &work_dir)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output(),
    )
    .await;

    let elapsed_ms = start.elapsed().as_millis() as u64;
    let out = match output {
        Ok(Ok(o)) => o,
        Ok(Err(e)) => {
            let _ = fs::remove_dir_all(&work_dir);
            return Err(ArtifactEngineError::Io(e));
        }
        Err(_) => {
            let _ = fs::remove_dir_all(&work_dir);
            return Err(ArtifactEngineError::Internal(format!(
                "Blender compile timed out after {timeout_secs}s"
            )));
        }
    };

    let mut log = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    if log.len() > MAX_LOG_BYTES {
        log.truncate(MAX_LOG_BYTES);
    }

    if !out.status.success() {
        let _ = fs::remove_dir_all(&work_dir);
        return Err(ArtifactEngineError::Internal(format!(
            "Blender exited with status {:?}: {}",
            out.status.code(),
            log.lines().rev().take(12).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join(" | ")
        )));
    }

    // Upload compiled GLB / BLEND / preview PNG assets.
    let glb_path = work_dir.join("scene.glb");
    let blend_path = work_dir.join("scene.blend");
    let preview_path = work_dir.join("preview_hero.png");
    let meta_json_path = work_dir.join("scene_meta.json");

    let glb_asset_id = if glb_path.is_file() {
        let bytes = fs::read(&glb_path)?;
        let rec = store.assets.upload(
            &target_id,
            AssetUploadInput {
                filename: "scene.glb".into(),
                content_type: Some("model/gltf-binary".into()),
                bytes,
            },
        )?;
        Some(rec.id)
    } else {
        None
    };

    let blend_asset_id = if blend_path.is_file() {
        let bytes = fs::read(&blend_path)?;
        let rec = store.assets.upload(
            &target_id,
            AssetUploadInput {
                filename: "scene.blend".into(),
                content_type: Some("application/x-blender".into()),
                bytes,
            },
        )?;
        Some(rec.id)
    } else {
        None
    };

    let mut preview_asset_ids = Vec::new();
    if preview_path.is_file() {
        let bytes = fs::read(&preview_path)?;
        if !bytes.is_empty() {
            if let Ok(rec) = store.assets.upload(
                &target_id,
                AssetUploadInput {
                    filename: "preview_hero.png".into(),
                    content_type: Some("image/png".into()),
                    bytes,
                },
            ) {
                preview_asset_ids.push(rec.id);
            }
        }
    }

    #[derive(Deserialize, Default)]
    struct ExtractedMeta {
        #[serde(default)]
        mesh_count: usize,
        #[serde(default)]
        triangle_count: usize,
        #[serde(default)]
        materials: Vec<String>,
        #[serde(default)]
        objects: Vec<SceneObjectInfo>,
        #[serde(default)]
        bounding_box: Option<SceneBoundingBox>,
        #[serde(default)]
        render_engine_used: Option<String>,
    }

    let extracted: ExtractedMeta = fs::read_to_string(&meta_json_path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    let _ = fs::remove_dir_all(&work_dir);

    let manifest = Scene3dManifest {
        format: "mate3d/v1".into(),
        title: title.clone(),
        engine: "blender".into(),
        preset: preset_id,
        lighting,
        blender_version: status.version,
        mesh_count: extracted.mesh_count,
        triangle_count: extracted.triangle_count,
        material_count: extracted.materials.len(),
        materials: extracted.materials,
        objects: extracted.objects,
        bounding_box: extracted.bounding_box,
        glb_asset_id,
        blend_asset_id,
        preview_asset_ids,
        compile_duration_ms: Some(elapsed_ms),
        render_engine_used: extracted.render_engine_used,
        camera_bookmarks: pinfo.camera_bookmarks,
    };

    let manifest_json = serde_json::to_string_pretty(&manifest)?;
    let mut files = BTreeMap::new();
    files.insert(
        "scene.mate3d.json".into(),
        FileInput::Text {
            content: manifest_json,
            content_type: Some("application/json; charset=utf-8".into()),
        },
    );
    files.insert(
        "build_scene.py".into(),
        FileInput::Text {
            content: script,
            content_type: Some("text/x-python; charset=utf-8".into()),
        },
    );

    let publish = store.publish(
        PublishRequest {
            id: Some(target_id),
            html: Some(
                include_str!("../templates/blender.html").replace("{{TITLE}}", &title),
            ),
            files,
            title: Some(title),
            kind: Some(ArtifactKind::Blender),
            label: req
                .label
                .or_else(|| Some(format!("Blender compiled ({elapsed_ms}ms)"))),
            agent: req.agent.or_else(|| Some("blender-pipeline".into())),
            ..Default::default()
        },
        base_url,
    )?;

    Ok(BlenderCompileResult {
        publish,
        manifest,
        used_blender: true,
        compile_log: log,
    })
}

fn build_runner_python(
    user_script: &Path,
    out_dir: &Path,
    render_preview: bool,
    preview_w: u32,
    preview_h: u32,
) -> String {
    let user_json = serde_json::to_string(&user_script.display().to_string()).unwrap_or_default();
    let out_json = serde_json::to_string(&out_dir.display().to_string()).unwrap_or_default();
    let do_render = if render_preview { "True" } else { "False" };
    format!(
        r#"import bpy, json, os, sys, runpy
from mathutils import Vector

OUT_DIR = {out_json}
USER_SCRIPT = {user_json}
DO_RENDER = {do_render}
os.environ["MATEONE_OUTPUT_DIR"] = OUT_DIR

bpy.ops.wm.read_factory_settings(use_empty=True)
runpy.run_path(USER_SCRIPT, run_name="__main__")

# Gather exact mesh / material / bounding-box telemetry
mesh_objs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
total_tris = 0
materials = set()
objects_info = []
min_v = [1e9, 1e9, 1e9]
max_v = [-1e9, -1e9, -1e9]

for obj in mesh_objs:
    mesh = obj.data
    mesh.calc_loop_triangles() if hasattr(mesh, "calc_loop_triangles") else None
    tris = len(mesh.loop_triangles) if hasattr(mesh, "loop_triangles") else len(mesh.polygons)
    total_tris += tris
    obj_mats = [m.name for m in mesh.materials if m]
    materials.update(obj_mats)
    objects_info.append({{
        "name": obj.name,
        "kind": obj.type,
        "triangles": tris,
        "materialNames": obj_mats
    }})
    for corner in obj.bound_box:
        wc = obj.matrix_world @ Vector(corner)
        for i in range(3):
            if wc[i] < min_v[i]: min_v[i] = float(wc[i])
            if wc[i] > max_v[i]: max_v[i] = float(wc[i])

bbox = None
if mesh_objs and min_v[0] < 1e8:
    bbox = {{
        "min": min_v,
        "max": max_v,
        "size": [max_v[i] - min_v[i] for i in range(3)]
    }}

# Export GLB (glTF Binary)
glb_path = os.path.join(OUT_DIR, "scene.glb")
bpy.ops.export_scene.gltf(
    filepath=glb_path,
    export_format='GLB',
    export_apply=True,
    export_yup=True,
)

# Save .blend project
blend_path = os.path.join(OUT_DIR, "scene.blend")
bpy.ops.wm.save_as_mainfile(filepath=blend_path)

render_engine_used = None
if DO_RENDER and bpy.context.scene.camera:
    scene = bpy.context.scene
    scene.render.resolution_x = {preview_w}
    scene.render.resolution_y = {preview_h}
    scene.render.resolution_percentage = 100
    scene.render.filepath = os.path.join(OUT_DIR, "preview_hero.png")
    engines = ['BLENDER_EEVEE_NEXT', 'BLENDER_EEVEE', 'BLENDER_WORKBENCH']
    for eng in engines:
        try:
            scene.render.engine = eng
            bpy.ops.render.render(write_still=True)
            render_engine_used = eng
            break
        except Exception as err:
            print(f"[mateone-blender] render fallback past {{eng}}: {{err}}", file=sys.stderr)

meta = {{
    "mesh_count": len(mesh_objs),
    "triangle_count": total_tris,
    "materials": sorted(materials),
    "objects": objects_info[:120],
    "bounding_box": bbox,
    "render_engine_used": render_engine_used,
}}
with open(os.path.join(OUT_DIR, "scene_meta.json"), "w", encoding="utf-8") as f:
    json.dump(meta, f, ensure_ascii=False)
"#
    )
}
