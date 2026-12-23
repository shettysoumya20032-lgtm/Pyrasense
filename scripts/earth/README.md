# Pictures for the first page

`frontend/public/earth/` holds real pictures of the Earth and the Nilgiris, already built (15.5 MB; scrolling the whole page loads 10.7 MB on a computer and 3.8 MB on a phone). You only need these
scripts to rebuild or check them.

```
python scripts/earth/fetch.py        # downloads about 110 MB into data/raw/earth (no keys needed)
python scripts/earth/build.py        # writes frontend/public/earth (about two minutes)
python scripts/earth/fire_scene.py   # only the pictures and the map of the fire (half a minute); build.py runs it too
python scripts/earth/hd.py           # only the sharp, painted pictures (two to three minutes); build.py runs it too
python scripts/earth/check_fire.py   # repeats every number the page gives about the fire of 7 March 2021
```

They need Python with numpy, Pillow, scipy and rasterio.

| Picture | Source | Credit |
|---|---|---|
| globe, hemi, r15, r4 | NASA Blue Marble Next Generation, through NASA GIBS | NASA Earth Observatory |
| clouds | Suomi NPP VIIRS, 7 March 2021, through NASA GIBS | NASA EOSDIS GIBS |
| lights | Black Marble 2016, through NASA GIBS | NASA Earth Observatory |
| wide, mid, near, spot, study, fire-* | Copernicus Sentinel-2 L2A, 7 March 2021 (14 and 4 March fill the ground east of that pass) | Contains modified Copernicus Sentinel data 2021 |
| fire-map.bin | Measured in the Sentinel-2 scene of 7 March 2021: the smoke trail, the distance along it, the 29 flame pixels and the burnt patch | as above |
| heights.bin, study-heights.bin (the study area every 25 m) | Copernicus DEM GLO-30 and GLO-90 | © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA |
| still-* | Frames of the finished flight, saved from the browser | as above |

What is not a measurement:

- **Haze and light.** `common.py` estimates the haze from the darkest values around each place and takes most of it away
  (less over the fire, so its smoke stays). It then lights the ground from the real heights: slope, open sky and cast
  shadow, with the sun in the south-east as on that morning but lower, 30 degrees up. That is a drawing choice, and the
  website says so.
- **The fire.** The smoke in the photos is brightened where the ratio of blue to red and green light shows it. In
  `fire-ir-10m.webp` every orange square is one 20 m pixel, coloured by its reading in band 12; the ground is band 8A with the
  finer detail of the 10 m photo laid over it. In the flight, smoke, flames and trees are drawn from `fire-map.bin` and the photo.
- **The sharp pictures** (study, fire-photo, fire-ir, fire-close, fire-grid; `hd.py`). Everything finer than the satellite's
  10 m is painted: 406,000 trees where the photo is dark green, 33,000 roofs where it has bright specks, paths where it has
  bright lines, the grain of the ground, and the wisps of the measured smoke trail. In `fire-ir.webp` the flames fill the 29
  pixels that were hot, which are outlined. `fire-photo-10m.webp` and `fire-ir-10m.webp` are the same view without that.
- **The rest.** Colours are graded to look natural, enlarged pictures have a little grain, the hills are drawn 1.35 times
  taller, and the stars, the mist in the valleys and the moving cloud shadows are drawn. In the infrared pictures, grey is
  near infrared (band 8A) and orange is heat in short-wave infrared (band 12); nothing else is coloured.
