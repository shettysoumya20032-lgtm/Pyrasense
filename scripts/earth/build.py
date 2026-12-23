"""Turn the downloads into the pictures the website uses. Takes about a minute.

    python scripts/earth/build.py [raw folder] [output folder, default frontend/public/earth]

Every map picture is a square lat/lon box centred on the study area (LAT, LON in common.py), those of the fire (fire_scene.py) and the sharp, painted ones: study.webp, cut on the app's own 100 m grid (EPSG:32643), and the fire's (hd.py).
still-*.webp are frames of the finished flight, saved from the browser; this script does not make them.
"""
import glob
import os
import sys

import numpy as np
from PIL import Image, ImageFilter
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates, zoom

import fire_scene
import hd
from common import LAT, LON, floats, grade_bm, haze_of, light_from, pil, relight, richer, save

RAW = sys.argv[1] if len(sys.argv) > 1 else 'data/raw/earth'
OUT = sys.argv[2] if len(sys.argv) > 2 else 'frontend/public/earth'
os.makedirs(f'{OUT}/m', exist_ok=True)
jpg = lambda n: Image.open(f'{RAW}/gibs/{n}.jpg').convert('RGB')


def whole(prefix):
    im = Image.new('RGB', (8192, 4096))
    for r in range(2):
        for c in range(4):
            im.paste(jpg(f'{prefix}_{r}{c}'), (c * 2048, r * 2048))
    return im


def box(im, h, n):
    w, t = im.size
    return im.resize((n, n), Image.LANCZOS, box=((LON - h + 180) / 360 * w, (90 - LAT - h) / 180 * t, (LON + h + 180) / 360 * w, (90 - LAT + h) / 180 * t))


def globe():
    base = whole('bm')
    save(richer(grade_bm(floats(base.resize((2048, 1024), Image.LANCZOS)))), OUT, 'globe', 78)
    save(richer(grade_bm(floats(box(base, 60, 2560)))), OUT, 'hemi', 78)
    # Clouds: where that day's picture is white and the cloud-free map is not
    bm = np.asarray(base.resize((4096, 2048), Image.BOX)).astype('float32')
    vi = np.asarray(whole('v07').resize((4096, 2048), Image.BOX)).astype('float32')
    low, spread, sea = vi.min(2), vi.max(2) - vi.min(2), bm[..., 2] - bm[..., 0] > 8
    v = low - .55 * np.maximum(0, np.minimum(bm.min(2), 200) - 30) - np.maximum(0, spread - 24)
    a = np.clip((v - np.where(sea, 84, 104)) / 154, 0, 1) ** 1.12
    a[vi.sum(2) < 8] = 0
    # Sun glare on the sea is a smooth streak in the middle of each orbit: keep only the fine cloud detail there
    yy, xx = np.mgrid[0:2048, 0:4096].astype('float32')
    lat, lon, glare = 90 - (yy + .5) * 180 / 2048, (xx + .5) * 360 / 4096 - 180, np.zeros_like(a)
    for orbit in (15, 40.8, 65.9, 90.6, 117.6, 143):
        glare = np.maximum(glare, np.exp(-(((lon - orbit + .24 * lat) / 3.4) ** 4 + ((lat + 2) / 21) ** 4)))
    soft = gaussian_filter(np.where(sea, a, 0), 9)
    clouds = pil(np.where(sea, a * (1 - glare) + np.clip(a - soft * 1.2, 0, 1) * glare, a))
    save(clouds.resize((1536, 768), Image.LANCZOS), OUT, 'clouds_globe', 62)
    save(box(clouds, 60, 2048), OUT, 'clouds', 66)
    # City lights: the lamps without the moonlit ground
    l = np.asarray(jpg('lights_r40')).astype('float32')
    lamps = np.clip((np.minimum(l[..., 0], l[..., 1] * 1.08) - 58) / 150, 0, 1) ** .9
    save(pil(lamps).resize((2560, 2560), Image.LANCZOS), OUT, 'lights', 72)


def mosaic(n=2400, h=.9):
    """200 km of Sentinel-2: 7 March first, then 14 and 4 March where that pass did not reach, matched where they overlap."""
    to, acc, have = from_bounds(LON - h, LAT - h, LON + h, LAT + h, n, n), np.zeros((3, n, n), 'float32'), np.zeros((n, n), bool)
    for key in ('EM_20210307', 'EN_20210307', 'EP_20210307', 'FN_20210307', 'FP_20210307', 'FM_20210307', 'GN_20210314', 'GP_20210314',
                'GM_20210314', 'FN_20210314', 'FP_20210314', 'FM_20210314', 'FN_20210304_1', 'FN_20210304_0'):
        z = np.load(glob.glob(f'{RAW}/s2/wide_S2A_43P{key}*.npz')[0])
        a = z['a'].astype('float32')
        a[:, a.sum(0) <= 6] = np.nan
        r = np.full((3, n, n), np.nan, 'float32')
        for k in range(3):
            reproject(a[k], r[k], src_transform=from_bounds(*z['b'], a.shape[2], a.shape[1]), src_crs=str(z['crs']), dst_transform=to,
                      dst_crs='EPSG:4326', resampling=Resampling.bilinear, src_nodata=np.nan, dst_nodata=np.nan)
        valid = np.isfinite(r).all(0)
        both = valid & have
        if both.sum() > 4000:
            for k in range(3):
                r[k] *= np.clip(np.median(acc[k][both]) / max(1, np.median(r[k][both])), .7, 1.4)
        w = np.clip(distance_transform_edt(valid) / 40, 0, 1)
        old = np.where(have, np.clip(distance_transform_edt(have) / 40, 0, 1), 0)
        mix = np.where(valid & ~have, 1, np.where(both, w * (1 - old), 0))
        for k in range(3):
            acc[k] = np.where(mix > 0, acc[k] * (1 - mix) + np.nan_to_num(r[k]) * mix, acc[k])
        have |= valid
    return acc.transpose(1, 2, 0) / 255


def big_heights():
    big = np.zeros((1800, 1800), 'float32')
    for i, la in enumerate((12, 11, 10)):
        for j, lo in enumerate((75, 76, 77)):
            big[i * 600:(i + 1) * 600, j * 600:(j + 1) * 600] = np.load(f'{RAW}/dem/g90_N{la}E{lo}.npz')['a']
    return big


def ground():
    r15, r4 = richer(grade_bm(floats(jpg('bm_r15')))), richer(grade_bm(floats(jpg('bm_r4'))))
    save(r15, OUT, 'r15', 78)
    save(r4, OUT, 'r4', 78)

    # 200 km around: cleared and lit from the 90 m heights
    n, h = 2048, .9
    raw = floats(pil(mosaic()).resize((n, n), Image.LANCZOS))
    la, lo = LAT + h - (np.arange(n) + .5) * 2 * h / n, LON - h + (np.arange(n) + .5) * 2 * h / n
    dem = map_coordinates(big_heights(), np.meshgrid((13 - la) * 600 - .5, (lo - 75) * 600 - .5, indexing='ij'), order=1, mode='nearest').astype('float32')
    grow = lambda q, size: np.stack([zoom(q[k], size / q.shape[1], order=1) for k in range(3)], -1)
    haze = grow(haze_of(raw.transpose(2, 0, 1), 4), n)
    w = relight(raw, haze, light_from(dem, 2 * h * 110574 / n, 2.2), clear=.5, lift=3.1, crisp=.3, sun=.42, shade=.22, depth=.45, gamma=.80)
    a, b = int(n * .4), int(n * .6)
    under = floats(pil(r4[a:b, a:b]).resize((n, n), Image.BICUBIC))
    # toward its edges the photo takes on the Blue Marble's broad colour, so the hand-over does not show
    blur = lambda x: np.stack([gaussian_filter(floats(pil(x).resize((256, 256), Image.BOX))[..., k], 9, mode='nearest') for k in range(3)], -1)
    d = np.abs(np.arange(256) - 127.5) / 128
    m = np.clip((np.maximum(d[:, None], d[None]) - .45) / .53, 0, 1)
    fix = (blur(under) - blur(w)) * (m * m * (3 - 2 * m))[..., None]
    save(w + np.stack([zoom(fix[..., k], 8, order=1) for k in range(3)], -1), OUT, 'wide', 70)

    # 40 km around at 10 m: cleared and lit from the 30 m heights
    z = np.load(glob.glob(f'{RAW}/s2/near_*.npz')[0])
    photo, bounds = z['a'].astype('float32') / 255, z['b']
    here = from_bounds(*bounds, 4000, 4000)
    g = np.load(f'{RAW}/dem/g30_near.npz')
    dem = np.zeros((2000, 2000), 'float32')
    reproject(g['a'], dem, src_transform=from_bounds(*g['b'], g['a'].shape[1], g['a'].shape[0]), src_crs='EPSG:4326',
              dst_transform=from_bounds(*bounds, 2000, 2000), dst_crs='EPSG:32643', resampling=Resampling.cubic)
    light = [zoom(q, 2, order=1) for q in light_from(gaussian_filter(dem, .7), 20.)]
    haze, flat = grow(haze_of(photo, 8), 4000), photo.transpose(1, 2, 0)
    lit = relight(flat, haze, light).transpose(2, 0, 1)
    p = lambda v: int(round(v / 10))
    del haze, flat, light

    def cut(arr, src, h, size, lat=LAT, lon=LON, how=Resampling.cubic):
        r = np.zeros((arr.shape[0], size, size), 'float32')
        for k in range(arr.shape[0]):
            reproject(arr[k], r[k], src_transform=src, src_crs='EPSG:32643', dst_transform=from_bounds(lon - h, lat - h, lon + h, lat + h, size, size), dst_crs='EPSG:4326', resampling=how)
        return r.transpose(1, 2, 0)

    save(cut(lit, here, .178, 2048, how=Resampling.average), OUT, 'mid', 70)
    save(cut(lit, here, .09, 2048), OUT, 'near', 72)

    # heights of the study area every 25 m, 257 x 257 points, north to south: the 3D block
    fine = np.zeros((257, 257), 'float32')
    reproject(g['a'], fine, src_transform=from_bounds(*g['b'], g['a'].shape[1], g['a'].shape[0]), src_crs='EPSG:4326',
              dst_transform=from_bounds(656000 - 12.5, 1268500 - 12.5, 662400 + 12.5, 1274900 + 12.5, 257, 257), dst_crs='EPSG:32643', resampling=Resampling.cubic)
    np.round(gaussian_filter(fine, .6) * 10).astype('<i2').tofile(f'{OUT}/study-heights.bin')
    print(f'study heights 257x257, {fine.min():.0f} to {fine.max():.0f} m')


def heights(n=512, h=.88, a=.12):
    """The exact points the website draws: node i sits at s = 2i/(n-1) - 1, offset h (a s + (1-a) s^5) degrees (see earth/geo.ts)."""
    lat0, lon0 = LAT - .028, LON + .028
    big = big_heights()
    z = np.load(f'{RAW}/dem/g30_near.npz')
    fine, (w, s, e, t) = z['a'], z['b']
    k = np.linspace(-1, 1, n)
    off = h * (a * k + (1 - a) * k ** 5)
    la, lo = (lat0 - off)[:, None] + np.zeros((1, n)), (lon0 + off)[None, :] + np.zeros((n, 1))
    coarse = map_coordinates(big, [(13 - la) * 600 - .5, (lo - 75) * 600 - .5], order=1, mode='nearest')
    fy, fx = (t - la) / (t - s) * fine.shape[0] - .5, (lo - w) / (e - w) * fine.shape[1] - .5
    near = map_coordinates(gaussian_filter(fine, .8), [fy, fx], order=1, mode='nearest')
    u = np.minimum.reduce([fy / fine.shape[0], 1 - fy / fine.shape[0], fx / fine.shape[1], 1 - fx / fine.shape[1]])
    m = np.clip(u / .06, 0, 1)
    edge = np.clip((1 - np.maximum(abs(k)[:, None], abs(k)[None])) / .05, 0, 1)
    dm = np.round(np.maximum(coarse * (1 - m) + near * m, 0) * edge * 10).astype('<i2')
    dm.tofile(f'{OUT}/heights.bin')
    i = np.linspace(0, n - 1, n // 2)
    np.round(map_coordinates(dm.astype('float32'), np.meshgrid(i, i, indexing='ij'), order=1)).astype('<i2').tofile(f'{OUT}/m/heights.bin')
    print(f'heights {n}x{n}, 0 to {dm.max() / 10:.0f} m')


if __name__ == '__main__':
    globe()
    ground()
    heights()
    fire_scene.main(RAW, OUT)
    hd.main(RAW, OUT)
