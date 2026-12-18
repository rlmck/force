"""Rebuild Portland's terrain from the Environment Agency's 1 m LIDAR. Outputs are committed.

  python3 -m venv v && v/bin/pip install rasterio pyproj numpy pillow scipy
  git fetch origin claude/project-thread-f1xady
  git archive FETCH_HEAD tools/portland/ea-raw | tar -x -C /tmp/ea      # 1 m tiles, about 110 MB
  v/bin/python tools/portland/build.py                                  # base grid + satellite colour (first)
  v/bin/python tools/portland/build_ea.py /tmp/ea/tools/portland/ea-raw

The raw tiles came from the EA's WCS (see ea-raw/SOURCES.txt). Two things are made from them:

1. The island-wide height grid (height.png, 7.5 m) is resampled from the 1 m data instead of the
   3 m Tilezen tiles: the bare-earth DTM inland, the first-return DSM along the coast so cliff
   edges and the undercliff stay sharp. Outside the LIDAR area the Tilezen heights stay.
2. A 1 m patch around each crag (patch-<id>.png heights, patch-<id>.jpg colour at 0.5 m) from the
   DSM, so detached blocks, pillars and boulders are their real shape: Battleship's fin, the slab
   on Blacknor Beach. The 10 m satellite can't colour rock at that scale, so the colour is baked
   from the geometry: pale Portland limestone with bedding on steep faces, darker hollows between
   boulders, a wet dark band at the waterline, and the satellite's green where it's flat and grassy.
"""
import glob, json, math, os, sys
import numpy as np
from PIL import Image
from pyproj import Transformer
from scipy import ndimage as nd

HERE = os.path.dirname(__file__)
OUT = os.path.join(HERE, '..', '..', 'site', 'game', 'portland')
E0, N1 = 366000, 75000  # top-left of the mosaic (British National Grid)

# Patches: centre (lat, lon), size east-west and north-south in metres. They cover each crag's
# cliff, undercliff and shore; the West Cliffs ones are long and thin because the cliff runs N-S.
PATCHES = [
    ('blacknor', 50.5397, -2.4548, 260, 560),
    ('battleship', 50.5339, -2.4540, 260, 320),
    ('wallsend', 50.5257, -2.4555, 280, 340),
    ('coastguard', 50.5212, -2.4595, 280, 320),
    ('cheyne', 50.5321, -2.4352, 320, 320),
    ('cuttings', 50.5421, -2.4212, 320, 320),
]
STEP, CSTEP = 1.0, 0.5
HSCALE, HOFF = 200.0, 50.0


def mosaic(raw, kind):
    A = np.full((7000, 5000), np.nan, np.float32)
    import rasterio
    for f in glob.glob(os.path.join(raw, kind, '*.tif')):
        b = os.path.basename(f)[:-4]
        e, n = int(b[1:4]), int(b[6:9])
        with rasterio.open(f) as d:
            a = d.read(1).astype(np.float32)
            a[(a < -100) | (a > 1000)] = np.nan
        r, c = (75 - n - 1) * 1000, (e - 366) * 1000
        A[r:r + 1000, c:c + 1000] = a
    return A


def bilinear(A, e, n):
    """Sample a mosaic at British National Grid points (cell centres at +0.5 m)."""
    c = e - E0 - 0.5
    r = N1 - n - 0.5
    c0 = np.clip(np.floor(c).astype(int), 0, A.shape[1] - 2)
    r0 = np.clip(np.floor(r).astype(int), 0, A.shape[0] - 2)
    fc, fr = np.clip(c - c0, 0, 1), np.clip(r - r0, 0, 1)
    return (A[r0, c0] * (1 - fc) * (1 - fr) + A[r0, c0 + 1] * fc * (1 - fr) + A[r0 + 1, c0] * (1 - fc) * fr + A[r0 + 1, c0 + 1] * fc * fr)


def pack(H):
    v = np.round((np.clip(H, -HOFF + 1, 270) + HOFF) * HSCALE).astype(np.uint32)
    return np.stack([(v >> 8) & 255, v & 255, np.zeros_like(v)], -1).astype(np.uint8)


def fbm(shape, scale, seed, oct=4):
    rng = np.random.default_rng(seed)
    out = np.zeros(shape, np.float32)
    amp, tot = 1.0, 0.0
    for o in range(oct):
        s = max(1, int(scale / 2 ** o))
        small = rng.random((shape[0] // s + 2, shape[1] // s + 2)).astype(np.float32)
        out += amp * nd.zoom(small, s, order=1)[:shape[0], :shape[1]]
        tot += amp
        amp *= 0.5
    return out / tot


def main(raw):
    meta = json.load(open(os.path.join(OUT, 'meta.json')))
    dsm, dtm = mosaic(raw, 'dsm'), mosaic(raw, 'dtm')
    sea = np.isnan(dtm) | (dtm < 1.5) | (np.isnan(dsm) & (dtm < 3))
    surf = np.where(np.isnan(dsm), dtm, dsm)
    # coast band: within 250 m of the sea, use the surface model (keeps cliff edges and blocks)
    near = nd.distance_transform_edt(~sea) < 250
    best = np.where(near, surf, np.where(np.isnan(dtm), surf, dtm))
    best[sea] = -2.0
    to_bng = Transformer.from_crs('EPSG:4326', 'EPSG:27700', always_xy=True)

    # 1. the island grid, area-averaged to 7.5 m so it doesn't shimmer, from the 1 m data
    nx, nz, step, x0, z0 = meta['nx'], meta['nz'], meta['step'], meta['x0'], meta['z0']
    hp = np.asarray(Image.open(os.path.join(OUT, 'height.png')).convert('RGB')).astype(np.float64)
    Hold = (hp[..., 0] * 256 + hp[..., 1]) / HSCALE - HOFF
    gx = x0 + np.arange(nx) * step
    gz = z0 + np.arange(nz) * step
    X, Zm = np.meshgrid(gx, gz)
    lon = meta['lon0'] + X / meta['kx']
    lat = meta['lat0'] - Zm / meta['ky']
    E, N = to_bng.transform(lon, lat)
    avg = nd.uniform_filter(np.nan_to_num(best, nan=-2.0), size=5)
    inside = (E > E0 + 3) & (E < E0 + 4997) & (N > N1 - 6997) & (N < N1 - 3)
    Hnew = np.where(inside, bilinear(avg, E, N), Hold)
    # the edges of the LIDAR box blend into the old heights over 60 m
    edge = np.minimum.reduce([E - E0, E0 + 5000 - E, N - (N1 - 7000), N1 - N])
    w = np.clip(edge / 60.0, 0, 1)
    Hnew = Hold + (Hnew - Hold) * w
    Image.fromarray(pack(Hnew)).save(os.path.join(OUT, 'height.png'))

    # satellite colour on the base grid, used as a tint for grass in the patches
    sat = np.asarray(Image.open(os.path.join(OUT, 'colour.jpg')).convert('RGB')).astype(np.float32) / 255

    # 2. a 1 m patch around each crag
    patches = []
    for pid, plat, plon, w_m, h_m in PATCHES:
        cx, cz = (plon - meta['lon0']) * meta['kx'], -(plat - meta['lat0']) * meta['ky']
        px0, pz0 = round(cx - w_m / 2), round(cz - h_m / 2)
        pnx, pnz = int(w_m / STEP) + 1, int(h_m / STEP) + 1
        PX, PZ = np.meshgrid(px0 + np.arange(pnx) * STEP, pz0 + np.arange(pnz) * STEP)
        pE, pN = to_bng.transform(meta['lon0'] + PX / meta['kx'], meta['lat0'] - PZ / meta['ky'])
        # the patches use the surface model throughout: blocks and pillars are what we're after
        H = bilinear(np.where(sea, -2.0, surf), pE, pN)
        # the outer 15 m blends to the island grid, so the patch meets it without a step
        gi = (PX - x0) / step; gj = (PZ - z0) / step
        i0 = np.clip(np.floor(gi).astype(int), 0, nx - 2); j0 = np.clip(np.floor(gj).astype(int), 0, nz - 2)
        fi, fj = gi - i0, gj - j0
        Hb = Hnew[j0, i0] * (1 - fi) * (1 - fj) + Hnew[j0, i0 + 1] * fi * (1 - fj) + Hnew[j0 + 1, i0] * (1 - fi) * fj + Hnew[j0 + 1, i0 + 1] * fi * fj
        Hb = np.where(Hb <= 0.3, -4.0, Hb)
        d = np.minimum.reduce([PX - px0, px0 + w_m - PX, PZ - pz0, pz0 + h_m - PZ])
        k = np.clip(d / 15.0, 0, 1)
        k = k * k * (3 - 2 * k)
        H = Hb + (H - Hb) * k
        Image.fromarray(pack(H)).save(os.path.join(OUT, f'patch-{pid}.png'))

        # colour at 0.5 m, baked from the shape
        cnx, cnz = int(w_m / CSTEP) + 1, int(h_m / CSTEP) + 1
        Hc = nd.zoom(H, (cnz / H.shape[0], cnx / H.shape[1]), order=1)
        gy, gxx = np.gradient(Hc, CSTEP)
        slope = np.hypot(gxx, gy)
        cav = Hc - nd.gaussian_filter(Hc, 6)            # hollows < 0 < ridges, about 3 m across
        rough = np.sqrt(np.maximum(nd.uniform_filter(Hc * Hc, 7) - nd.uniform_filter(Hc, 7) ** 2, 0))
        n1, n2 = fbm(Hc.shape, 40, sum(map(ord, pid))), fbm(Hc.shape, 6, sum(map(ord, pid)) + 1)
        # Portland stone: cream-grey, with bedding bands in the height on steep faces
        bed = 0.5 + 0.5 * np.sin(Hc * 2.4 + n1 * 9)
        rock = np.stack([0.80 + 0.06 * n2 - 0.07 * bed, 0.77 + 0.06 * n2 - 0.07 * bed, 0.70 + 0.05 * n2 - 0.06 * bed], -1)
        # weathered grey faces and pale fresh scars
        rock *= (0.86 + 0.2 * n1)[..., None]
        # grass and scrub from the satellite where it's flattish
        CX, CZ = np.meshgrid(px0 + np.arange(cnx) * CSTEP, pz0 + np.arange(cnz) * CSTEP)
        cj, ci = (CZ - z0) / step, (CX - x0) / step
        s = np.stack([nd.map_coordinates(sat[..., ch], [cj, ci], order=3, mode='nearest') for ch in range(3)], -1)
        s = np.clip(s ** 0.9 * 1.12, 0, 1)
        green = np.clip((s[..., 1] - (s[..., 0] + s[..., 2]) / 2) * 6, 0, 1)
        flat = 1 - np.clip((slope - 0.45) / 0.5, 0, 1)
        grassy = flat * np.clip(green * 1.4 + (rough < 0.25) * 0.4, 0, 1) * (Hc > 6)
        grass = s * (0.85 + 0.3 * n2[..., None])
        col = rock + (grass - rock) * grassy[..., None] * 0.9
        # boulder fields: dark gaps between blocks, light tops
        col *= np.clip(1 + cav * 0.22, 0.45, 1.15)[..., None]
        # the waterline: wet, dark and weedy for the first metre or two
        wet = np.clip(1 - (Hc - 0.5) / 2.0, 0, 1)
        col = col + (np.array([0.27, 0.27, 0.22]) - col) * (wet * 0.75)[..., None]
        col[Hc < -1] = [0.08, 0.2, 0.26]
        Image.fromarray((np.clip(col, 0, 1) * 255).astype(np.uint8)).save(os.path.join(OUT, f'patch-{pid}.jpg'), quality=84)
        patches.append({'id': pid, 'x0': px0, 'z0': pz0, 'nx': pnx, 'nz': pnz, 'step': STEP})
        print(pid, pnx, pnz, float(np.nanmin(H)), float(np.nanmax(H)))

    meta['patches'] = patches
    meta['credits'] = ('Terrain: Environment Agency LIDAR Composite DTM and first-return DSM, 1 m (© Environment Agency copyright and/or database right 2026, '
                       'Open Government Licence v3.0), with Tilezen terrain tiles beyond the survey. Colour: contains modified Copernicus Sentinel data 2024.')
    json.dump(meta, open(os.path.join(OUT, 'meta.json'), 'w'), indent=1)


if __name__ == '__main__':
    main(sys.argv[1])
