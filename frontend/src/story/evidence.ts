// The real fire of 7 March 2021 inside the study area. Every number on the page about it comes from here.
//
// How it was found: the Sentinel-2A pass of 7 March 2021, 05:35 UTC (scene S2A_43PFN_20210307_0_L2A, Copernicus,
// public AWS archive) shows a dark patch with smoke in true colour. In the short-wave infrared band B12 (2.2 µm)
// 29 pixels of 20 m on its edge read up to 1.51, while the ground around reads 0.09 (median): open flame. The burn
// ratio (B8A - B12) / (B8A + B12) is negative over the 7.0 ha patch touching them.
// scripts/earth/check_fire.py repeats the measurement.

export const FIRE07 = {
  dateLabel: '7 March 2021',
  /** 05:35 UTC */
  timeLabel: '11:05 am',
  burntHa: 7,
  /** Brightness in band B12: the brightest flame pixel, and the middle value of the ground around it. */
  b12Flame: 1.5,
  b12Ground: 0.1,
  /** Smoke leaves the fire toward the south-west; ERA5 has the wind from this direction in that hour. */
  windFrom: 'north-east',
  windMs: 1.4,
  /** NASA FIRMS, MODIS Collection 6.03, India, 7 March 2021 (data/raw/public/modis_2021_India.csv). */
  modis: { detections: 2102, nearestKm: 12, passLabel: '1:30 that afternoon' },
} as const;

/**
 * Relative humidity over the study area, each hour of 7 March 2021 from 00:30 to 23:30 India time.
 * ERA5 reanalysis through Open-Meteo (data/raw/public/weather_5cbeb231ee77.json), one value for the whole area.
 */
export const HUMIDITY07 = [95, 97, 98, 98, 97, 97, 97, 93, 75, 55, 42, 32, 28, 25, 24, 24, 26, 34, 54, 60, 69, 76, 78, 81];
/** Hour of the photo on that axis: 11:05 is 10.58 steps after 00:30. */
export const PHOTO_STEP = 10.58;
