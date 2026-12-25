# ----------------------------------------------------------------------
#  lab.py
#
#  Purpose:  Model the teaching lab the body stands in, and render it once
#            as a 360 degree picture. The app wraps that picture round the
#            body, see "The lab" in 02-engine.js.
#
#  Run:      blender --background --factory-startup --python tools/lab.py -- <out.png>
#            then  python tools/lab_pack.py <out.png>
#  Units:    metres. The body stands at the origin and faces -Y, so +Y is
#            the wall behind it. EYE must equal LAB_EYE in 02-engine.js.
# ----------------------------------------------------------------------
import math
import random
import sys

import bpy

# ----- Sizes ------------------------------------------------------------
HALF = 7.0            # from the body to each wall
HEIGHT = 4.2          # floor to ceiling
EYE = 1.4             # height the picture is taken from
TILE_TOP = 2.3        # the tiled part of the wall
BENCH_H, BENCH_D = 0.92, 0.75
WIDTH, SAMPLES = 3072, 64

# ----- Colours (sRGB): middle tones, so red muscle and cream bone both stand out
PAINT, TILE, GROUT = "#a9bcc0", "#7fa1a6", "#6d8e94"
FLOOR, CEILING = "#8fa3a8", "#c3cfd1"
CABINET, TOP, STEEL = "#c0cccd", "#3f555c", "#93a3a8"
GLASS = ["#5d9aa0", "#7db0a4", "#4f7f94", "#a9b98c", "#c79a63"]

random.seed(7)


def linear(code):
    """An sRGB '#rrggbb' as the linear RGBA that Blender works in."""
    rgb = [int(code[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb] + [1.0]


def material(name, code, rough=0.6, glow=0.0):
    """A plain material; glow > 0 makes it shine by itself."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    node = mat.node_tree.nodes["Principled BSDF"]
    node.inputs["Base Color"].default_value = linear(code)
    node.inputs["Roughness"].default_value = rough
    node.inputs["Emission Color"].default_value = linear(code)
    node.inputs["Emission Strength"].default_value = glow
    return mat


def tiled():
    """Square wall tiles, 30 cm, laid out by the generated wall coordinates."""
    mat = material("tile", TILE, 0.28)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    brick, uv = nodes.new("ShaderNodeTexBrick"), nodes.new("ShaderNodeUVMap")
    brick.offset = 0.0
    for key, value in {"Scale": 1.0, "Brick Width": 0.3, "Row Height": 0.3, "Mortar Size": 0.008}.items():
        brick.inputs[key].default_value = value
    brick.inputs["Color1"].default_value = linear(TILE)
    brick.inputs["Color2"].default_value = linear("#87a8ac")
    brick.inputs["Mortar"].default_value = linear(GROUT)
    links.new(uv.outputs["UV"], brick.inputs["Vector"])
    links.new(brick.outputs["Color"], nodes["Principled BSDF"].inputs["Base Color"])
    return mat


MAT = {
    "paint": material("paint", PAINT, 0.9), "tile": tiled(), "floor": material("floor", FLOOR, 0.35),
    "ceiling": material("ceiling", CEILING, 0.95), "cabinet": material("cabinet", CABINET, 0.5),
    "top": material("top", TOP, 0.3), "steel": material("steel", STEEL, 0.3), "dark": material("dark", "#33454b", 0.5),
    "lamp": material("lamp", "#ffffff", glow=19.0), "film": material("film", "#6fa9b8", glow=0.45),
    "screen": material("screen", "#3a7484", glow=0.5), "paper": material("paper", "#d9dccf", 0.9),
    "figure": material("figure", "#4d7480", 0.8), "window": material("window", "#dcebee", glow=1.1),
}
for i, code in enumerate(GLASS):
    MAT[f"glass{i}"] = material(f"glass{i}", code, 0.15)


def finish(obj, mat, wall):
    """Give a new object its material and turn it to stand at its wall (0 = behind the body, counting left)."""
    obj.data.materials.append(MAT[mat])
    turn = wall * math.pi / 2
    x, y, z = obj.location
    obj.location = (x * math.cos(turn) - y * math.sin(turn), x * math.sin(turn) + y * math.cos(turn), z)
    obj.rotation_euler.z += turn
    return obj


def box(size, at, mat, wall=0):
    """A box of size (x, y, z) with its centre at `at`, as seen facing the wall."""
    bpy.ops.mesh.primitive_cube_add(size=1, location=at)
    obj = bpy.context.object
    obj.scale = size
    return finish(obj, mat, wall)


def tube(radius, height, at, mat, wall=0, top=None):
    """A cylinder standing on `at`, or a cone when `top` is another radius."""
    bpy.ops.mesh.primitive_cone_add(vertices=24, radius1=radius, radius2=radius if top is None else top, depth=height,
                                    location=(at[0], at[1], at[2] + height / 2))
    return finish(bpy.context.object, mat, wall)


def shell():
    """Floor, ceiling with its lamps, and four walls: tiles below, paint above, a steel rail between."""
    box((2 * HALF, 2 * HALF, 0.1), (0, 0, -0.05), "floor")
    box((2 * HALF, 2 * HALF, 0.1), (0, 0, HEIGHT + 0.05), "ceiling")
    for wall in range(4):
        box((2 * HALF, 0.1, HEIGHT), (0, HALF + 0.06, HEIGHT / 2), "paint", wall)
        obj = box((2 * HALF, 0.02, TILE_TOP), (0, HALF, TILE_TOP / 2), "tile", wall)
        for loop in obj.data.loops:   # lay the tiles in metres
            v = obj.data.vertices[loop.vertex_index].co
            obj.data.uv_layers.active.data[loop.index].uv = (v.x * 2 * HALF, v.z * TILE_TOP)
        box((2 * HALF, 0.05, 0.05), (0, HALF - 0.02, TILE_TOP), "steel", wall)
    for x in (-4.6, 0, 4.6):
        for y in (-4.4, 0, 4.4):
            box((0.5, 2.6, 0.04), (x, y, HEIGHT - 0.03), "lamp")
            box((0.6, 2.7, 0.03), (x, y, HEIGHT - 0.01), "steel")


def bench(wall, x0, x1):
    """Cupboards under a dark worktop, along a wall from x0 to x1."""
    mid, length, y = (x0 + x1) / 2, x1 - x0, HALF - BENCH_D / 2
    box((length, BENCH_D - 0.06, BENCH_H - 0.14), (mid, y + 0.03, BENCH_H / 2 + 0.05), "cabinet", wall)
    box((length, BENCH_D - 0.16, 0.12), (mid, y + 0.08, 0.06), "dark", wall)
    box((length + 0.04, BENCH_D, 0.05), (mid, y, BENCH_H), "top", wall)
    doors = max(1, round(length / 0.6))
    for i in range(doors):
        x = x0 + length * (i + 0.5) / doors
        box((0.012, 0.01, BENCH_H - 0.2), (x + length / doors / 2, y - BENCH_D / 2 + 0.055, BENCH_H / 2 + 0.05), "dark", wall)
        box((0.16, 0.03, 0.02), (x, y - BENCH_D / 2 + 0.045, BENCH_H - 0.17), "steel", wall)


def bottles(wall, x0, x1, y, z):
    """A row of jars, flasks and bottles."""
    x = x0
    while x < x1:
        r, h, mat = random.uniform(0.04, 0.08), random.uniform(0.14, 0.3), f"glass{random.randrange(len(GLASS))}"
        if random.random() < 0.35:
            tube(r * 1.3, h * 0.7, (x, y, z), mat, wall, top=r * 0.35)
            tube(r * 0.35, h * 0.35, (x, y, z + h * 0.7), mat, wall)
        else:
            tube(r, h, (x, y, z), mat, wall)
            tube(r * 0.75, 0.04, (x, y, z + h), "dark", wall)
        x += r * 2 + random.uniform(0.05, 0.22)


def shelf(wall, x0, x1, z):
    """A wall shelf with its jars."""
    box((x1 - x0, 0.3, 0.035), ((x0 + x1) / 2, HALF - 0.16, z), "cabinet", wall)
    bottles(wall, x0 + 0.1, x1 - 0.1, HALF - 0.17, z + 0.02)


def microscope(wall, x):
    y, z = HALF - 0.42, BENCH_H + 0.025
    box((0.2, 0.28, 0.04), (x, y, z + 0.02), "dark", wall)
    box((0.06, 0.07, 0.36), (x, y + 0.1, z + 0.2), "cabinet", wall)
    box((0.17, 0.17, 0.02), (x, y - 0.02, z + 0.15), "dark", wall)
    arm = tube(0.035, 0.32, (x, y - 0.03, z + 0.2), "cabinet", wall)
    arm.rotation_euler.x += 0.5


def monitor(wall, x):
    y, z = HALF - 0.35, BENCH_H + 0.025
    box((0.24, 0.18, 0.02), (x, y, z + 0.01), "dark", wall)
    box((0.05, 0.05, 0.2), (x, y + 0.03, z + 0.1), "dark", wall)
    box((0.66, 0.04, 0.4), (x, y, z + 0.36), "dark", wall)
    box((0.62, 0.01, 0.36), (x, y - 0.026, z + 0.36), "screen", wall)


def lightbox(wall, x, z=1.75):
    """X-ray films on a lit panel: a rib cage in a few strokes."""
    box((1.5, 0.07, 0.95), (x, HALF - 0.04, z), "steel", wall)
    for side in (-0.36, 0.36):
        box((0.66, 0.01, 0.84), (x + side, HALF - 0.085, z), "screen", wall)
        box((0.035, 0.01, 0.74), (x + side, HALF - 0.095, z), "film", wall)
        for rib in range(6):
            for way in (-1, 1):
                obj = box((0.22, 0.01, 0.025), (x + side + way * 0.13, HALF - 0.095, z + 0.28 - rib * 0.1), "film", wall)
                obj.rotation_euler.y = way * 0.35


def chart(wall, x, z=1.75):
    """A rolled wall chart with a small standing figure."""
    box((0.86, 0.012, 1.2), (x, HALF - 0.03, z), "paper", wall)
    for end in (-0.61, 0.61):
        box((0.94, 0.04, 0.04), (x, HALF - 0.04, z + end), "dark", wall)
    y = HALF - 0.045
    box((0.13, 0.01, 0.15), (x, y, z + 0.42), "figure", wall)
    box((0.25, 0.01, 0.36), (x, y, z + 0.13), "figure", wall)
    for way in (-1, 1):
        box((0.06, 0.01, 0.42), (x + way * 0.18, y, z + 0.09), "figure", wall)
        box((0.095, 0.01, 0.46), (x + way * 0.07, y, z - 0.29), "figure", wall)


def windows(wall, xs):
    for x in xs:
        box((1.5, 0.06, 1.25), (x, HALF - 0.01, 3.1), "steel", wall)
        box((1.38, 0.02, 1.13), (x, HALF - 0.05, 3.1), "window", wall)
        box((0.05, 0.04, 1.2), (x, HALF - 0.07, 3.1), "steel", wall)


def stool(x, y):
    tube(0.19, 0.06, (x, y, 0.62), "dark")
    tube(0.03, 0.6, (x, y, 0.04), "steel")
    tube(0.23, 0.04, (x, y, 0.0), "steel")


def furnish():
    # Behind the body: the calm wall. What tells of a lab stands to its sides.
    bench(0, -6.9, 6.9)
    lightbox(0, -3.3)
    chart(0, 2.0)
    chart(0, 3.15)
    shelf(0, -6.6, -4.4, 1.65)
    shelf(0, 4.0, 6.7, 1.65)
    microscope(0, -1.25)
    microscope(0, 1.2)
    monitor(0, 4.6)
    bottles(0, -6.5, -1.7, HALF - 0.3, BENCH_H + 0.025)
    bottles(0, 1.6, 4.1, HALF - 0.3, BENCH_H + 0.025)
    # The two sides: windows over benches.
    for wall in (1, 3):
        bench(wall, -6.0, 6.0)
        windows(wall, (-4.4, -1.5, 1.5, 4.4))
        shelf(wall, -5.6, -2.6, 1.65)
        shelf(wall, 2.6, 5.6, 1.65)
        microscope(wall, -1.2)
        monitor(wall, 1.0)
        bottles(wall, 2.0, 5.4, HALF - 0.3, BENCH_H + 0.025)
        bottles(wall, -5.4, -2.2, HALF - 0.3, BENCH_H + 0.025)
    # In front of the body: the way in.
    box((1.9, 0.08, 2.4), (0, HALF - 0.02, 1.2), "steel", 2)
    for way in (-1, 1):
        box((0.88, 0.05, 2.28), (way * 0.46, HALF - 0.07, 1.14), "cabinet", 2)
        box((0.3, 0.02, 0.7), (way * 0.46, HALF - 0.1, 1.65), "window", 2)
    bench(2, -6.9, -2.0)
    bench(2, 2.0, 6.9)
    lightbox(2, 3.6)
    chart(2, -2.6)
    shelf(2, -6.4, -3.6, 1.6)
    bottles(2, -6.4, -2.6, HALF - 0.3, BENCH_H + 0.025)
    for x, y in ((-4.4, 5.3), (3.4, 5.4), (5.3, 3.2), (-5.4, -2.2), (5.4, -1.8), (3.6, -5.4)):
        stool(x, y)


def render(path):
    """One 360 degree picture from eye height, on the graphics card."""
    scene = bpy.context.scene
    camera = bpy.data.cameras.new("eye")
    camera.type, camera.panorama_type = "PANO", "EQUIRECTANGULAR"
    eye = bpy.data.objects.new("eye", camera)
    eye.location, eye.rotation_euler = (0, 0, EYE), (math.pi / 2, 0, 0)   # its middle looks at the wall behind the body
    scene.collection.objects.link(eye)
    scene.camera = eye
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type == "OPTIX"
    scene.render.engine, scene.cycles.device = "CYCLES", "GPU"
    scene.cycles.samples, scene.cycles.use_denoising = SAMPLES, True
    scene.world = bpy.data.worlds.new("air")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.0
    scene.view_settings.view_transform = "Standard"
    scene.render.resolution_x, scene.render.resolution_y = WIDTH, WIDTH // 2
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


for thing in list(bpy.data.objects):
    bpy.data.objects.remove(thing)
shell()
furnish()
render(sys.argv[sys.argv.index("--") + 1])
