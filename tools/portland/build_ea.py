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
    # centred on the upper cliff (Blacknor North to Far South), not the sea ledges below it
    ('blacknor', 50.5397, -2.4530, 360, 560),
    # Fallen Slab: the huge tilted slab on the shore at Blacknor Beach, SY 68005 71945
    ('blacknor-beach', 50.5462, -2.4532, 260, 260),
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


def bake(Hc, cstep, CX, CZ, sat, meta, seed):
    """Colour from shape: limestone, bedding, hollows, the waterline, and the satellite's green on flat ground."""
    nx, nz, step, x0, z0 = meta['nx'], meta['nz'], meta['step'], meta['x0'], meta['z0']
    gy, gxx = np.gradient(Hc, cstep)
    slope = np.hypot(gxx, gy)
    R = max(1.0, 3.0 / cstep)
    cav = Hc - nd.gaussian_filter(Hc, R * 2)
    k = max(3, int(round(3.5 / cstep)) | 1)
    rough = np.sqrt(np.maximum(nd.uniform_filter(Hc * Hc, k) - nd.uniform_filter(Hc, k) ** 2, 0))
    n1, n2 = fbm(Hc.shape, max(4, 20 / cstep), seed), fbm(Hc.shape, max(2, 3 / cstep), seed + 1)
    bed = 0.5 + 0.5 * np.sin(Hc * 2.4 + n1 * 9)
    rock = np.stack([0.80 + 0.06 * n2 - 0.07 * bed, 0.77 + 0.06 * n2 - 0.07 * bed, 0.70 + 0.05 * n2 - 0.06 * bed], -1)
    rock *= (0.86 + 0.2 * n1)[..., None]
    cj, ci = (CZ - z0) / step, (CX - x0) / step
    s = np.stack([nd.map_coordinates(sat[..., ch], [cj, ci], order=3, mode='nearest') for ch in range(3)], -1)
    s = np.clip(np.clip(s, 0, 1) ** 0.9 * 1.12, 0, 1)
    green = np.clip((s[..., 1] - (s[..., 0] + s[..., 2]) / 2) * 6, 0, 1)
    flat = 1 - np.clip((slope - 0.45) / 0.5, 0, 1)
    grassy = flat * np.clip(green * 1.4 + (rough < 0.25) * 0.4, 0, 1) * (Hc > 6)
    grass = s * (0.85 + 0.3 * n2[..., None])
    col = rock + (grass - rock) * grassy[..., None] * 0.9
    col *= np.clip(1 + cav * 0.22, 0.45, 1.15)[..., None]
    wet = np.clip(1 - (Hc - 0.5) / 2.0, 0, 1)
    col = col + (np.array([0.27, 0.27, 0.22]) - col) * (wet * 0.75)[..., None]
    col[Hc < -1] = [0.08, 0.2, 0.26]
    return col


class Photos:
    """The EA's aerial photos (ea-raw/photo/25cm and 50cm, 1 km JPEG tiles, north up), sampled at
    British National Grid points. Finest available first. Returns None where there's no photo."""
    def __init__(self, raw):
        self.dirs = [(d, r) for d, r in ((os.path.join(raw, 'photo', '25cm'), 0.25), (os.path.join(raw, 'photo', '50cm'), 0.5)) if os.path.isdir(d)]
        self.cache = {}

    def tile(self, d, res, e, n):
        key = (d, e, n)
        if key not in self.cache:
            f = os.path.join(d, f'E{e}_N{n:03d}.jpg')
            self.cache[key] = np.asarray(Image.open(f).convert('RGB')).astype(np.float32) / 255 if os.path.exists(f) else None
        return self.cache[key]

    def sample(self, E, N):
        if not self.dirs:
            return None
        out = np.full(E.shape + (3,), np.nan, np.float32)
        for d, res in reversed(self.dirs):  # coarse first, then finer over it
            ek, nk = np.floor(E / 1000).astype(int), np.floor(N / 1000).astype(int)
            for e, n in set(zip(ek.ravel().tolist(), nk.ravel().tolist())):
                img = self.tile(d, res, e, n)
                if img is None:
                    continue
                m = (ek == e) & (nk == n)
                px = img.shape[1] / 1000.0
                c = (E[m] - e * 1000) * px - 0.5
                r = ((n + 1) * 1000 - N[m]) * px - 0.5
                out[m] = np.stack([nd.map_coordinates(img[..., ch], [r, c], order=1, mode='nearest') for ch in range(3)], -1)
        # black inside a tile is no data (outside the flight), not ground
        out[out.max(-1) < 0.03] = np.nan
        return out


def with_photo(col, photo, Hc):
    """Use the photo where there is one; keep the shape bake on steep faces (a top-down photo
    stretches down a wall) and below the waterline."""
    if photo is None:
        return col
    gy, gx = np.gradient(Hc)
    have = ~np.isnan(photo[..., 0])
    w = np.where(have, 1.0, 0.0) * (Hc > -0.5)
    p = np.where(have[..., None], photo, col)
    return col + (p - col) * w[..., None]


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
    photos = Photos(raw)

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

    best2 = nd.uniform_filter(np.nan_to_num(best, nan=-2.0), size=2)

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
        # the outer 15 m blends to the 2 m tile surface, so the patch meets the tiles without a step
        Hb = bilinear(best2, pE, pN)
        Hb = np.where(Hb <= 0.3, -4.0, Hb)
        d = np.minimum.reduce([PX - px0, px0 + w_m - PX, PZ - pz0, pz0 + h_m - PZ])
        k = np.clip(d / 15.0, 0, 1)
        k = k * k * (3 - 2 * k)
        H = Hb + (H - Hb) * k
        Image.fromarray(pack(H)).save(os.path.join(OUT, f'patch-{pid}.png'))

        cs = 0.25 if photos.dirs else CSTEP  # the photos are 25 cm on the coast: keep it
        cnx, cnz = int(w_m / cs) + 1, int(h_m / cs) + 1
        Hc = nd.zoom(H, (cnz / H.shape[0], cnx / H.shape[1]), order=1)
        CX, CZ = np.meshgrid(px0 + np.arange(cnx) * cs, pz0 + np.arange(cnz) * cs)
        col = bake(Hc, cs, CX, CZ, sat, meta, sum(map(ord, pid)))
        if photos.dirs:
            cE, cN = to_bng.transform(meta['lon0'] + CX / meta['kx'], meta['lat0'] - CZ / meta['ky'])
            col = with_photo(col, photos.sample(cE, cN), Hc)
        Image.fromarray((np.clip(col, 0, 1) * 255).astype(np.uint8)).save(os.path.join(OUT, f'patch-{pid}.jpg'), quality=84)
        patches.append({'id': pid, 'x0': px0, 'z0': pz0, 'nx': pnx, 'nz': pnz, 'step': STEP})
        print(pid, pnx, pnz, float(np.nanmin(H)), float(np.nanmax(H)))

    # 3. the whole LIDAR area as 1 km tiles of 2 m heights, streamed by the game with distance LOD
    os.makedirs(os.path.join(OUT, 't'), exist_ok=True)
    from_bng = Transformer.from_crs('EPSG:27700', 'EPSG:4326', always_xy=True)
    tiles = []
    TN = 501
    for e in range(366, 371):
        for n in range(68, 75):
            ii, jj = np.meshgrid(np.arange(TN) * 2.0, np.arange(TN) * 2.0)
            E = e * 1000 + ii; N = (n + 1) * 1000 - jj
            H = bilinear(best2, E, N)
            if (H > 0.5).mean() < 0.002:
                continue
            H = np.where(H <= 0.3, -4.0, H)
            # an affine fit from grid (i, j) to the game's metres (x east, z south)
            si, sj = np.meshgrid(np.linspace(0, TN - 1, 5), np.linspace(0, TN - 1, 5))
            lon, lat = from_bng.transform(e * 1000 + si * 2.0, (n + 1) * 1000 - sj * 2.0)
            gx = (lon - meta['lon0']) * meta['kx']; gz = -(lat - meta['lat0']) * meta['ky']
            Amat = np.stack([np.ones(si.size), si.ravel(), sj.ravel()], -1)
            ax = np.linalg.lstsq(Amat, gx.ravel(), rcond=None)[0]; az = np.linalg.lstsq(Amat, gz.ravel(), rcond=None)[0]
            tid = f'E{e}_N{n:03d}'
            Image.fromarray(pack(H)).save(os.path.join(OUT, 't', tid + '.png'))
            # colour at 2 m (a stand-in until the aerial photos are in)
            CX = ax[0] + ax[1] * ii / 2 + ax[2] * jj / 2; CZ = az[0] + az[1] * ii / 2 + az[2] * jj / 2
            col = bake(H, 2.0, CX, CZ, sat, meta, e * 100 + n)
            hi = False
            if photos.dirs:
                # the tile's colour from the photos: 1 m (1024 px) always, 50 cm (2048 px) for close up
                # where the photos reach (the 2014 flight stops at about E369)
                for size, suffix, q in ((1024, '', 84), (2048, '-hi', 82)):
                    u = (np.arange(size) + 0.5) * (1000.0 / size)
                    UE, UN = np.meshgrid(e * 1000 + u, (n + 1) * 1000 - u)
                    ph = photos.sample(UE, UN)
                    if suffix and not hi:
                        continue
                    hi = hi or bool((~np.isnan(ph[..., 0])).mean() > 0.02)
                    Hs = nd.zoom(H, size / H.shape[0], order=1)
                    base = nd.zoom(col, (size / col.shape[0], size / col.shape[1], 1), order=1)
                    out = with_photo(base, ph, Hs)
                    Image.fromarray((np.clip(out, 0, 1) * 255).astype(np.uint8)).save(os.path.join(OUT, 't', tid + suffix + '.jpg'), quality=q)
            else:
                Image.fromarray((np.clip(col, 0, 1) * 255).astype(np.uint8)).save(os.path.join(OUT, 't', tid + '.jpg'), quality=82)
            tiles.append({'id': tid, 'n': TN, 'hi': hi, 'ax': [round(v, 4) for v in ax], 'az': [round(v, 4) for v in az]})
    meta['tiles'] = tiles
    meta['patches'] = patches
    meta['credits'] = ('Terrain: Environment Agency LIDAR Composite DTM and first-return DSM, 1 m (© Environment Agency copyright and/or database right 2026, '
                       'Open Government Licence v3.0), with Tilezen terrain tiles beyond the survey. Colour: Environment Agency Vertical Aerial Photography 2014 (© Environment Agency copyright and/or database right 2014, OGL v3) '
                       'and contains modified Copernicus Sentinel data 2024.')
    json.dump(meta, open(os.path.join(OUT, 'meta.json'), 'w'), indent=1)


if __name__ == '__main__':
    main(sys.argv[1])
