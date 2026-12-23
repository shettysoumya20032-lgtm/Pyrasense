# Third-party notices

PYRASENSE includes or depends on the open-source work listed below. Licences were read from each package's own `package.json` or licence file.

## Code copied into this repository

### React Bits: HoldButton

- File: `frontend/src/components/vendor/react-bits/HoldButton.tsx`
- Source: https://github.com/DavidHDev/react-bits, `src/ts-tailwind/Micro/HoldButton/HoldButton.tsx`
- Changes: the `'use client'` directive was removed, and a finished hold drops the click of the same press, so a finger lifted on a phone cannot press what replaced the button. The rest of the logic is unchanged.
- Use: the hold-to-confirm "Verify and dispatch" control in Live simulation.

It is used as part of this application, as its licence allows. The component may not be sold, sublicensed or redistributed on its own. Its licence follows in full:

```
MIT + Commons Clause License Condition v1.0

Copyright (c) 2026 David Haz

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, and distribute the Software **as part of an application, website, or product**, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

### AgX tone curve

- File: `frontend/src/nilgiris/render/post.ts` (the `curve` function and the two colour matrices)
- Source: "Minimal AgX Implementation" by Benjamin Wrensch, https://iolite-engine.com/blog_posts/minimal_agx_implementation, after
  Troy Sobotka's AgX, https://github.com/sobotka/AgX
- Change: contrast and colour are a little stronger than in the neutral look.
- Licence: read in the header of a copy, https://gist.github.com/nxrighthere/eb208dae8b66dbe452af223f276e46cc. The author's
  own page could not be opened on 2026-12-22, so it is not confirmed there.

```
MIT License

Copyright (c) 2024 Missing Deadlines (Benjamin Wrensch)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Lucide icon shapes

- File: `frontend/src/nilgiris/render/pins.ts` (outlines of the marker icons, drawn on a canvas)
- Source: https://lucide.dev, ISC licence, the same as the `lucide-react` package below. Copyright (c) Lucide Contributors; portions
  copyright (c) 2013-2022 Cole Bemis (Feather, MIT licence).

## Commons Clause Restriction

You may use this Software, including for any commercial purpose, **so long as you do not sell, sublicense, or redistribute the components themselves-whether alone, in a bundle, or as a ported version.**

The same restriction covers the React Bits tools (Background Studio, Texture Lab, Shape Magic, Center Stage, Sound Lab and any tools added later) and the sounds in the sound library. **You may not sell, sublicense, or redistribute the tools or the sounds themselves, or offer the tools or a substantially similar copy of them as a hosted service-whether alone, in a bundle, or as a ported version.**

What you make with the tools is yours to use. You can use exported code, images, videos, and audio files in any personal or commercial application, website, or product, including paid ones. **You may not sell or redistribute the exports on their own, either individually or as the product itself, such as a sound, texture, background, or template pack.**

## No Warranty

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Packages installed from npm

| Package | Version | Licence |
|---|---|---|
| react, react-dom | 19.3.1 | MIT |
| three | 0.187.0 | MIT |
| maplibre-gl | 6.23.0 | BSD-3-Clause |
| recharts | 3.11.3 | MIT |
| lucide-react | 1.94.0 | ISC |
| gsap | 3.15.1 | GSAP Standard "no charge" licence, https://gsap.com/standard-license |
| @gsap/react | 2.1.2 | GSAP Standard licence, https://gsap.com/standard-license |
| lenis | 1.3.32 | MIT |
| @fontsource/ibm-plex-sans | 5.3.1 | SIL Open Font License 1.1 |
| @fontsource-variable/inter | 5.3.2 | SIL Open Font License 1.1 |
| @fontsource-variable/space-grotesk | 5.3.1 | SIL Open Font License 1.1 |
| @fontsource/ibm-plex-mono | 5.3.2 | SIL Open Font License 1.1 |

`@fontsource-variable/geist`, `@fontsource-variable/geist-mono` and `@fontsource/instrument-serif` (all OFL-1.1) are still listed in `package.json` but are no longer imported, so they are not in the built site.

## 3D landscape, animals and fire view

Everything in `frontend/public/nilgiris/` was made from the sources below and differs from the originals: cut to the
Nilgiris, resampled, repainted, simplified or posed. The site shows the same credits (animals page, "About this view").

### Map data

- **Heights:** Copernicus DEM GLO-30. Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence
  and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved.
- **Ground colours:** contains modified Copernicus Sentinel data 2020 and 2024 (Sentinel-2).
- **Land cover:** © ESA WorldCover project 2021, contains modified Copernicus Sentinel data (2021) processed by the ESA
  WorldCover consortium. WorldCover 2021 v200, CC BY 4.0.
- **District border, reserves, lakes, rivers and place names** (`region/map.json`, `region/water.bin`): © OpenStreetMap
  contributors, https://www.openstreetmap.org/copyright. These two files stay under the Open Database Licence (ODbL) 1.0.
- **Pictures of the landscape from above** (`aerial/`): rendered from this project's own 3D landscape, so all sources in this
  section and the CC0 materials below stand behind them. They are not satellite photographs.

### Pictures (CC0 1.0: no conditions; credited as good practice)

- Skies, ground materials, bark and leaves: Poly Haven, https://polyhaven.com
- Flames: simulated flame footage by Unity Labs,
  https://unity.com/blog/engine-platform/free-vfx-image-sequences-flipbooks. The smoke was rendered for this project.

### 3D models (CC BY 4.0: attribution required)

Licence: https://creativecommons.org/licenses/by/4.0/. All of these were changed. The animals' proportions, coats and
posture were adapted to the species and they were given new skeletons. Vehicles, people and buildings were simplified,
repainted and posed. The two snakes were modelled for this project.

| Animal model | Author | Used for |
|---|---|---|
| [Bear](https://sketchfab.com/3d-models/ce0d5eb86cf5459bb6bd20244cb44b27) | Nyilonelycompany | sloth bear |
| [Boar](https://sketchfab.com/3d-models/fdd9a3b960994ee3938f3ae45c2bcb37) | Polynudj | wild boar |
| [Bull+motions](https://sketchfab.com/3d-models/50982988cd354bfcb79f9820ba60a27b) | Kapi777 | Indian gaur |
| [Capybara](https://sketchfab.com/3d-models/56845a31b9ec41f6b4124b9a7ecb64b8) | artoire | crested porcupine |
| [Chickens](https://sketchfab.com/3d-models/0b9e0fa4f17e4ebcbddbe7ff44cad963) | 69.ash.lucas.69 | grey jungle fowl |
| [Congo Pangolin](https://sketchfab.com/3d-models/2000b7b8515e4f9bbb601a5522b613e7) | jeremyhills | Indian pangolin |
| [Crocodile](https://sketchfab.com/3d-models/2b7c0624091a4e7793e7b4748a61795c) | rafaelrafi | marsh crocodile, monitor lizard |
| [Deer](https://sketchfab.com/3d-models/01f33919650c421e91666908db8c421e) | aeonfitzgerald | sambar |
| [Elephant CYCLE](https://sketchfab.com/3d-models/50e17ba5c2dc4e3d9ed0effc7d2f9fd5) | exegetpro | Asian elephant |
| [Ferret](https://sketchfab.com/3d-models/a5c717c20b08461aa1d9ce462f3e019e) | SDPM Esare | brown palm civet, Asian palm civet, small Indian civet, Nilgiri marten, brown mongoose, grey mongoose, ruddy mongoose, stripe-necked mongoose, small-clawed otter, smooth-coated otter, giant squirrel |
| [Free Eagle](https://sketchfab.com/3d-models/9f25e7c83840435396225970ba47b75e) | Filip | black eagle, serpent eagle, long-billed vulture, red-headed vulture, white-rumped vulture |
| [freeze deer](https://sketchfab.com/3d-models/64998ee900d641d2b5096caaa5cdf006) | NovemberHorse | chevrotain, spotted deer, barking deer |
| [Gazelle](https://sketchfab.com/3d-models/4afbf4bd95764e32b8a29168cb2549da) | hendrikReyneke | blackbuck, four-horned antelope |
| [goat animation](https://sketchfab.com/3d-models/6efcfd71eb54471da0ddeccc79336d80) | dinomaster | Nilgiri tahr |
| [Hyena](https://sketchfab.com/3d-models/f74b47c36a10443388905407958db591) | hendrikReyneke | striped hyena |
| [Italian White Wolf](https://sketchfab.com/3d-models/1de9441cb0744c0d8459ce957b8d0a57) | SDPM Esare | wild dog, golden jackal |
| [Leopard Main](https://sketchfab.com/3d-models/904a459547684cb78877528e0090252e) | opiats | jungle cat, leopard, leopard cat, rusty-spotted cat |
| [Monkey- Free](https://sketchfab.com/3d-models/a7005fad11824d4199b952f45384d226) | animated3d.us | bonnet macaque, Nilgiri langur, tufted gray langur, lion-tailed macaque |
| [Peacock](https://sketchfab.com/3d-models/77ebfe2aa4084e239bebb760bc848363) | César Vonc | peafowl |
| [Rabbit](https://sketchfab.com/3d-models/073eef14ae3c4d06808498c3ba895e67) | Dakota.Hinkle | Indian hare |
| [Realsitic Monkey](https://sketchfab.com/3d-models/50e4b1da03494429b1265fc095f2c530) | TdoubleU8 | the same four monkeys, sitting |
| [Tiger](https://sketchfab.com/3d-models/51ed5186afb04487ae6adb51f8ffd09b) | Nyilonelycompany | Bengal tiger |
| [Toucan Bird](https://sketchfab.com/3d-models/eb77223ebfd946e69fb58ffe9ad32adf) | sevketkabatas | great hornbill, Malabar grey hornbill |

| Other model | Author | Used for |
|---|---|---|
| [Bulldozer](https://sketchfab.com/3d-models/6472b051eb3b44058f0c066b9c997d22) | Lassi Kaukonen | bulldozer |
| [CCTV camera](https://sketchfab.com/3d-models/281b2b84260447e49ab4a6b34bf78697) | Just8 | thermal cameras |
| [Day 102: Green Jeep](https://sketchfab.com/3d-models/ccb00f0fb0c94408b60e0397c0c9ef52) | alban | jeeps of the hand crew and the forest guards |
| [Farmer Leder Old](https://sketchfab.com/3d-models/93ca2c00ee9f44dd9154e73bb9a5255b) | Fazlul Karim | villagers |
| [Military Man](https://sketchfab.com/3d-models/f5eb5fe9f1b54ef79f9de937923c2fa8) | nlutchy | crews with rakes and on foot |
| [Old Fire Truck](https://sketchfab.com/3d-models/493e66b9f23f48b59924c8ae4cd6b002) | djloupe | fire engines |
| [Police man by moussa ibrahim](https://sketchfab.com/3d-models/ccacc5eb326349ffb03dc5fb8a715860) | Moussa Ibrahim | forest guards |
| [Radio tower](https://sketchfab.com/3d-models/b179114c6b104b0a86fed9c88795b6eb) | Gunnar Correa | masts of the thermal cameras |
| [Ranger's Hut](https://sketchfab.com/3d-models/d27dd26df9ba4a92b08cee3a329aedc2) | Ahmad Azizi | houses and the forest rest house |
| [Tanker Truck](https://sketchfab.com/3d-models/0bfeafdb2eb94612ad89ea2e794cf249) | ezbreneman | water tender |
| [Trail Cam](https://sketchfab.com/3d-models/a2e59d4bfbe0421682bebc4215b28b06) | ionizedgames | camera traps |
| [Worker chain saw](https://sketchfab.com/3d-models/48e0e21c308e4ec39f537c5857185a46) | grewe.juergen | crew with a chain saw |

### Names and status of the animals

English and Tamil names follow the Tamil Nadu Forest Department's Trek Tamilnadu Atlas (https://trektamilnaduatlas.com/);
species missing there use the checklist "Mammals of Tamil Nadu", Journal of Threatened Taxa 11(8), 2019, CC BY 4.0,
https://doi.org/10.11609/jott.4705.11.8.13992-14009, or the department's policy note 2025-26. The Tamil name of the king
cobra is common usage. The source of each entry is in `frontend/src/nilgiris/species.ts`.

## Data used to train the wildlife movement models

The datasets are downloaded by `python -m ai_engine.datasets.fetch` into `data/raw/`. Shipped are the trained models, their
statistics, the Kruger elephant tracks (CC0) and the NASA FIRMS lists. Details, sizes and checksums are in
[ai_engine/DATASETS.md](ai_engine/DATASETS.md) and `ai_engine/datasets/`.

### CC BY 4.0: attribution required

- **American black bear movement ecology in Connecticut.** Data from: Study "American black bear movement
  ecology in Connecticut". Movebank Data Repository. https://doi.org/10.5441/001/1.706. Licence CC BY 4.0
  (https://creativecommons.org/licenses/by/4.0/). Used unchanged as training data for models 2.0.0 and 2.1.0.
- **Hebblewhite Alberta-BC Wolves.** Data from: Study "Hebblewhite Alberta-BC Wolves". Movebank Data Repository.
  https://doi.org/10.5441/001/1.662. Licence CC BY 4.0. Used unchanged as training data for models 2.0.0 and 2.1.0.

### CC0 1.0: no conditions; credited as good practice

All from the Movebank Data Repository:

- Slotow R, Thaker M, Vanak AT (2019). Kruger elephants (ThermochronTracking 2007). https://doi.org/10.5441/001/1.403h24q5
- Getz WM et al. (2007). Kruger African buffalo. https://doi.org/10.5441/001/1.j900f88t
- Mahoney PJ, Young JK (2016). Cougars and coyotes, Utah and Idaho. https://doi.org/10.5441/001/1.7d8301h2
- Wall J et al. (2014). Elephants, Elliptical Time-Density model. https://doi.org/10.5441/001/1.f321pf80
- Hebblewhite M, Merrill EH, McDermid G (2008). Ya Ha Tinda elk, Banff. https://doi.org/10.5441/001/1.k8s2g5v7
- Borchering RK et al. (2017). Black-backed jackals, Etosha. https://doi.org/10.5441/001/1.n1r7ds5r
- Morato RG et al. (2018). Jaguars, Pantanal. https://doi.org/10.5441/001/1.3c4fv0m4
- Medici EP et al. (2022). Lowland tapirs, Brazil. https://doi.org/10.5441/001/1.03ck4s52
- Newman BA et al. (2023). White-tailed deer, Florida. https://doi.org/10.5441/001/1.293
- GPS tracking of white-tailed deer in western Virginia. https://doi.org/10.5441/001/1.718
- GPS tracking of wild pigs in southern Florida (2019–2021). https://doi.org/10.5441/001/1.719
- Wild pig/boar GPS study on rangeland, Oklahoma. https://doi.org/10.5441/001/1.672
- Invasive wild pig movement, South Carolina. https://doi.org/10.5441/001/1.667
- Stabach JA et al. (2022). White-bearded wildebeest, Kenya. https://doi.org/10.5441/001/1.h0t27719
- Wolves, Stahler, Yellowstone National Park. https://doi.org/10.5441/001/1.717
- Stress-test only: cougars, Utah (https://doi.org/10.5441/001/1.712); Bighorn Mountain moose, Wyoming
  (https://doi.org/10.5441/001/1.714); Sublette mule deer, Wyoming (https://doi.org/10.5441/001/1.708); Latham
  Alberta wolves (https://doi.org/10.5441/001/1.7vr1k987); reindeer, East Iceland
  (https://doi.org/10.5441/001/1.vp4cf4qg); Hennig JD et al. (2022) feral horses and pronghorn, Wyoming
  (https://doi.org/10.5441/001/1.4q2t4fn8, https://doi.org/10.5441/001/1.74pf3n2p).

Full citations, as recorded by the repository, are in `ai_engine/datasets/movebank_extra.py` and in the model
card of each model.

### NASA FIRMS

MODIS Collection 6.1 active fire detections (MCD14ML), NASA LANCE FIRMS, https://doi.org/10.5067/FIRMS/MODIS/MCD14ML.
NASA open data. Used only to check the model, never to train it.

## Satellite pictures and heights (`frontend/public/earth/`)

| Files | Source | Terms and credit |
|---|---|---|
| globe, hemi, r15, r4 | NASA Blue Marble Next Generation, through NASA GIBS | Free to use. NASA Earth Observatory |
| clouds, clouds_globe | Suomi NPP VIIRS corrected reflectance, 7 March 2021, through NASA GIBS | Free to use. "We acknowledge the use of imagery provided by services from NASA's Global Imagery Browse Services (GIBS), part of NASA's Earth Science Data and Information System (ESDIS)." |
| lights | NASA Black Marble 2016, through NASA GIBS | Free to use. NASA Earth Observatory |
| wide, mid, near, spot, spot_ir, study, fire-* (also fire-map.bin) | Copernicus Sentinel-2 L2A, from the public AWS archive | Free, full and open. "Contains modified Copernicus Sentinel data 2021" |
| heights.bin, study-heights.bin | Copernicus DEM GLO-30 and GLO-90 | "Produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved" |
| still-* | Frames of the finished scene | The credits above |

The same credits are printed at the foot of the first page.

## Design references (not included)

The interface was checked against the written guidance in these repositories. None of their code is included except the React Bits file above.

- pbakaus/impeccable
- nextlevelbuilder/ui-ux-pro-max-skill
- VoltAgent/awesome-claude-design
- kylezantos/design-motion-principles
- bergside/design-md-chrome
- Leonxlnx/taste-skill
- Nutlope/hallmark
- VoltAgent/awesome-design-md (the format of `DESIGN.md`)
- emilkowalski/skills
- ChromeDevTools/chrome-devtools-mcp
- microsoft/playwright-cli
- every-app/open-seo
