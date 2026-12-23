"""Download the public pictures and heights behind the first page (about 110 MB). Needs numpy, Pillow, scipy, rasterio.

    python scripts/earth/fetch.py [raw folder, default data/raw/earth]

NASA GIBS (no key): Blue Marble, the clouds of 7 March 2021 (Suomi NPP VIIRS), Black Marble city lights.
AWS open data (no key): Copernicus Sentinel-2 L2A and Copernicus DEM. Only the windows that are needed are read.
"""
import concurrent.futures as cf
import os
import sys
import urllib.request

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.warp import transform
from rasterio.windows import from_bounds

from common import FIRE_LAT, FIRE_LON, GDAL, LAT, LON, SCENE, scene_url

RAW = sys.argv[1] if len(sys.argv) > 1 else 'data/raw/earth'
os.environ.update(GDAL)
for d in ('gibs', 's2', 'dem'):
    os.makedirs(f'{RAW}/{d}', exist_ok=True)
GIBS = ('https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0'
        '&CRS=EPSG:4326&FORMAT=image/jpeg')
BM = 'BlueMarble_ShadedRelief_Bathymetry'


def gibs(name, layer, box, size, time=''):
    path = f'{RAW}/gibs/{name}.jpg'
    if not os.path.exists(path):
        s, w, n, e = box
        url = f"{GIBS}&LAYERS={layer}{'&TIME=' + time if time else ''}&BBOX={s},{w},{n},{e}&WIDTH={size}&HEIGHT={size}"
        req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (map asset fetch)'})
        for attempt in range(4):
            data = urllib.request.urlopen(req, timeout=120).read()
            if data[:2] == b'\xff\xd8':
                break
        else:
            raise RuntimeError(f'{name}: not a picture: {data[:120]!r}')
        open(path, 'wb').write(data)
    return f'{name} {os.path.getsize(path) // 1024} KB'


def wide(scene):
    path = f'{RAW}/s2/wide_{scene}.npz'
    if not os.path.exists(path):
        with rasterio.open(scene_url(scene, 'TCI')) as d:
            a = d.read(out_shape=(3, d.height // 8, d.width // 8), resampling=Resampling.average)
            np.savez_compressed(path, a=a, b=np.array(d.bounds), crs=str(d.crs))
    return f'{scene} at 80 m'


def near():
    path = f'{RAW}/s2/near_{SCENE}.npz'
    if not os.path.exists(path):
        e, n = 659200., 1271700.
        b = (e - 20000, n - 20000, e + 20000, n + 20000)
        with rasterio.open(scene_url(SCENE, 'TCI')) as d:
            np.savez_compressed(path, a=d.read(window=from_bounds(*b, transform=d.transform)), b=np.array(b), crs=str(d.crs))
    return '40 km around the study area at 10 m'


def heat():
    path = f'{RAW}/ir7.npz'
    if not os.path.exists(path):
        (x,), (y,) = transform('EPSG:4326', 'EPSG:32643', [FIRE_LON], [FIRE_LAT])
        x, y = round(x / 20) * 20, round(y / 20) * 20
        b = (x - 3800, y - 3800, x + 3800, y + 3800)
        out = []
        for band in ('B12', 'B11', 'B8A'):
            with rasterio.open(scene_url(SCENE, band)) as d:
                out.append(d.read(1, window=from_bounds(*b, transform=d.transform)).astype('float32'))
        np.savez_compressed(path, a=np.stack(out))
    return 'infrared bands around the fire'


def dem_url(res, lat, lon):
    s = f'Copernicus_DSM_COG_{ {30: 10, 90: 30}[res] }_N{lat:02d}_00_E{lon:03d}_00_DEM'
    return f'/vsicurl/https://copernicus-dem-{res}m.s3.amazonaws.com/{s}/{s}.tif'


def g90(lat, lon):
    path = f'{RAW}/dem/g90_N{lat}E{lon}.npz'
    if not os.path.exists(path):
        with rasterio.open(dem_url(90, lat, lon)) as d:
            np.savez_compressed(path, a=d.read(1, out_shape=(600, 600), resampling=Resampling.average).astype('float32'), b=np.array(d.bounds))
    return f'heights N{lat} E{lon}'


def g30():
    path, b = f'{RAW}/dem/g30_near.npz', (76.25, 11.30, 76.67, 11.70)
    if not os.path.exists(path):
        with rasterio.open(dem_url(30, 11, 76)) as d:
            np.savez_compressed(path, a=d.read(1, window=from_bounds(*b, transform=d.transform)).astype('float32'), b=np.array(b))
    return 'heights at 30 m around the study area'


WIDE = [f'S2A_43P{t}_{d}_L2A' for t, d in [
    ('EM', '20210307_0'), ('EN', '20210307_0'), ('EP', '20210307_0'), ('FN', '20210307_0'), ('FP', '20210307_0'), ('FM', '20210307_0'),
    ('GN', '20210314_0'), ('GP', '20210314_0'), ('GM', '20210314_0'), ('FN', '20210314_0'), ('FP', '20210314_0'), ('FM', '20210314_0'),
    ('FN', '20210304_1'), ('FN', '20210304_0')]]

if __name__ == '__main__':
    jobs = [(near, ()), (heat, ()), (g30, ())]
    for r, (s, n) in enumerate([(0, 90), (-90, 0)]):
        for c in range(4):
            w = -180 + 90 * c
            jobs.append((gibs, (f'bm_{r}{c}', BM, (s, w, n, w + 90), 2048)))
            jobs.append((gibs, (f'v07_{r}{c}', 'VIIRS_SNPP_CorrectedReflectance_TrueColor', (s, w, n, w + 90), 2048, '2021-03-07')))
    for tag, h in (('r15', 15.0), ('r4', 4.5)):
        jobs.append((gibs, (f'bm_{tag}', BM, (LAT - h, LON - h, LAT + h, LON + h), 2048)))
    jobs.append((gibs, ('lights_r40', 'VIIRS_Black_Marble', (LAT - 40, LON - 40, LAT + 40, LON + 40), 3072, '2016-01-01')))
    jobs += [(wide, (s,)) for s in WIDE] + [(g90, (la, lo)) for la in (10, 11, 12) for lo in (75, 76, 77)]
    failed = 0
    with cf.ThreadPoolExecutor(6) as ex:
        for f in cf.as_completed([ex.submit(fn, *args) for fn, args in jobs]):
            try:
                print('ok  ', f.result(), flush=True)
            except Exception as e:
                failed += 1
                print('FAIL', str(e)[:200], flush=True)
    sys.exit(1 if failed else 0)
