"""Shared by the scripts that make frontend/public/earth."""
import os
import numpy as np
from PIL import Image

LAT, LON = 11.50027, 76.45966            # centre of the study area; every lat/lon box is centred here
FIRE_LAT, FIRE_LON = 11.4994, 76.4520    # centre of the close-up of the fire
SCENE = 'S2A_43PFN_20210307_0_L2A'       # Sentinel-2A, 7 March 2021, 05:35 UTC
S2 = '/vsicurl/https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs'
GDAL = dict(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif',
            GDAL_HTTP_MAX_RETRY='4', GDAL_HTTP_RETRY_DELAY='1', VSI_CACHE='TRUE')


def scene_url(scene, asset):
    _, tile, day, _, _ = scene.split('_')
    return f'{S2}/{tile[:2]}/{tile[2]}/{tile[3:]}/{day[:4]}/{int(day[4:6])}/{scene}/{asset}.tif'


def saturate(x, k):
    m = x.mean(-1, keepdims=True)
    return m + (x - m) * k


def grade_s2(x):
    """Sentinel-2 true colour is dark: lift it with a soft curve, a little more colour."""
    return np.clip(saturate(1 - np.exp(-2.35 * x), 1.12), 0, 1)


def grade_bm(x):
    """Blue Marble to match."""
    return np.clip(saturate(1 - np.exp(-1.75 * x), 1.05) * 1.04, 0, 1)


def pil(a):
    return a if isinstance(a, Image.Image) else Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype('uint8'))


def floats(im):
    return np.asarray(im.convert('RGB')).astype('float32') / 255


def save(im, out, name, q=80, phone=.5, method=5):
    """Desktop file in `out`, a smaller one for phones in `out`/m."""
    im = pil(im).convert('RGB')
    os.makedirs(f'{out}/m', exist_ok=True)
    im.save(f'{out}/{name}.webp', 'WEBP', quality=q, method=method)
    line = f'{name} {im.size[0]}x{im.size[1]} {os.path.getsize(f"{out}/{name}.webp") // 1024} KB'
    if phone:
        size = (phone, phone) if phone > 1 else (int(im.width * phone), int(im.height * phone))
        im.resize(size, Image.LANCZOS).save(f'{out}/m/{name}.webp', 'WEBP', quality=q, method=method)
        line += f' | phone {os.path.getsize(f"{out}/m/{name}.webp") // 1024} KB'
    print(line, flush=True)


# ---------------------------------------------------------------- light
# A satellite photo is taken near midday through haze, so the land looks flat. These functions clear the haze and add
# sun, shade and depth worked out from the real heights. The sun stands where it stood when the photo was taken
# (azimuth 125 degrees) but lower, 30 degrees up, as in the early morning. This is a drawing choice, and the page says so.
SUN_AZ, SUN_EL = 125., 30.


def _shift(a, dy, dx):
    h, w = a.shape
    return a[np.clip(np.arange(h) + dy, 0, h - 1)][:, np.clip(np.arange(w) + dx, 0, w - 1)]


def light_from(dem, px, taller=1.7):
    """Open sky, slope toward the sun, and cast shadow for a north-up height grid with `px` metre cells."""
    from scipy.ndimage import gaussian_filter
    n = max(dem.shape)
    sky = np.zeros_like(dem)
    steps = [d for d in (1, 2, 4, 7, 12, 22, 40, 75, 130) if d < n // 3]
    for t in np.linspace(0, 2 * np.pi, 12, endpoint=False):
        horizon = np.zeros_like(dem)
        for d in steps:
            horizon = np.maximum(horizon, (_shift(dem, int(round(np.sin(t) * d)), int(round(np.cos(t) * d))) - dem) * (taller * .94) / (d * px))
        sky += 1 - np.sin(np.arctan(horizon))
    sky /= 12
    az, el = np.radians(SUN_AZ), np.radians(SUN_EL)
    sx, sy = np.sin(az), -np.cos(az)  # x east, y south
    gy, gx = np.gradient(dem * taller, px)
    nz = 1 / np.sqrt(1 + gx ** 2 + gy ** 2)
    slope = np.clip((-gx * sx - gy * sy) * nz * np.cos(el) + nz * np.sin(el), 0, None) / np.sin(el)
    over = np.full_like(dem, -1e3)
    for d in np.unique(np.round(np.geomspace(1, min(260, n // 4), 46)).astype(int)):
        over = np.maximum(over, (_shift(dem, int(round(sy * d)), int(round(sx * d))) - dem) * (taller * .88) / (d * px))
    shadow = np.clip((over - np.tan(el) * .86) / (np.tan(el) * .28), 0, 1)
    return sky, slope, gaussian_filter(shadow, 1.0)


def haze_of(a, step):
    """The darkest value around each place, very smooth: what the air adds. `a` is bands first."""
    from scipy.ndimage import gaussian_filter, minimum_filter, uniform_filter
    return np.stack([gaussian_filter(minimum_filter(uniform_filter(a[k][::step, ::step], 2), 28), 16) for k in range(3)])


def relight(x, haze, light, clear=.62, lift=3.3, crisp=.5, colour=1.24, sun=.5, shade=.32, depth=.6, gamma=.76):
    """x: picture 0..1, last axis colour. haze: same shape. light: (sky, slope, shadow) at the picture's size."""
    from scipy.ndimage import gaussian_filter
    sky, slope, shadow = light
    x = np.clip(x - clear * haze * np.array([1.0, .80, 1.22], 'float32'), 0, 1)
    l = x @ np.array([.3, .59, .11], 'float32')
    d = l + crisp * (.8 * (l - gaussian_filter(l, 1.6)) + .5 * (l - gaussian_filter(l, 9)) + .25 * (l - gaussian_filter(l, 45)))
    x = x * (np.clip(d, .25 * l, None) / np.maximum(l, .004))[..., None]
    y = (1 - np.exp(-lift * x)) ** gamma * np.array([1.0, 1.03, .90], 'float32')
    y = np.clip(saturate(y, colour), 0, 1)
    f = np.clip((1 + (np.clip(slope, .25, 1.5) - 1) * sun) * (1 - shade * shadow) * (sky / .80) ** depth, .32, 1.5)
    warm = np.clip(slope - .9, 0, .6)[..., None] * sun
    cool = np.clip(shadow * .7 + (.75 - slope) * .6, 0, 1)[..., None] * max(sun, shade)
    y = y * f[..., None] * (1 + warm * np.array([.16, .06, -.12], 'float32')) * (1 + cool * np.array([-.12, 0, .16], 'float32'))
    y = np.where(y > .8, .8 + .2 * (1 - np.exp(-(y - .8) / .2)), y)
    return np.clip(y * .985 + .012, 0, 1).astype('float32')


def richer(y):
    """The same mood for the Blue Marble: a little more contrast and colour."""
    y = saturate(y, 1.16)
    return np.clip(y + .16 * (y - .32) * (1 - np.abs(2 * y - 1)), 0, 1)
