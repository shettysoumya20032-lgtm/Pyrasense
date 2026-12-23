"""The fire of 7 March 2021, close up: the measured smoke trail, the flame pixels, the burnt patch and the pictures of it.

    python scripts/earth/fire_scene.py [raw folder] [output folder]

build.py calls this too. It writes
  fire-map.bin     160 x 160 x 4 bytes, 20 m pixels, north to south: smoke, distance along the smoke trail, heat, burnt
  spot, spot_ir    7 km around the fire for the flight: true colour, and infrared without the flames (the page draws those)
  fire-photo-10m, fire-ir-10m  the same 3.2 km in true colour and infrared as the satellite recorded them, enlarged
hd.py paints the sharp pictures of the same places.
"""
import glob
import sys

import numpy as np
from PIL import Image, ImageFilter
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject, transform
from scipy.interpolate import splev, splprep
from scipy.ndimage import binary_dilation, gaussian_filter, label, map_coordinates, median_filter, zoom

from common import FIRE_LAT, FIRE_LON, haze_of, light_from, pil, saturate, save

MAP = dict(e=656100., n=1272500., size=3200., px=160)  # south-west of the fire, so that the whole trail fits (EPSG:32643)
TRAIL_KM = 2.4  # what 255 means in the second channel
# Points along the smoke, read off the blue-to-green picture of the scene; the path between them is smoothed
PATH = [(658330, 1271560), (658235, 1271330), (658150, 1271120), (657960, 1270985), (657745, 1270870), (657420, 1270700), (657050, 1270520), (656650, 1270330)]


class Fire:
    def __init__(self, raw):
        z = np.load(glob.glob(f'{raw}/s2/near_*.npz')[0])
        self.photo, self.b = z['a'].astype('float32') / 255, z['b']
        self.ir = np.load(f'{raw}/ir7.npz')['a'].astype('float32') / 10000  # b12, b11, b8a; 20 m pixels, 7.6 km
        (x,), (y,) = transform('EPSG:4326', 'EPSG:32643', [FIRE_LON], [FIRE_LAT])
        self.left, self.top = round(x / 20) * 20 - 3800, round(y / 20) * 20 + 3800
        b12, b11, b8a = self.ir
        flame = (b12 > .45) & (b12 > 1.4 * b11)
        g, n = label(flame, np.ones((3, 3)))
        self.flame = g == 1 + np.argmax([(g == k).sum() for k in range(1, n + 1)])
        nbr = (b8a - b12) / (b8a + b12 + 1e-6)
        p, _ = label(((nbr < .02) & (b8a < .2)) | self.flame, np.ones((3, 3)))
        self.burnt = p == p[self.flame][0]
        self.heat = np.where(self.flame, np.clip((b12 - .30) / 1.2, 0, 1), 0)
        self.smoke()

    def smoke(self):
        """How much bluer than its surroundings the air is, followed along the trail and cleaned of roofs."""
        m, k = MAP, int(MAP['size'] / 10)
        r, c = int((self.b[3] - m['n']) / 10), int((m['e'] - self.b[0]) / 10)
        R, G, B = self.photo[:, r:r + k, c:c + k]
        ratio = gaussian_filter(B / np.maximum(.35 * R + .65 * G, .01), 2.0)
        rc = np.argwhere(self.flame)
        start = (self.left + (rc[:, 1].mean() + .5) * 20 + 25, self.top - (rc[:, 0].mean() + .5) * 20 - 15)
        path, _ = splprep(np.array([start, *PATH]).T, s=2.0e3, k=3)
        x, y = map(np.array, splev(np.linspace(0, 1, 1600), path))
        along = np.concatenate([[0], np.cumsum(np.hypot(np.diff(x), np.diff(y)))])
        s = np.arange(0, along[-1], 10.)
        sx, sy = np.interp(s, along, x), np.interp(s, along, y)
        tx, ty = np.gradient(sx), np.gradient(sy)
        l = np.hypot(tx, ty)
        tx, ty = tx / l, ty / l
        across = np.arange(-420, 421, 10.)
        X, Y = sx[:, None] - ty[:, None] * across, sy[:, None] + tx[:, None] * across
        cut = map_coordinates(ratio, [(m['n'] - Y) / 10 - .5, (X - m['e']) / 10 - .5], order=1, mode='nearest')
        cut = median_filter(cut, (17, 7))  # a roof is small, the trail is long
        cut = np.clip((cut - np.percentile(ratio, 62)) / (np.percentile(ratio, 99.4) - np.percentile(ratio, 62)), 0, 1.3)
        half = 62 + 250 * (1 - np.exp(-s / 1500))  # the trail widens as it goes
        inside = np.exp(-(np.abs(across[None]) / half[:, None]) ** 4)
        cut = gaussian_filter(cut * inside, (5, 2.2)) + .12 * inside
        cut *= np.interp(s, [0, 60, 1500, 2300], [.8, 1, 1, .0])[:, None]
        # back onto the map
        n = m['px'] * 2
        gx, gy = np.meshgrid(m['e'] + (np.arange(n) + .5) * m['size'] / n, m['n'] - (np.arange(n) + .5) * m['size'] / n)
        d = (gx[..., None] - sx[::4]) ** 2 + (gy[..., None] - sy[::4]) ** 2
        i = d.argmin(-1) * 4
        side = -(gx - sx[i]) * ty[i] + (gy - sy[i]) * tx[i]
        on = (gx - sx[i]) * tx[i] + (gy - sy[i]) * ty[i]
        v = map_coordinates(cut, [i.astype('float32'), side / 10 + 42], order=1, cval=0)
        v *= np.exp(-(np.clip(np.abs(on) - 12, 0, None) / 45) ** 2)  # nothing before its start or after its end
        self.trail = gaussian_filter(v, 1.5)
        self.trail /= np.percentile(self.trail[self.trail > .1], 98)
        self.dist = gaussian_filter(s[i], 3)
        self.fine = ratio

    def at(self, a, box, w, h, src, order=3):
        """A layer cut to `box` (left, bottom, right, top in metres) at w x h pixels. src: left, top, metres per pixel."""
        l, t, q = src
        x = (box[0] + (np.arange(w) + .5) * (box[2] - box[0]) / w - l) / q - .5
        y = (t - box[3] + (np.arange(h) + .5) * (box[3] - box[1]) / h) / q - .5
        return map_coordinates(a.astype('float32'), np.meshgrid(y, x, indexing='ij'), order=order, mode='constant', cval=0)

    def file(self, out):
        m = MAP
        box = (m['e'], m['n'] - m['size'], m['e'] + m['size'], m['n'])
        ir = (self.left, self.top, 20.)
        heat = self.at(self.heat, box, 160, 160, ir, 0)
        burnt = np.clip(self.at(gaussian_filter(self.burnt.astype('float32'), .7), box, 160, 160, ir), 0, 1)
        half = lambda q: q.reshape(160, 2, 160, 2).mean((1, 3))
        layers = [half(self.trail), half(self.dist) / 1000 / TRAIL_KM, heat, burnt]
        data = np.stack([np.clip(q, 0, 1) * 255 + .5 for q in layers], -1).astype('uint8')
        data.tofile(f'{out}/fire-map.bin')
        print(f'fire-map 160x160x4, {int((heat > 0).sum())} hot pixels')


def natural(x, haze, light, clear=.36, lift=3.2, crisp=.44, colour=.96, sun=.42, shade=.26, depth=.5, gamma=.80):
    """Like relight() in common.py, but with quiet, natural greens."""
    sky, slope, shadow = light
    x = np.maximum(x - clear * haze * np.array([1.0, .93, 1.10], 'float32'), .38 * x)  # dark trees stay dark green, never black
    l = x @ np.array([.3, .59, .11], 'float32')
    d = l + crisp * (.8 * (l - gaussian_filter(l, 1.6)) + .5 * (l - gaussian_filter(l, 9)) + .25 * (l - gaussian_filter(l, 45)))
    x = x * (np.clip(d, .52 * l, None) / np.maximum(l, .004))[..., None]
    y = (1 - np.exp(-lift * x)) ** gamma * np.array([1.0, .965, .90], 'float32')
    y = np.clip(saturate(y, colour), 0, 1)
    # vivid greens go toward olive, as the eye sees a dry hillside in March
    vivid = np.clip(y[..., 1] - np.maximum(y[..., 0], y[..., 2]), 0, 1)[..., None]
    y = y + vivid * np.array([.36, -.12, .02], 'float32')
    f = np.clip((1 + (np.clip(slope, .25, 1.5) - 1) * sun) * (1 - shade * shadow) * (sky / .80) ** depth, .36, 1.45)
    y = y * f[..., None]
    y = np.where(y > .8, .8 + .2 * (1 - np.exp(-(y - .8) / .2)), y)
    return np.clip(y * .985 + .012, 0, 1).astype('float32')


def grain(im, amount, seed=7):
    """A little noise: enlarged 10 m pixels look less soft with it."""
    r, v = np.random.default_rng(seed), np.asarray(im.convert('RGB')).astype('float32') / 255
    t = gaussian_filter(r.normal(size=v.shape[:2]), .8) * 1.6 + gaussian_filter(r.normal(size=v.shape[:2]), 2.2) * 2.2
    return pil(v * (1 + amount * t[..., None]))


def main(raw, out):
    f = Fire(raw)
    f.file(out)
    R = 420  # pixels of 10 m around the fire
    (x,), (y,) = transform('EPSG:4326', 'EPSG:32643', [FIRE_LON], [FIRE_LAT])
    c, r = round((x - f.b[0]) / 10), round((f.b[3] - y) / 10)
    part = np.s_[r - R:r + R, c - R:c + R]
    L, T = f.b[0] + (c - R) * 10, f.b[3] - (r - R) * 10
    g = np.load(f'{raw}/dem/g30_near.npz')
    dem = np.zeros((2 * R // 2, 2 * R // 2), 'float32')
    reproject(g['a'], dem, src_transform=from_bounds(*g['b'], g['a'].shape[1], g['a'].shape[0]), src_crs='EPSG:4326',
              dst_transform=from_bounds(L, T - 20 * R, L + 20 * R, T, R, R), dst_crs='EPSG:32643', resampling=Resampling.cubic)
    light = [zoom(q, 2, order=1) for q in light_from(gaussian_filter(dem, .7), 20.)]
    whole = f.photo.transpose(1, 2, 0)
    haze = np.stack([zoom(q, 4000 / q.shape[0], order=1) for q in haze_of(f.photo, 8)], -1)[part]
    flat = whole[part]
    # the real smoke, brought out: where the trail was measured, its own light blue is added back
    n = MAP['px'] * 2
    here = (MAP['e'], MAP['n'], MAP['size'] / n)
    frame = (L, T - 20 * R, L + 20 * R, T)
    trail = np.clip(f.at(f.trail, frame, 2 * R, 2 * R, here), 0, 1)
    tex = f.at(f.fine, frame, 2 * R, 2 * R, (MAP['e'], MAP['n'], 10.))
    tex = np.clip(.75 + (tex - gaussian_filter(tex, 6)) * 9, .45, 1.15)
    a = np.clip(trail * tex, 0, 1)[..., None]
    lit = natural(flat, haze, light)
    clean = lit
    lit = lit * (1 - .74 * a ** .9) + np.array([.80, .84, .88], 'float32') * .74 * a ** .9

    lat = lambda arr, size, how: _latlon(arr, frame, .032, size, how)
    sharp = lambda im, rad, pc: im.filter(ImageFilter.UnsharpMask(radius=rad, percent=pc, threshold=0))
    # the flight draws the smoke itself, so its ground is the clean one
    save(sharp(pil(lat(clean.transpose(2, 0, 1), 2048, Resampling.lanczos)), 3, 60), out, 'spot', 76, 1100)
    b12, b11, b8a = f.ir
    # infrared: 20 m, with the fine detail of the 10 m photo laid over it
    big = lambda q: f.at(q, frame, 2 * R, 2 * R, (f.left, f.top, 20.))
    l = flat @ np.array([.3, .6, .1], 'float32')
    fine = np.clip(1 + (l - gaussian_filter(l, 1.6)) / np.maximum(gaussian_filter(l, 3), .02) * .55, .6, 1.6)
    near = big(np.where(binary_dilation(f.flame), np.minimum(b8a, .10), b8a))
    v = np.clip((near - .05) / .36, 0, 1) ** 1.25 * fine * np.clip(.5 + .5 * light[1], .6, 1.25) * (1 - .35 * light[2])
    v = np.clip(v + .30 * (v - gaussian_filter(v, 14)), 0, None)
    v = 1.12 * (1 - np.exp(-1.25 * v))  # a soft top instead of flat white patches
    grey = np.stack([v * .47 + .020, v * .55 + .030, v * .64 + .046], -1).astype('float32')
    save(sharp(pil(lat(grey.transpose(2, 0, 1), 2048, Resampling.lanczos)), 3, 70), out, 'spot_ir', 80, 1100)

    # the comparison: 3.2 x 1.8 km with the fire a little above the middle and the smoke running out to the lower left
    cx, cy, w, h = 657950, 1271230, 1600, 900
    box = (cx - w, cy - h, cx + w, cy + h)
    cut = lambda q: np.stack([f.at(q[..., k], box, 1600, 900, (L, T, 10.)) for k in range(3)], -1)
    save(grain(sharp(pil(cut(lit)), 3, 80), .035), out, 'fire-photo-10m', 86, 0)
    im = np.clip(cut(grey), 0, 1)
    im = np.asarray(sharp(pil(im), 3, 90)).astype('float32') / 255
    save(grain(pil(flames(im, f, box)), .025, 9), out, 'fire-ir-10m', 88, 0)


def flames(im, f, box):
    """Every flame pixel as the square it is, coloured by its reading, with a soft glow."""
    h, w = im.shape[:2]
    q = w / (box[2] - box[0])  # picture pixels per metre
    hot, glow = np.zeros((h, w), 'float32'), np.zeros((h, w), 'float32')
    for r, c in np.argwhere(f.flame):
        x0, y0 = (f.left + c * 20 - box[0]) * q, (box[3] - (f.top - r * 20)) * q
        a, b, s = int(round(y0)), int(round(x0)), int(round(20 * q))
        hot[a:a + s - 1, b:b + s - 1] = .25 + .75 * f.heat[r, c]
        glow[a:a + s, b:b + s] = f.heat[r, c]
    ramp = lambda c: np.interp(hot, [0, .25, .5, .75, 1], c)
    col = np.stack([ramp([0, .93, 1, 1, 1]), ramp([0, .20, .42, .70, .95]), ramp([0, .03, .05, .20, .74])], -1)
    halo = np.stack([gaussian_filter(glow, 9) * a + gaussian_filter(glow, 30) * b for a, b in ((.95, 1.5), (.34, .42), (.06, .05))], -1)
    k = (hot > 0)[..., None]
    return np.clip(np.where(k, col, im + halo), 0, 1)


def _latlon(arr, frame, half, size, how):
    out = np.zeros((arr.shape[0], size, size), 'float32')
    for k in range(arr.shape[0]):
        reproject(arr[k], out[k], src_transform=from_bounds(*frame, arr.shape[2], arr.shape[1]), src_crs='EPSG:32643',
                  dst_transform=from_bounds(FIRE_LON - half, FIRE_LAT - half, FIRE_LON + half, FIRE_LAT + half, size, size), dst_crs='EPSG:4326', resampling=how)
    return out.transpose(1, 2, 0)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'data/raw/earth', sys.argv[2] if len(sys.argv) > 2 else 'frontend/public/earth')
