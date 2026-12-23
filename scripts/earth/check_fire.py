"""Was the hillside really on fire on 7 March 2021? Repeats every number the first page gives about it.

    python scripts/earth/check_fire.py [raw folder]
"""
import csv
import json
import math
import sys

import numpy as np
from rasterio.warp import transform
from scipy.ndimage import label

from common import FIRE_LAT, FIRE_LON

RAW = sys.argv[1] if len(sys.argv) > 1 else 'data/raw/earth'
b12, b11, b8a = np.load(f'{RAW}/ir7.npz')['a'] / 10000  # reflectance, 20 m pixels, 7.6 km square
(x,), (y,) = transform('EPSG:4326', 'EPSG:32643', [FIRE_LON], [FIRE_LAT])
left, top = round(x / 20) * 20 - 3800, round(y / 20) * 20 + 3800
flame = (b12 > .45) & (b12 > 1.4 * b11)
groups, n = label(flame, np.ones((3, 3)))
main = groups == 1 + np.argmax([(groups == k).sum() for k in range(1, n + 1)])
r, c = np.argwhere(main).mean(0)
(lon,), (lat,) = transform('EPSG:32643', 'EPSG:4326', [left + (c + .5) * 20], [top - (r + .5) * 20])
print(f'flames: {main.sum()} pixels of 20 m at {lat:.5f} N, {lon:.5f} E; brightest {b12[main].max():.2f}, ground around (median) {np.median(b12[~flame]):.2f}')
nbr = (b8a - b12) / (b8a + b12 + 1e-6)
burnt, _ = label(((nbr < .02) & (b8a < .2)) | main, np.ones((3, 3)))
patch = burnt == burnt[main][0]
print(f'burnt patch touching them: {patch.sum() * .04:.1f} ha, mean burn ratio {nbr[patch].mean():.2f}')

rows = [r for r in csv.DictReader(open('data/raw/public/modis_2021_India.csv', encoding='utf-8')) if r['acq_date'] == '2021-03-07']
near = min((math.hypot((float(r['latitude']) - lat) * 110.57, (float(r['longitude']) - lon) * 109.1), r['acq_time'], r['satellite']) for r in rows)
print(f'MODIS on 7 March 2021: {len(rows)} detections across India; the nearest is {near[0]:.1f} km away ({near[2]}, {near[1]} UTC)')

h = json.load(open('data/raw/public/weather_5cbeb231ee77.json', encoding='utf-8'))['hourly']
i = h['time'].index('2021-03-06T19:00')  # 00:30 India time on 7 March
print('humidity 00:30 to 23:30:', h['relative_humidity_2m'][i:i + 24])
k = h['time'].index('2021-03-07T05:00')
print(f"wind at 05:00 UTC: {h['wind_speed_10m'][k]} m/s from {h['wind_direction_10m'][k]} degrees; the photo was taken at 05:35 UTC")
