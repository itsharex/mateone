use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraBookmark {
    pub name: String,
    pub position: [f64; 3],
    pub target: [f64; 3],
    #[serde(default = "default_fov")]
    pub fov: f64,
}

fn default_fov() -> f64 {
    45.0
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneBoundingBox {
    pub min: [f64; 3],
    pub max: [f64; 3],
    pub size: [f64; 3],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneObjectInfo {
    pub name: String,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub triangles: usize,
    #[serde(default)]
    pub material_names: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scene3dManifest {
    #[serde(default = "default_format")]
    pub format: String,
    pub title: String,
    #[serde(default = "default_engine")]
    pub engine: String,
    #[serde(default)]
    pub preset: String,
    #[serde(default = "default_lighting")]
    pub lighting: String,
    #[serde(default)]
    pub blender_version: Option<String>,
    #[serde(default)]
    pub mesh_count: usize,
    #[serde(default)]
    pub triangle_count: usize,
    #[serde(default)]
    pub material_count: usize,
    #[serde(default)]
    pub materials: Vec<String>,
    #[serde(default)]
    pub objects: Vec<SceneObjectInfo>,
    #[serde(default)]
    pub bounding_box: Option<SceneBoundingBox>,
    #[serde(default)]
    pub glb_asset_id: Option<String>,
    #[serde(default)]
    pub blend_asset_id: Option<String>,
    #[serde(default)]
    pub preview_asset_ids: Vec<String>,
    #[serde(default)]
    pub compile_duration_ms: Option<u64>,
    #[serde(default)]
    pub render_engine_used: Option<String>,
    #[serde(default)]
    pub camera_bookmarks: Vec<CameraBookmark>,
}

fn default_format() -> String {
    "mate3d/v1".to_string()
}

fn default_engine() -> String {
    "blender".to_string()
}

fn default_lighting() -> String {
    "studio".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scene3dPresetInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub default_lighting: String,
    pub camera_bookmarks: Vec<CameraBookmark>,
}

pub fn list_scene3d_presets() -> Vec<Scene3dPresetInfo> {
    vec![
        Scene3dPresetInfo {
            id: "architectural_pavilion".into(),
            name: "Classical Courtyard Pavilion".into(),
            description: "Layered stone plinth, vermilion columns, double-tier glazed eaves roof, and golden finial.".into(),
            default_lighting: "sunset".into(),
            camera_bookmarks: vec![
                CameraBookmark { name: "Hero".into(), position: [8.0, 5.2, 9.2], target: [0.0, 2.2, 0.0], fov: 45.0 },
                CameraBookmark { name: "Aerial".into(), position: [0.0, 12.5, 10.5], target: [0.0, 1.2, 0.0], fov: 45.0 },
                CameraBookmark { name: "Eaves Detail".into(), position: [4.2, 4.0, 4.2], target: [0.0, 3.6, 0.0], fov: 40.0 },
            ],
        },
        Scene3dPresetInfo {
            id: "glass_tower".into(),
            name: "Modern Glass Tower".into(),
            description: "Multi-tier architectural skyscraper with sculpted setbacks, sky lobby, curtain wall mullions, and rooftop spire.".into(),
            default_lighting: "studio".into(),
            camera_bookmarks: vec![
                CameraBookmark { name: "Hero".into(), position: [12.0, 8.5, 14.0], target: [0.0, 5.2, 0.0], fov: 45.0 },
                CameraBookmark { name: "Low Angle".into(), position: [7.5, 1.8, 9.5], target: [0.0, 6.0, 0.0], fov: 50.0 },
                CameraBookmark { name: "Top".into(), position: [0.2, 19.0, 9.5], target: [0.0, 4.5, 0.0], fov: 45.0 },
            ],
        },
        Scene3dPresetInfo {
            id: "product_showcase".into(),
            name: "Product Turntable Studio".into(),
            description: "Brushed metallic audio speaker sculpture on a stepped matte pedestal with halo accent ring.".into(),
            default_lighting: "studio".into(),
            camera_bookmarks: vec![
                CameraBookmark { name: "Hero".into(), position: [4.5, 3.0, 5.5], target: [0.0, 1.4, 0.0], fov: 42.0 },
                CameraBookmark { name: "Close-up".into(), position: [2.2, 2.0, 2.8], target: [0.0, 1.5, 0.0], fov: 38.0 },
                CameraBookmark { name: "Rear".into(), position: [-4.5, 2.6, -4.5], target: [0.0, 1.3, 0.0], fov: 42.0 },
            ],
        },
        Scene3dPresetInfo {
            id: "data_cityscape".into(),
            name: "3D Data Cityscape".into(),
            description: "Procedural urban bar skyline encoding multi-series telemetry metrics with luminous rooftop caps.".into(),
            default_lighting: "night".into(),
            camera_bookmarks: vec![
                CameraBookmark { name: "Overview".into(), position: [10.0, 8.0, 10.0], target: [0.0, 1.5, 0.0], fov: 45.0 },
                CameraBookmark { name: "Street".into(), position: [6.0, 2.2, 7.5], target: [0.0, 1.8, 0.0], fov: 50.0 },
                CameraBookmark { name: "Plan".into(), position: [0.0, 15.0, 3.0], target: [0.0, 0.0, 0.0], fov: 45.0 },
            ],
        },
    ]
}

/// Returns Blender 4.x / 5.x-compatible Python (`bpy`) code for a built-in scene preset.
pub fn preset_blender_script(preset_id: &str) -> &'static str {
    match preset_id.trim().to_ascii_lowercase().as_str() {
        "glass_tower" => GLASS_TOWER_PY,
        "product_showcase" => PRODUCT_SHOWCASE_PY,
        "data_cityscape" => DATA_CITYSCAPE_PY,
        _ => include_str!("../templates/default_blender_scene.py"),
    }
}

pub fn preset_info(preset_id: &str) -> Scene3dPresetInfo {
    let key = preset_id.trim().to_ascii_lowercase();
    list_scene3d_presets()
        .into_iter()
        .find(|p| p.id == key)
        .unwrap_or_else(|| list_scene3d_presets()[0].clone())
}

const GLASS_TOWER_PY: &str = r#"import bpy
import math

def make_mat(name, color, roughness=0.25, metallic=0.2, emission=None):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        if emission and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            if "Emission Strength" in bsdf.inputs:
                bsdf.inputs["Emission Strength"].default_value = 1.6
    return mat

plaza_mat = make_mat("PlazaStone", (0.24, 0.27, 0.32), roughness=0.78, metallic=0.05)
glass_mat = make_mat("CurtainGlass", (0.22, 0.56, 0.88), roughness=0.12, metallic=0.65)
steel_mat = make_mat("BrushedSteel", (0.72, 0.76, 0.82), roughness=0.28, metallic=0.90)
accent_mat = make_mat("SkyGlow", (0.40, 0.82, 1.0), roughness=0.15, metallic=0.2, emission=(0.35, 0.78, 1.0))

# Podium plaza
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0.2))
podium = bpy.context.active_object
podium.name = "Tower_Plaza"
podium.scale = (9.0, 9.0, 0.4)
podium.data.materials.append(plaza_mat)

# Three stepped glass volumes
tiers = [
    ("Tower_Base", (3.8, 3.8, 3.4), 2.1),
    ("Tower_Mid", (3.0, 3.0, 3.8), 5.6),
    ("Tower_Crown", (2.2, 2.2, 2.8), 8.8),
]
for name, sc, z in tiers:
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, z))
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = sc
    obj.data.materials.append(glass_mat)

# Luminous sky lobby bands
for idx, z in enumerate([3.85, 7.55, 10.25]):
    w = 3.95 - idx * 0.82
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, z))
    band = bpy.context.active_object
    band.name = f"Tower_SkyBand_{idx + 1}"
    band.scale = (w, w, 0.22)
    band.data.materials.append(accent_mat)

# Exterior structural ribs
for idx, (x, y) in enumerate([(-1.95, -1.95), (1.95, -1.95), (-1.95, 1.95), (1.95, 1.95)]):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, 2.1))
    rib = bpy.context.active_object
    rib.name = f"Tower_Rib_{idx + 1}"
    rib.scale = (0.22, 0.22, 3.6)
    rib.data.materials.append(steel_mat)

# Spire
bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.08, depth=2.6, location=(0, 0, 11.6))
spire = bpy.context.active_object
spire.name = "Tower_Spire"
spire.data.materials.append(steel_mat)

cam_data = bpy.data.cameras.new("HeroCamera")
cam_obj = bpy.data.objects.new("HeroCamera", cam_data)
bpy.context.collection.objects.link(cam_obj)
cam_obj.location = (13.0, -14.0, 8.8)
cam_obj.rotation_euler = (math.radians(72), 0, math.radians(42))
bpy.context.scene.camera = cam_obj
"#;

const PRODUCT_SHOWCASE_PY: &str = r#"import bpy
import math

def make_mat(name, color, roughness=0.35, metallic=0.1, emission=None):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        if emission and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            if "Emission Strength" in bsdf.inputs:
                bsdf.inputs["Emission Strength"].default_value = 2.2
    return mat

ped_mat = make_mat("MatteSlate", (0.14, 0.16, 0.20), roughness=0.72, metallic=0.1)
metal_mat = make_mat("Titanium", (0.78, 0.80, 0.84), roughness=0.22, metallic=0.95)
copper_mat = make_mat("AnodizedCopper", (0.88, 0.52, 0.30), roughness=0.20, metallic=0.92)
ring_mat = make_mat("HaloLED", (0.25, 0.82, 0.98), roughness=0.1, metallic=0.0, emission=(0.25, 0.82, 0.98))

# Stepped turntable base
bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=2.6, depth=0.32, location=(0, 0, 0.16))
base = bpy.context.active_object
base.name = "Stage_Base"
base.data.materials.append(ped_mat)

bpy.ops.mesh.primitive_torus_add(major_radius=2.15, minor_radius=0.05, location=(0, 0, 0.34))
halo = bpy.context.active_object
halo.name = "Stage_Halo"
halo.data.materials.append(ring_mat)

# Sculpted acoustic sphere body
bpy.ops.mesh.primitive_uv_sphere_add(segments=40, ring_count=28, radius=1.05, location=(0, 0, 1.65))
body = bpy.context.active_object
body.name = "Product_Body"
body.scale = (1.0, 0.9, 1.15)
body.data.materials.append(metal_mat)

# Acoustic aperture ring
bpy.ops.mesh.primitive_torus_add(major_radius=0.58, minor_radius=0.09, location=(0, -0.92, 1.68))
aperture = bpy.context.active_object
aperture.name = "Product_Aperture"
aperture.rotation_euler = (math.radians(90), 0, 0)
aperture.data.materials.append(copper_mat)

# Inner driver dome
bpy.ops.mesh.primitive_uv_sphere_add(segments=28, ring_count=16, radius=0.32, location=(0, -0.82, 1.68))
driver = bpy.context.active_object
driver.name = "Product_Driver"
driver.data.materials.append(ped_mat)

# Stand stem
bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.22, depth=0.65, location=(0, 0, 0.62))
stem = bpy.context.active_object
stem.name = "Product_Stand"
stem.data.materials.append(copper_mat)

cam_data = bpy.data.cameras.new("HeroCamera")
cam_obj = bpy.data.objects.new("HeroCamera", cam_data)
bpy.context.collection.objects.link(cam_obj)
cam_obj.location = (4.8, -5.8, 3.0)
cam_obj.rotation_euler = (math.radians(74), 0, math.radians(39))
bpy.context.scene.camera = cam_obj
"#;

const DATA_CITYSCAPE_PY: &str = r#"import bpy
import math

def make_mat(name, color, roughness=0.35, metallic=0.2, emission=None):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        if emission and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            if "Emission Strength" in bsdf.inputs:
                bsdf.inputs["Emission Strength"].default_value = 1.4
    return mat

grid_mat = make_mat("GridBase", (0.09, 0.12, 0.18), roughness=0.65, metallic=0.3)
blue_mat = make_mat("MetricBlue", (0.20, 0.54, 0.96), roughness=0.28, metallic=0.35)
teal_mat = make_mat("MetricTeal", (0.10, 0.78, 0.62), roughness=0.25, metallic=0.35)
amber_mat = make_mat("MetricAmber", (0.96, 0.64, 0.18), roughness=0.24, metallic=0.35)
cap_mat = make_mat("CapGlow", (0.65, 0.90, 1.0), roughness=0.15, metallic=0.1, emission=(0.55, 0.85, 1.0))

bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, -0.15))
base = bpy.context.active_object
base.name = "City_Base"
base.scale = (9.6, 9.6, 0.3)
base.data.materials.append(grid_mat)

heights = [
    [1.2, 2.4, 1.8, 3.1, 1.6],
    [2.0, 3.8, 4.6, 2.7, 2.2],
    [1.5, 4.2, 5.8, 3.9, 1.9],
    [2.3, 2.9, 3.4, 2.1, 1.4],
    [1.1, 1.7, 2.5, 1.8, 1.0],
]
mats = [blue_mat, teal_mat, amber_mat]

for i in range(5):
    for j in range(5):
        h = heights[i][j]
        x = (i - 2) * 1.65
        y = (j - 2) * 1.65
        bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, h / 2.0))
        bar = bpy.context.active_object
        bar.name = f"Metric_Tower_{i}_{j}"
        bar.scale = (1.12, 1.12, h)
        bar.data.materials.append(mats[(i + j) % len(mats)])
        if h >= 3.8:
            bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, h + 0.08))
            cap = bpy.context.active_object
            cap.name = f"Metric_Cap_{i}_{j}"
            cap.scale = (1.14, 1.14, 0.14)
            cap.data.materials.append(cap_mat)

cam_data = bpy.data.cameras.new("HeroCamera")
cam_obj = bpy.data.objects.new("HeroCamera", cam_data)
bpy.context.collection.objects.link(cam_obj)
cam_obj.location = (11.5, -12.0, 8.2)
cam_obj.rotation_euler = (math.radians(64), 0, math.radians(44))
bpy.context.scene.camera = cam_obj
"#;
