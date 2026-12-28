import bpy
import math

def make_mat(name, color, roughness=0.45, metallic=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
    return mat

stone_mat = make_mat("StonePlinth", (0.76, 0.78, 0.80), roughness=0.72)
pillar_mat = make_mat("VermilionWood", (0.68, 0.12, 0.10), roughness=0.38)
roof_mat = make_mat("GlazedTile", (0.82, 0.48, 0.12), roughness=0.28, metallic=0.15)
gold_mat = make_mat("FinialGold", (0.94, 0.74, 0.24), roughness=0.18, metallic=0.92)

# Plinth base
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0.25))
base = bpy.context.active_object
base.name = "Pavilion_Plinth"
base.scale = (5.2, 5.2, 0.5)
base.data.materials.append(stone_mat)

# Inner terrace
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0.65))
terrace = bpy.context.active_object
terrace.name = "Pavilion_Terrace"
terrace.scale = (3.9, 3.9, 0.3)
terrace.data.materials.append(stone_mat)

# Four vermilion columns
for idx, (x, y) in enumerate([(-1.4, -1.4), (1.4, -1.4), (-1.4, 1.4), (1.4, 1.4)]):
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.16, depth=2.6, location=(x, y, 2.1))
    col = bpy.context.active_object
    col.name = f"Pavilion_Pillar_{idx + 1}"
    col.data.materials.append(pillar_mat)

# Beam frame
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 3.45))
beam = bpy.context.active_object
beam.name = "Pavilion_Beam"
beam.scale = (3.5, 3.5, 0.26)
beam.data.materials.append(roof_mat)

# Lower sweeping roof
bpy.ops.mesh.primitive_cone_add(vertices=4, radius1=3.4, radius2=1.4, depth=0.95, location=(0, 0, 4.05))
lower_roof = bpy.context.active_object
lower_roof.name = "Pavilion_LowerRoof"
lower_roof.rotation_euler = (0, 0, math.pi / 4)
lower_roof.data.materials.append(roof_mat)

# Upper tiered roof
bpy.ops.mesh.primitive_cone_add(vertices=4, radius1=2.1, radius2=0.12, depth=1.15, location=(0, 0, 5.0))
upper_roof = bpy.context.active_object
upper_roof.name = "Pavilion_UpperRoof"
upper_roof.rotation_euler = (0, 0, math.pi / 4)
upper_roof.data.materials.append(roof_mat)

# Golden finial
bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=0.18, location=(0, 0, 5.65))
finial = bpy.context.active_object
finial.name = "Pavilion_Finial"
finial.data.materials.append(gold_mat)

# Camera pointing at hero angle
cam_data = bpy.data.cameras.new("HeroCamera")
cam_obj = bpy.data.objects.new("HeroCamera", cam_data)
bpy.context.collection.objects.link(cam_obj)
cam_obj.location = (8.2, -8.5, 5.6)
cam_obj.rotation_euler = (math.radians(66), 0, math.radians(44))
bpy.context.scene.camera = cam_obj

# Sun key light
sun_data = bpy.data.lights.new("KeySun", type="SUN")
sun_data.energy = 3.2
sun_obj = bpy.data.objects.new("KeySun", sun_data)
bpy.context.collection.objects.link(sun_obj)
sun_obj.rotation_euler = (math.radians(48), math.radians(15), math.radians(38))
