"""High-definition pictures of the land, painted from the 10 m satellite photo.

    python scripts/earth/hd.py [raw folder] [output folder] [only this picture]

The satellite's pixels are 10 m wide, so close up its photo is blurred spots. This paints what stands in them: tree crowns
where a pixel is dark green, bushes and single trees where it is a dark speck in open ground, roofs where it is a bright
speck, and the grain of grass and soil. A height for every tree and roof gives them sun, shade and shadow. Colours and
places come from the photo; the shapes finer than 10 m are drawn, and the website says so. The same trees stand in every
picture, because they are placed by coordinates.
"""
import glob
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from PIL import Image, ImageFilter
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject
from scipy.ndimage import distance_transform_edt, gaussian_filter, grey_opening, label, map_coordinates, maximum_filter, median_filter, minimum_filter, zoom

from common import floats, haze_of, light_from, pil, relight, save
from fire_scene import Fire, natural

E0, N1, SIDE = 655700., 1275200., 700  # the study area with 300 m around it, 10 m pixels (EPSG:32643)
SUN = np.array([np.sin(np.radians(125)), np.cos(np.radians(125))])  # toward the sun, east and north
SUN_UP = np.tan(np.radians(50))


# ---------------------------------------------------------------- noise by coordinates, the same in every picture
def rand(ix, iy, s):
    n = ix.astype('int32').astype('uint32') * np.uint32(374761393) + iy.astype('int32').astype('uint32') * np.uint32(668265263) + np.uint32(s * 982451653 & 0xffffffff)
    n = (n ^ (n >> np.uint32(13))) * np.uint32(1274126177)
    return (n ^ (n >> np.uint32(16))).astype('float32') / np.float32(4294967296)


def vnoise(x, y, s):
    ix, iy = np.floor(x), np.floor(y)
    u, v = (x - ix).astype('float32'), (y - iy).astype('float32')
    u, v = u * u * (3 - 2 * u), v * v * (3 - 2 * v)
    a, b, c, d = rand(ix, iy, s), rand(ix + 1, iy, s), rand(ix, iy + 1, s), rand(ix + 1, iy + 1, s)
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v


def fbm(x, y, s, octaves=3, gain=.5):
    out, amp, total = 0, 1., 0.
    for k in range(octaves):
        out = out + amp * vnoise(x * 2.03 ** k, y * 2.03 ** k, s + 17 * k)
        total += amp
        amp *= gain
    return out / total


smooth = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
lum = lambda c: c[..., 0] * .30 + c[..., 1] * .59 + c[..., 2] * .11
to_linear = lambda c: np.where(c <= .04045, c / 12.92, ((np.maximum(c, 0) + .055) / 1.055) ** 2.4).astype('float32')
to_srgb = lambda c: np.where(c <= .0031308, c * 12.92, 1.055 * np.maximum(c, 1e-8) ** (1 / 2.4) - .055).astype('float32')


def _sticks(n):
    """Straight lines through a point in eight directions, as footprints for the filters."""
    out = []
    for a in np.arange(8) * np.pi / 8:
        f = np.zeros((n, n), bool)
        t = np.linspace(-(n // 2), n // 2, 4 * n)
        f[np.round(n // 2 + t * np.sin(a)).astype(int), np.round(n // 2 + t * np.cos(a)).astype(int)] = True
        out.append(f)
    return out


class Land:
    """What the 10 m photo says about every place: colour of the ground, canopy, single trees, roofs, slope light."""

    def __init__(self, raw):
        self.fire = f = Fire(raw)
        r, c = int((f.b[3] - N1) / 10), int((E0 - f.b[0]) / 10)
        part = np.s_[r:r + SIDE, c:c + SIDE]
        whole = f.photo.transpose(1, 2, 0)[part]
        haze = np.stack([zoom(q, 4000 / q.shape[0], order=1) for q in haze_of(f.photo, 8)], -1)[part]
        g = np.load(f'{raw}/dem/g30_near.npz')
        dem = np.zeros((SIDE // 2, SIDE // 2), 'float32')
        reproject(g['a'], dem, src_transform=from_bounds(*g['b'], g['a'].shape[1], g['a'].shape[0]), src_crs='EPSG:4326',
                  dst_transform=from_bounds(E0, N1 - SIDE * 10, E0 + SIDE * 10, N1, SIDE // 2, SIDE // 2), dst_crs='EPSG:32643', resampling=Resampling.cubic)
        sky, slope, shadow = [zoom(q, 2, order=1) for q in light_from(gaussian_filter(dem, .7), 20.)]
        self.light = np.clip((1 + (np.clip(slope, .25, 1.5) - 1) * .40) * (1 - .24 * shadow) * (sky / .80) ** .5, .42, 1.4)
        self.vivid = relight(whole, haze, (sky, slope, shadow))  # the fuller colours of the maps, see lively()
        flat = (np.full_like(sky, .8), np.ones_like(sky), np.zeros_like(sky))
        self.photo = p = natural(whole, haze, flat, crisp=.35)
        l, green = lum(p), p[..., 1] - p[..., 0]
        self.canopy = smooth(.385, .285, l) * smooth(-.030, .012, green)
        around = median_filter(l, 7)
        self.speck = np.clip((around - l - .055) / .10, 0, 1) * (1 - self.canopy)
        bright = l - grey_opening(l, (5, 5))
        # a road is bright along a line, a roof is a bright speck: what survives an opening with some line is a road
        lines = np.max([grey_opening(l, footprint=q) for q in _sticks(7)], 0)
        spot = np.clip(l - lines, 0, None)
        burnt = map_coordinates(gaussian_filter(f.burnt.astype('float32'), 1.0), [((f.top - (N1 - 5 - np.arange(SIDE) * 10.)) / 20 - .5)[:, None] + np.zeros((1, SIDE)), ((E0 + 5 + np.arange(SIDE) * 10. - f.left) / 20 - .5)[None] + np.zeros((SIDE, 1))], order=1, cval=0)
        self.burnt = np.clip(burnt * 1.6, 0, 1).astype('float32')
        busy = gaussian_filter(smooth(.035, .10, spot), 3.2)  # many specks together: a village
        self.town = smooth(.055, .17, busy)
        away = 1 - maximum_filter(self.burnt, 5)
        self.roof = np.clip(smooth(.040, .115, spot) + .55 * self.town * smooth(.44, .56, l), 0, 1) * smooth(.38, .50, l) * away * smooth(.03, .10, busy + .35 * spot)
        self.speck = self.speck * away
        self.canopy = self.canopy * (1 - .9 * self.burnt)
        # the thin smoke of that morning is painted again later: take its blue out of the ground
        m = f.trail
        q = [(N1 - 5 - np.arange(SIDE) * 10.)[:, None] + np.zeros((1, SIDE)), (E0 + 5 + np.arange(SIDE) * 10.)[None] + np.zeros((SIDE, 1))]
        self.along = map_coordinates(f.dist / 1000, [(1272500. - q[0]) / 10 - .5, (q[1] - 656100.) / 10 - .5], order=1, mode='nearest').astype('float32')
        self.smoke = np.clip(map_coordinates(m, [(1272500. - q[0]) / 10 - .5, (q[1] - 656100.) / 10 - .5], order=1, cval=0), 0, 1).astype('float32')
        hide = (.34 * self.smoke)[..., None]
        clear = np.clip((p - hide * np.array([.60, .68, .76], 'float32')) / (1 - hide), 0, 1)
        # what stands on the ground is filled from the open ground beside it; everything else stays as the photo has it
        hidden = np.clip(self.canopy * 1.3 + self.speck * 2.2, 0, 1)
        open_ = (1 - hidden) ** 2 + 1e-4
        fill, need = np.zeros_like(p), np.ones(p.shape[:2] + (1,), 'float32')
        for sg in (.8, 1.8, 4.5, 11):
            w = gaussian_filter(open_, sg)[..., None]
            v = np.stack([gaussian_filter(clear[..., k] * open_, sg) for k in range(3)], -1) / w
            take = np.clip((w - .08) / .22, 0, 1) * need
            fill += v * take
            need -= take
        under = np.array([.250, .255, .155], 'float32')
        fill += need * under
        fill = fill * (1 - .5 * self.canopy[..., None]) + under * .5 * self.canopy[..., None]
        g10 = clear * (1 - hidden[..., None]) + fill * hidden[..., None]
        ash = np.array([.150, .140, .132], 'float32') * (.75 + .9 * l)[..., None]
        self.ground = (g10 * (1 - .86 * self.burnt[..., None]) + ash * .86 * self.burnt[..., None]).astype('float32')
        self.path, self.tone = self.trace(l)
        self.crowns = np.stack([gaussian_filter(p[..., k] * (self.canopy + self.speck + .02), 1.0) / gaussian_filter(self.canopy + self.speck + .02, 1.0) for k in range(3)], -1)
        self.trees = self.plant()
        self.roofs = self.build()

    def trace(self, l):
        """Paths and roads, long thin lines brighter than both their sides: how far away the nearest one is, and its strength (3.33 m)."""
        v = gaussian_filter(zoom(gaussian_filter(l, .5), 3, order=3), 1.5)
        gy, gx = np.gradient(v)
        yy, _ = np.gradient(gy)
        xy, xx = np.gradient(gx)
        root = np.sqrt(((xx - yy) / 2) ** 2 + xy ** 2)
        ridge = np.clip(-((xx + yy) / 2 - root) - 1.15 * np.abs((xx + yy) / 2 + root), 0, None)  # curved across the line, straight along it
        ridge /= np.percentile(ridge, 99)
        ang = .5 * np.arctan2(2 * xy, xx - yy) + np.pi / 2
        dx, dy = np.cos(ang), np.sin(ang)
        rr, cc = np.mgrid[0:v.shape[0], 0:v.shape[1]]
        a, b = (map_coordinates(v, [rr + q * dy, cc + q * dx], order=1, mode='nearest') for q in (-1.2, 1.2))
        top = (v >= a) & (v >= b) & (ridge > .30) & (zoom(self.town, 3, order=1) < .75)
        parts, _ = label(maximum_filter(top, 3))
        top &= np.bincount(parts.ravel())[parts] > 110
        far = distance_transform_edt(~top) * (10 / 3)
        return np.minimum(gaussian_filter(far, .7), 30).astype('float32'), maximum_filter(np.where(top, smooth(.25, .60, ridge), 0), 5).astype('float32')

    def soil(self, box):
        """The ground of one piece on a 2 m grid, with crisp edges between fields, soil and grass, and the paths laid on it."""
        m = 24
        x, y = np.arange(box[0] - m, box[2] + m, 2.) + 1, np.arange(box[3] + m, box[1] - m, -2.) - 1
        X, Y = np.meshgrid(x, y)
        wx, wy = (fbm(X / 17, Y / 17, 41, 2) - .5) * 7, (fbm(X / 17, Y / 17, 43, 2) - .5) * 7
        G = np.clip(self.at(self.ground, X + wx, Y + wy, 3), 0, 1).astype('float32')
        soft = G
        for _ in range(5):  # shock filter: every pixel moves toward the side of the edge it is on
            v = gaussian_filter(lum(G), 1.5)
            t = np.clip((gaussian_filter(v, 1.3) - v) / .0035, -1, 1)[..., None]
            lo, hi = minimum_filter(G, (3, 3, 1)), maximum_filter(G, (3, 3, 1))
            G = G + np.where(t > 0, (lo - G) * t, (G - hi) * t) * .6
        return G * .66 + soft * .34, box[0] - m, box[3] + m

    def at(self, a, e, n, order=1):
        q = [(N1 - n) / 10 - .5, (e - E0) / 10 - .5]
        if a.ndim == 2:
            return map_coordinates(a, q, order=order, mode='nearest')
        return np.stack([map_coordinates(a[..., k], q, order=order, mode='nearest') for k in range(a.shape[-1])], -1)

    def plant(self):
        """Every tree: east, north, radius, height, a number of its own, colour."""
        out = []
        step = 6.4
        i, j = np.meshgrid(np.arange(int(E0 / step), int((E0 + SIDE * 10) / step)), np.arange(int((N1 - SIDE * 10) / step), int(N1 / step)))
        i, j = i.ravel(), j.ravel()
        e, n = (i + rand(i, j, 1)) * step, (j + rand(i, j, 2)) * step
        thick = self.at(self.canopy, e, n) * (.55 + .75 * fbm(e / 46, n / 46, 5, 2))
        keep = rand(i, j, 3) < np.clip(thick * 1.25, 0, .93)
        e, n, i, j = e[keep], n[keep], i[keep], j[keep]
        size = rand(i, j, 4)
        out.append((e, n, 2.5 + 3.9 * size ** 1.7, rand(i, j, 6)))
        # single trees and bushes: one for every dark speck, and some small ones where the grass is rough
        r, c = np.nonzero((self.speck > .22) & (self.speck == maximum_filter(self.speck, 2)))
        a, b = c.astype('int64'), r.astype('int64')
        out.append((E0 + (c + .2 + .6 * rand(a, b, 7)) * 10, N1 - (r + .2 + .6 * rand(a, b, 8)) * 10, 2.4 + 2.6 * self.speck[r, c] * (.6 + .4 * rand(a, b, 9)), rand(a, b, 10)))
        step = 9.
        i, j = np.meshgrid(np.arange(int(E0 / step), int((E0 + SIDE * 10) / step)), np.arange(int((N1 - SIDE * 10) / step), int(N1 / step)))
        i, j = i.ravel(), j.ravel()
        e, n = (i + rand(i, j, 11)) * step, (j + rand(i, j, 12)) * step
        g = self.at(self.photo, e, n)
        rough = smooth(-.02, .05, g[:, 1] - g[:, 0]) * smooth(.60, .42, lum(g)) * (1 - self.at(self.canopy, e, n)) * smooth(.42, .72, fbm(e / 70, n / 70, 15, 2))
        keep = rand(i, j, 13) < rough * .8
        out.append((e[keep], n[keep], .9 + 1.3 * rand(i, j, 14)[keep] ** 2, rand(i, j, 16)[keep]))
        e, n, r, s = (np.concatenate(q) for q in zip(*out))
        col = self.at(self.crowns, e, n)
        dry = s ** 3
        col = col * (1.16 + .42 * ((s * 37) % 1))[:, None] * (np.array([1., 1., 1.]) + dry[:, None] * np.array([.30, .06, -.05])) + np.array([.018, .030, .008])
        return dict(e=e, n=n, r=r, h=r * (1.35 + .7 * ((s * 91) % 1)), s=s, c=np.clip(col, 0, .85).astype('float32'))

    def build(self):
        """Every roof: east, north, length, width, direction, colour."""
        step = 11.
        i, j = np.meshgrid(np.arange(int(E0 / step), int((E0 + SIDE * 10) / step)), np.arange(int((N1 - SIDE * 10) / step), int(N1 / step)))
        i, j = i.ravel(), j.ravel()
        k = [rand(i, j, q) for q in range(31, 40)]
        e, n = (i + .5 + (k[0] - .5) * .5) * step, (j + .5 + (k[1] - .5) * .5) * step
        c = self.at(self.photo, e, n)
        l = lum(c)
        q = [(N1 - n) / (10 / 3) - .5, (e - E0) / (10 / 3) - .5]
        road = map_coordinates(self.path, q, order=1, mode='nearest') < 6.5
        on = (k[2] < self.at(self.roof, e, n) * (.55 + .42 * self.at(self.town, e, n))) & ~(road & (map_coordinates(self.tone, q, order=1, mode='nearest') > .2))
        # concrete, clay tile, rust, tin, weathered: as bright as the photo is there
        kinds = np.array([[.80, .78, .74], [.92, .91, .88], [.72, .44, .33], [.60, .40, .33], [.58, .66, .74], [.62, .60, .56]], 'float32')
        q = kinds[np.minimum((k[3] ** 1.25 * 6).astype(int), 5)]
        q = q * np.clip(.40 + .85 * l, .62, 1.08)[:, None] * .74 + c * .26
        street = fbm(e / 160, n / 160, 45, 2) * np.pi * 2  # neighbours stand in the same direction
        return dict(e=e[on], n=n[on], l=(7.0 + 6.0 * k[4] ** 1.5)[on], w=(5.0 + 3.0 * k[5])[on], a=(street + np.round(k[6]) * np.pi / 2 + (k[7] - .5) * .3)[on], c=np.clip(q, .2, .96)[on].astype('float32'))


def tile(land, box, w, h):
    """Paint one piece. Returns surface colour (linear light), its shade, and the ground's own layers, w x h pixels."""
    mpp = (box[2] - box[0]) / w
    x = box[0] + (np.arange(w) + .5) * mpp
    y = box[3] - (np.arange(h) + .5) * mpp
    X, Y = np.meshgrid(x, y)
    G, gx0, gy1 = land.soil(box)
    q = [(gy1 - Y) / 2 - .5, (X - gx0) / 2 - .5]
    G = np.stack([map_coordinates(G[..., k], q, order=1, mode='nearest') for k in range(3)], -1).astype('float32')
    q = [(N1 - Y) / (10 / 3) - .5, (X - E0) / (10 / 3) - .5]
    way = (1 - smooth(1.4, 2.7, map_coordinates(land.path, q, order=1, mode='nearest') + (vnoise(X / 6, Y / 6, 47) - .5) * .9)) * map_coordinates(land.tone, q, order=1, mode='nearest')
    G = G + (np.array([.74, .65, .51], 'float32') * (.80 + .35 * lum(G))[..., None] - G) * (.86 * way)[..., None]
    # the grain of grass and soil
    green = smooth(-.01, .05, G[..., 1] - G[..., 0])
    tuft, fine = fbm(X / 2.3, Y / 2.3, 51, 2, .55) - .5, rand(np.floor(X / .8), np.floor(Y / .8), 57) - .5
    clump = smooth(.60, .80, vnoise(X / 4.6, Y / 4.6, 59)) * smooth(.42, .62, fbm(X / 38, Y / 38, 63, 2))  # darker tussocks
    plain = smooth(.60, .78, lum(G))  # roads, yards and bare fields are plainer
    G = G * (1 + (tuft * (.30 + .16 * green) + fine * .10) * (1 - .6 * plain) - clump * (.20 + .10 * green) * (1 - plain))[..., None]
    A = to_linear(np.clip(G, .02, 1))
    Z = np.zeros((h, w), 'float32')
    kind = np.zeros((h, w), 'uint8')
    own = np.zeros((h, w), 'float32')

    # trees: domes with lumps, the highest one wins
    t = land.trees
    m = 9
    near = np.nonzero((t['e'] > box[0] - m) & (t['e'] < box[2] + m) & (t['n'] > box[1] - m) & (t['n'] < box[3] + m))[0]
    for lo_, hi_ in ((0, 1.6), (1.6, 3.2), (3.2, 4.8), (4.8, 9)):
        sel = near[(t['r'][near] >= lo_) & (t['r'][near] < hi_)]
        if not len(sel):
            continue
        R = int(np.ceil(hi_ * 1.18 / mpp)) + 1
        oy, ox = np.mgrid[-R:R + 1, -R:R + 1]
        ox, oy = ox.ravel(), oy.ravel()
        for q in range(0, len(sel), 60000):
            u = sel[q:q + 60000]
            px, py = (t['e'][u] - box[0]) / mpp, (box[3] - t['n'][u]) / mpp
            cx, cy = np.floor(px).astype('int32'), np.floor(py).astype('int32')
            ix, iy = cx[:, None] + ox, cy[:, None] + oy
            dx, dy = (ix + .5 - px[:, None]) * mpp, (iy + .5 - py[:, None]) * mpp
            ang, s = np.arctan2(dy, dx), t['s'][u][:, None]
            rim = t['r'][u][:, None] * (1 + .15 * np.sin(3 * ang + s * 40) + .10 * np.sin(5 * ang + s * 90) + .06 * np.sin(9 * ang + s * 170))
            d2 = (dx * dx + dy * dy) / (rim * rim)
            ok = (d2 < 1) & (ix >= 0) & (iy >= 0) & (ix < w) & (iy < h)
            z = t['h'][u][:, None] * (.42 + .58 * np.sqrt(np.clip(1 - d2, 0, 1)))
            z = z * (1 + .20 * (rand(np.floor(dx / 1.25 + s * 900), np.floor(dy / 1.25 + s * 700), 71) - .5))
            who = np.broadcast_to(u[:, None], ix.shape)[ok]
            at, z = (iy[ok].astype('int64') * w + ix[ok]), z[ok].astype('float32')
            np.maximum.at(Z.ravel(), at, z)
            win = z >= Z.ravel()[at] - 1e-6
            A.reshape(-1, 3)[at[win]] = to_linear(t['c'][who[win]])
            kind.ravel()[at[win]] = 1
            own.ravel()[at[win]] = t['s'][who[win]]
    # roofs
    b = land.roofs
    for i in np.nonzero((b['e'] > box[0] - m) & (b['e'] < box[2] + m) & (b['n'] > box[1] - m) & (b['n'] < box[3] + m))[0]:
        R = int(np.ceil(np.hypot(b['l'][i], b['w'][i]) / 2 / mpp)) + 1
        px, py = (b['e'][i] - box[0]) / mpp, (box[3] - b['n'][i]) / mpp
        x0, x1, y0, y1 = max(0, int(px) - R), min(w, int(px) + R + 1), max(0, int(py) - R), min(h, int(py) + R + 1)
        if x0 >= x1 or y0 >= y1:
            continue
        yy, xx = np.mgrid[y0:y1, x0:x1]
        dx, dy = (xx + .5 - px) * mpp, (yy + .5 - py) * mpp
        c, s = np.cos(b['a'][i]), np.sin(b['a'][i])
        p, q = dx * c + dy * s, -dx * s + dy * c
        on = (np.abs(p) < b['l'][i] / 2) & (np.abs(q) < b['w'][i] / 2)
        Z[y0:y1, x0:x1][on] = 3.2 + (1 - np.abs(q[on]) / (b['w'][i] / 2)) * b['w'][i] * .24
        A[y0:y1, x0:x1][on] = to_linear(b['c'][i]) * (.94 + .12 * rand(np.floor(p[on] / 1.1), np.floor(q[on] * 0), 77))[:, None]
        kind[y0:y1, x0:x1][on] = 2

    # sun, shade and shadow from the heights
    gy, gx = np.gradient(gaussian_filter(Z, .55), mpp)
    nz = 1 / np.sqrt(1 + gx ** 2 + gy ** 2)
    up = np.sin(np.arctan(SUN_UP))
    sun = np.clip((-gx * SUN[0] + gy * SUN[1]) * nz * np.cos(np.arctan(SUN_UP)) + nz * up, 0, None) / up
    dark = np.zeros_like(Z)
    for k in np.arange(1, 13.5 / SUN_UP / mpp * 1.05 + 1):
        dx, dy = int(round(SUN[0] * k)), int(round(-SUN[1] * k))
        far = np.zeros_like(Z)
        far[max(0, -dy):h - max(0, dy), max(0, -dx):w - max(0, dx)] = Z[max(0, dy):h - max(0, -dy), max(0, dx):w - max(0, -dx)]
        dark = np.maximum(dark, np.clip((far - Z - k * mpp * SUN_UP) / .9, 0, 1))
    dark = gaussian_filter(dark, .5)
    hollow = np.clip((gaussian_filter(Z, 3.4 / mpp) - Z) / 5.5, 0, 1)
    shade = (.40 * (.62 + .38 * nz) * (1 - .62 * hollow) + .72 * np.clip(sun, 0, 1.55) * (1 - .92 * dark)).astype('float32')
    return A, shade, kind, own, land.at(land.light, X, Y).astype('float32'), lum(G), X, Y


def noise3(x, y, z, s):
    """Noise in three dimensions: two sheets of it, one melting into the other with height."""
    k = np.floor(z)
    f = z - k
    f = f * f * (3 - 2 * f)
    return vnoise(x, y, s + int(k) * 7) * (1 - f) + vnoise(x, y, s + (int(k) + 1) * 7) * f


def _sheet(job):
    """One level of the smoke, seen from above: how thick it is there."""
    box, w, h, v, k = job
    mpp = (box[2] - box[0]) / w
    X, Y = np.meshgrid(box[0] + (np.arange(w) + .5) * mpp, box[3] - (np.arange(h) + .5) * mpp)
    s = np.clip(LAND.at(LAND.along, X, Y), 0, 2.4)
    wide = smooth(.02, .9, s)
    # large billows push the edge about, more so further on
    ax = X + (noise3(X / 190, Y / 190, k * .22, 101) - .5) * 150 * wide
    ay = Y + (noise3(X / 190, Y / 190, k * .22, 131) - .5) * 150 * wide
    t = LAND.at(LAND.smoke, ax, ay)
    if t.max() < .02:
        return np.zeros((h, w), 'float32')
    n = noise3(X / 118, Y / 118, k * .36, 151) * .40 + noise3(X / 47, Y / 47, k * .75, 181) * .34 + noise3(X / 19, Y / 19, k * 1.5, 211) * .17 + noise3(X / 8.5, Y / 8.5, k * 2.6, 241) * .09
    d = np.sqrt(np.clip(t, 0, 1)) * np.exp(-v * v * 1.1) * 1.62 - (1 - n) * (1.12 + .50 * wide)
    return (np.clip(d, 0, None) * (1.7 - .95 * smooth(0, 1.5, s))).astype('float32')


def with_smoke(ex, box, im, levels=14):
    """The measured trail as a soft cloud over the picture: levels that shade one another, and their shadow on the ground."""
    h, w = im.shape[:2]
    cw, ch = w // 3, h // 3
    vs = np.linspace(-1.55, 1.55, levels)
    D = list(ex.map(_sheet, [(box, cw, ch, v, k) for k, v in enumerate(vs)]))
    mpp = (box[2] - box[0]) / cw
    step = 26 / SUN_UP / mpp  # how far the shade of one level falls on the next, pixels
    move = lambda a, q: map_coordinates(a, np.meshgrid(np.arange(ch) - SUN[1] * q, np.arange(cw) + SUN[0] * q, indexing='ij'), order=1, cval=0)
    above, total, left, col = np.zeros((ch, cw), 'float32'), np.zeros((ch, cw), 'float32'), np.ones((ch, cw), 'float32'), np.zeros((ch, cw, 3), 'float32')
    for d in D[::-1]:  # from the top down, as the eye meets them
        above = move(above, step)
        light = np.exp(-above * .95)[..., None] * np.array([.90, .865, .80], 'float32') + np.array([.165, .195, .235], 'float32')
        k = 1 - np.exp(-d * .56)
        col += (left * k)[..., None] * light
        left *= 1 - k
        above = above + d
        total += d
    up = lambda a: np.clip(zoom(a, (h / ch, w / cw), order=2), 0, None)
    shadow = 1 - .40 * (1 - np.exp(-.8 * gaussian_filter(move(total, 95 / mpp), 3)))
    c = to_linear(im) * up(shadow)[..., None]
    c = c * up(left)[..., None] + np.stack([up(col[..., k]) for k in range(3)], -1)
    return np.clip(to_srgb(np.clip(c, 0, 1)), 0, 1)


def burning(land, X, Y):
    """How hot every place is, 0 to 1: the readings of the 29 flame pixels, broken into tongues and embers."""
    f = land.fire
    q = [(f['top'] - Y) / 20 - .5, (X - f['left']) / 20 - .5]
    h = np.clip(map_coordinates(f['heat'], q, order=1, cval=0), 0, 1)
    if h.max() < .02:
        return h * 0
    u, v = (X - Y) * .7071, (X + Y) * .7071
    n = fbm(u / 5.2, v / 11.0, 91, 4, .6)
    r = (1 - np.abs(2 * fbm(u / 4.0, v / 7.5, 93, 3, .55) - 1)) ** 1.6
    return np.clip((h * 1.9 - .30) * (.18 + 1.35 * r * n * 1.7) - (1 - n) * .30, 0, 1)


HEAT = np.array([[0, 0, 0], [.42, .03, .005], [.92, .19, .02], [1, .46, .07], [1, .78, .30], [1, .97, .84]], 'float32')


def finish(rgb):
    """From linear light to a picture, with soft highlights."""
    c = rgb * 1.06
    c = np.where(c > .62, .62 + .38 * (1 - np.exp(-(c - .62) / .38)), c)
    return np.clip(to_srgb(np.clip(c, 0, 1)), 0, 1)


LAND = None
LAYERS = ('light', 'photo', 'canopy', 'speck', 'burnt', 'smoke', 'along', 'crowns', 'ground', 'path', 'tone')


def keep(land, folder):
    """Write the land to a folder, so that other processes read it instead of working it out again."""
    for k in LAYERS:
        np.save(f'{folder}/{k}.npy', getattr(land, k).astype('float32'))
    np.savez(f'{folder}/things.npz', **{f't_{k}': v for k, v in land.trees.items()}, **{f'r_{k}': v for k, v in land.roofs.items()}, **{f'f_{k}': v for k, v in land.fire.items()})


def _open(folder):
    global LAND
    LAND = Land.__new__(Land)
    for k in LAYERS:
        setattr(LAND, k, np.load(f'{folder}/{k}.npy', mmap_mode='r'))
    z = np.load(f'{folder}/things.npz')
    LAND.trees = {k[2:]: z[k] for k in z.files if k[0] == 't'}
    LAND.roofs = {k[2:]: z[k] for k in z.files if k[0] == 'r'}
    LAND.fire = {k[2:]: z[k] for k in z.files if k[0] == 'f'}


def _piece(job):
    box, w, h, over, infrared = job
    A, shade, kind, own, light, l, X, Y = tile(LAND, box, w * over, h * over)
    down = lambda q: q.reshape(h, over, w, over, -1).mean((1, 3))
    c = A * (shade * light)[..., None] * np.array([1.02, 1.0, .97], 'float32')
    out = [finish(down(c))]
    if infrared:
        f = LAND.fire
        near = np.clip(map_coordinates(f['near'], [(f['top'] - Y) / 20 - .5, (X - f['left']) / 20 - .5], order=3, mode='nearest'), .02, .6)
        grain = np.clip(l / np.maximum(gaussian_filter(l, 9), .05), .6, 1.5)
        v = near * np.where(kind == 1, .92 + .34 * (own * 23 % 1), np.where(kind == 2, .62, .80 * grain ** .8))
        burnt = LAND.at(LAND.burnt, X, Y)
        v = v * (1 - burnt) + (.035 + .02 * grain) * burnt
        v = v * (shade * .80 + .20) * (light * .7 + .3)
        v = 1.22 * (1 - np.exp(-2.9 * np.clip(v - .02, 0, None) ** 1.14))
        im = to_linear(np.clip(np.stack([v * .50 + .018, v * .585 + .028, v * .69 + .046], -1), 0, 1))
        hot = burning(LAND, X, Y)
        out += [down(im), down(hot)[..., 0], down(v)[..., 0]]
    return out


def picture(ex, box, w, h, over=2, infrared=False, size=400):
    """A whole picture, painted in pieces by several processes."""
    nx, ny = max(1, round(w / size)), max(1, round(h / size))
    xs, ys = np.linspace(0, w, nx + 1).astype(int), np.linspace(0, h, ny + 1).astype(int)
    mx, my = (box[2] - box[0]) / w, (box[3] - box[1]) / h
    jobs = [((box[0] + xs[i] * mx, box[3] - ys[j + 1] * my, box[0] + xs[i + 1] * mx, box[3] - ys[j] * my), int(xs[i + 1] - xs[i]), int(ys[j + 1] - ys[j]), over, infrared) for j in range(ny) for i in range(nx)]
    got = list(ex.map(_piece, jobs))
    join = lambda k: np.concatenate([np.concatenate([got[j * nx + i][k] for i in range(nx)], 1) for j in range(ny)], 0)
    return [join(k) for k in range(len(got[0]))]


def with_flames(land, box, im, hot, v):
    """The infrared ground (linear light) with the flames on it, the light they throw, and the satellite's own squares."""
    h, w = hot.shape
    q = w / (box[2] - box[0])
    ramp = np.stack([np.interp(hot, [0, .10, .30, .52, .76, 1], HEAT[:, k]) for k in range(3)], -1)
    glow = sum(gaussian_filter(hot, r * q)[..., None] * np.array(c, 'float32') for r, c in ((3, (.85, .24, .03)), (11, (.95, .22, .02)), (34, (.95, .17, .015))))
    lit = gaussian_filter(hot, 30 * q)[..., None] * v[..., None] * np.array([5.5, 1.5, .2], 'float32')
    k = np.clip(hot / .16, 0, 1)[..., None]
    out = to_srgb(np.clip(im * (1 - k) + to_linear(ramp) * 1.05 * k + glow * .55 + lit, 0, 1))
    f = land.fire
    line = np.zeros((h, w), 'float32')
    t = max(1, int(round(.45 * q)))
    for r, c in np.argwhere(f['heat'] > 0):
        x0, y0, s = int(round((f['left'] + c * 20 - box[0]) * q)), int(round((box[3] - f['top'] + r * 20) * q)), int(round(20 * q))
        for a in (np.s_[y0:y0 + t, x0:x0 + s], np.s_[y0 + s - t:y0 + s, x0:x0 + s], np.s_[y0:y0 + s, x0:x0 + t], np.s_[y0:y0 + s, x0 + s - t:x0 + s]):
            line[a] = 1
    return np.clip(out * (1 - .30 * line[..., None]) + .30 * line[..., None], 0, 1)


def lively(land, im, box, amount=.85):
    """The broad colours and contrast of the relit photo on the sharp picture: the maps are looked at from far away."""
    h, w = im.shape[:2]
    n = int(round((box[2] - box[0]) / 10))
    small = np.asarray(pil(im).resize((n, n), Image.BOX)).astype('float32') / 255
    r, c = int((N1 - box[3]) / 10), int((box[0] - E0) / 10)
    want = land.vivid[r:r + n, c:c + n]
    soft = lambda q: np.stack([gaussian_filter(q[..., k], 1.7) for k in range(3)], -1)
    k = np.clip((soft(want) + .025) / (soft(small) + .025), .35, 2.1)
    k = np.stack([zoom(k[..., q], (h / n, w / n), order=1) for q in range(3)], -1)
    y = im * (1 + amount * (k - 1))
    y = np.where(y > .80, .80 + .20 * (1 - np.exp(-(y - .80) / .20)), y)
    return np.clip(y, 0, 1)


crisp = lambda im, r=1.1, k=45: im.filter(ImageFilter.UnsharpMask(radius=r, percent=k, threshold=0))


def main(raw, out, only=None, workers=4):
    import os
    import tempfile
    import time
    t0 = time.time()
    os.makedirs(f'{out}/m', exist_ok=True)
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        land = Land(raw)
        f = land.fire
        land.fire = dict(heat=f.heat.astype('float32'), near=f.ir[2], left=f.left, top=f.top)
        f.photo = None  # not needed any more; the painters read what they need from the folder
        keep(land, folder)
        print('land %.0f s: %d trees, %d roofs' % (time.time() - t0, len(land.trees['e']), len(land.roofs['e'])), flush=True)
        with ProcessPoolExecutor(workers, initializer=_open, initargs=(folder,)) as ex:
            if only in (None, 'fire'):
                box = (656350., 1270330., 659550., 1272130.)
                eye, im, hot, v = picture(ex, box, 2400, 1350, 2, True)
                save(with_smoke(ex, box, floats(crisp(pil(eye)))), out, 'fire-photo', 74, .5)
                save(crisp(pil(with_flames(land, box, im, hot, v))), out, 'fire-ir', 76, .5)
                for name, box in (('fire-close', (657430., 1270620., 659030., 1272220.)), ('fire-grid', (656990., 1270040., 659870., 1272920.))):
                    save(with_smoke(ex, box, floats(crisp(pil(picture(ex, box, 1080, 1080)[0])))), out, name, 76, 0)
                print('fire %.0f s' % (time.time() - t0), flush=True)
            if only in (None, 'study'):
                box = (656000., 1268500., 662400., 1274900.)
                save(crisp(pil(lively(land, picture(ex, box, 2560, 2560)[0], box)), .9, 40), out, 'study', 72, 1100)
                print('study %.0f s' % (time.time() - t0), flush=True)


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'data/raw/earth', sys.argv[2] if len(sys.argv) > 2 else 'frontend/public/earth', sys.argv[3] if len(sys.argv) > 3 else None)
