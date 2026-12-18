"""Build the game's Portland terrain from open data. Run once; the outputs are committed.

  python3 -m venv v && v/bin/pip install rasterio pyproj numpy pillow
  v/bin/python tools/portland/build.py

Heights: Tilezen/Mapzen terrain tiles on AWS (zoom 15, about 3 m), which for England are the
Environment Agency's LIDAR. Colour: one cloud-free Copernicus Sentinel-2 true-colour scene (10 m).
Writes site/game/portland/height.png (16-bit height packed in red and green), colour.jpg and
meta.json (grid size, spacing, origin and the projection the game uses).
"""
import io, json, math, os, urllib.request
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'site', 'game', 'portland')
CACHE = os.path.join(os.path.dirname(__file__), '.cache')
LON0, LAT0 = -2.437, 50.546          # the game's origin, roughly the middle of the island
WEST, EAST, SOUTH, NORTH = -2.476, -2.400, 50.509, 50.584
STEP = 7.5                            # metres between height samples
Z = 15
SCENE = ('2024/7', 'S2A_30UWB_20240727_0_L2A')  # clearest summer pass over the island (SCL check)
KX = math.cos(math.radians(LAT0)) * 111320.0
KY = 110574.0
HSCALE, HOFF = 200.0, 50.0            # stored value = (h + 50) * 200, so -50..277 m in 0.005 m steps

def merc(lat, lon):
    n = 2 ** Z
    return (lon + 180) / 360 * n * 256, (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n * 256

def tile(x, y):
    os.makedirs(CACHE, exist_ok=True)
    fn = os.path.join(CACHE, f'{Z}_{x}_{y}.png')
    if not os.path.exists(fn):
        open(fn, 'wb').write(urllib.request.urlopen(f'https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{Z}/{x}/{y}.png').read())
    a = np.asarray(Image.open(fn).convert('RGB')).astype(np.float64)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

def main():
    x0, y0 = merc(NORTH, WEST); x1, y1 = merc(SOUTH, EAST)
    tx0, ty0, tx1, ty1 = int(x0 // 256) - 1, int(y0 // 256) - 1, int(x1 // 256) + 1, int(y1 // 256) + 1
    M = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256))
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            M[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = tile(tx, ty)
    # the game's grid: x east, z south, in metres from (LON0, LAT0)
    xw, xe = (WEST - LON0) * KX, (EAST - LON0) * KX
    zn, zs = -(NORTH - LAT0) * KY, -(SOUTH - LAT0) * KY
    nx, nz = int((xe - xw) / STEP) + 1, int((zs - zn) / STEP) + 1
    gx = xw + np.arange(nx) * STEP
    gz = zn + np.arange(nz) * STEP
    X, Zm = np.meshgrid(gx, gz)
    lon = LON0 + X / KX
    lat = LAT0 - Zm / KY
    n = 2 ** Z
    px = (lon + 180) / 360 * n * 256 - tx0 * 256
    py = (1 - np.log(np.tan(np.radians(lat)) + 1 / np.cos(np.radians(lat))) / np.pi) / 2 * n * 256 - ty0 * 256
    i0, j0 = np.floor(px).astype(int), np.floor(py).astype(int)
    fx, fy = px - i0, py - j0
    H = (M[j0, i0] * (1 - fx) * (1 - fy) + M[j0, i0 + 1] * fx * (1 - fy) + M[j0 + 1, i0] * (1 - fx) * fy + M[j0 + 1, i0 + 1] * fx * fy)
    H = np.clip(H, -HOFF + 1, 270)
    v = np.round((H + HOFF) * HSCALE).astype(np.uint32)
    rgb = np.stack([(v >> 8) & 255, v & 255, np.zeros_like(v)], -1).astype(np.uint8)
    os.makedirs(OUT, exist_ok=True)
    Image.fromarray(rgb).save(os.path.join(OUT, 'height.png'), optimize=True)

    # colour from Sentinel-2, sampled onto the same grid
    import rasterio
    from pyproj import Transformer
    from rasterio.windows import from_bounds
    tr = Transformer.from_crs('EPSG:4326', 'EPSG:32630', always_xy=True)
    ux, uy = tr.transform(lon, lat)
    url = f'/vsicurl/https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/30/U/WB/{SCENE[0]}/{SCENE[1]}/TCI.tif'
    with rasterio.open(url) as s:
        w = from_bounds(ux.min() - 50, uy.min() - 50, ux.max() + 50, uy.max() + 50, s.transform)
        a = s.read(window=w).astype(np.float64)
        wt = s.window_transform(w)
    col = (ux - wt.c) / wt.a - 0.5
    row = (uy - wt.f) / wt.e - 0.5
    c0, r0 = np.clip(np.floor(col).astype(int), 0, a.shape[2] - 2), np.clip(np.floor(row).astype(int), 0, a.shape[1] - 2)
    fc, fr = np.clip(col - c0, 0, 1), np.clip(row - r0, 0, 1)
    C = (a[:, r0, c0] * (1 - fc) * (1 - fr) + a[:, r0, c0 + 1] * fc * (1 - fr) + a[:, r0 + 1, c0] * (1 - fc) * fr + a[:, r0 + 1, c0 + 1] * fc * fr)
    C = np.moveaxis(C, 0, -1)
    # TCI is dark and flat: lift it towards how the island looks on a bright day
    C = np.clip(((C / 255.0) ** 0.8) * 255 * 1.18, 0, 255)
    Image.fromarray(C.astype(np.uint8)).save(os.path.join(OUT, 'colour.jpg'), quality=82)
    meta = {
        'nx': nx, 'nz': nz, 'step': STEP, 'x0': xw, 'z0': zn, 'lon0': LON0, 'lat0': LAT0, 'kx': KX, 'ky': KY,
        'hScale': HSCALE, 'hOff': HOFF,
        'credits': 'Terrain: Environment Agency LIDAR via Tilezen terrain tiles (© Environment Agency copyright and/or database right 2015, Open Government Licence). Colour: contains modified Copernicus Sentinel data 2024.',
    }
    json.dump(meta, open(os.path.join(OUT, 'meta.json'), 'w'), indent=1)
    print(nx, nz, H.min(), H.max())

if __name__ == '__main__':
    main()
