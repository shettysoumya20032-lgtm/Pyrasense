// The wild animals of the Nilgiris shown in the wildlife view.
//
// Names: English and Tamil as the Tamil Nadu Forest Department prints them in its Trek Tamilnadu Atlas; species missing
// there use the published mammal checklist of Tamil Nadu (JoTT 11(8), 2019) or the department's policy note (vultures).
// Status: IUCN Red List category. Each species names a source for its occurrence in the district.
// Numbers of groups are chosen so that every species can be found on the map. They are NOT a census.
import { Kind } from './region';

export type GroupId = 'grazers' | 'hunters' | 'small' | 'monkeys' | 'reptiles' | 'birds';
export const GROUPS: Record<GroupId, string> = {
  grazers: 'Grazers and browsers', hunters: 'Hunters and scavengers', small: 'Small mammals', monkeys: 'Monkeys', reptiles: 'Reptiles', birds: 'Birds',
};
export type Status = 'LC' | 'NT' | 'VU' | 'EN' | 'CR';
export const STATUS: Record<Status, string> = { LC: 'Least concern', NT: 'Near threatened', VU: 'Vulnerable', EN: 'Endangered', CR: 'Critically endangered' };

export type Active = 'day' | 'night' | 'dusk' | 'any';
export const ACTIVE: Record<Active, string> = { day: 'By day', night: 'By night', dusk: 'Around dawn and dusk', any: 'By day and by night' };

/** a model file, how common it is in a group, its size range, and who it is */
export interface Look { id: string; share: number; size: [number, number]; who?: string; sit?: string }

export interface Species {
  id: string;
  en: string; ta: string; sci: string;
  /** other name in use */
  also?: string;
  group: GroupId;
  iucn: Status;
  about: string;
  source: keyof typeof SOURCES;
  looks: Look[];
  /** simulated groups and animals per group; lone: extra single animals (old bulls) */
  herds: number; size: [number, number]; lone?: number;
  /** liking for each ground kind, and height above the sea in metres */
  likes: Partial<Record<number, number>>;
  alt: [number, number];
  /** only within these circles: latitude, longitude, kilometres */
  only?: [number, number, number][];
  active: Active;
  /** metres: radius of the ground used in a day, and distance between animals of a group */
  range: number; spread: number;
  /** metres per second */
  walk: number; run: number;
  /** what it does between walks */
  way: 'graze' | 'prowl' | 'sit' | 'bask' | 'peck' | 'soar' | 'fly';
  /** stays on the bank of rivers and lakes */
  bank?: boolean;
  /** metres above the ground when flying */
  air?: [number, number];
  /** weight when pins compete for room on the map */
  rank: number;
}

export const SOURCES = {
  atlas: ['Trek Tamilnadu Atlas, Tamil Nadu Forest Department', 'https://trektamilnaduatlas.com/'],
  reserve: ['Tiger reserves, Tamil Nadu Forest Department', 'https://www.forests.tn.gov.in/pages/view/TigerReserve'],
  checklist: ['Mammals of Tamil Nadu, Journal of Threatened Taxa 11(8), 2019', 'https://doi.org/10.11609/jott.4705.11.8.13992-14009'],
  traps: ['Kalle and others, camera traps in Mudumalai', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC3828364/'],
  carnivores: ['Small carnivores of the Nilgiris, Wildlife Institute of India', 'https://digitalrepository.wii.gov.in/bitstreams/31924e66-be0f-4b16-9f67-8b16c99556a7/download'],
  policy: ['Policy note 2025-26, Environment and Forests, Tamil Nadu', 'https://cms.tn.gov.in/cms_migrated/document/docfiles/envfor_e_pn_2025_26.pdf'],
  cobra: ['King cobra rescued in Gudalur forest division, DT Next', 'https://www.dtnext.in/news/tamilnadu/king-cobra-rescued-jumbo-caught-in-slush-dies-in-kovai'],
} as const;

const K = Kind;
const FOREST = { [K.Shola]: 1, [K.Evergreen]: 1, [K.MoistForest]: 1, [K.DryForest]: 1, [K.River]: 1 };
const LOW_DRY = { [K.DryForest]: 1, [K.Scrub]: 0.8, [K.DryGrass]: 0.8, [K.MoistForest]: 0.7, [K.River]: 0.8 };

export const SPECIES: Species[] = [
  // ---- grazers and browsers
  {
    id: 'elephant', en: 'Asian Elephant', ta: 'யானை', sci: 'Elephas maximus', group: 'grazers', iucn: 'EN', source: 'atlas', rank: 95,
    about: 'Family herds are led by an old cow and move between the Mudumalai forests, the Sigur plateau and the Moyar valley. Bulls mostly walk alone.',
    looks: [{ id: 'elephant_cow', share: 0.62, size: [0.92, 1.04], who: 'cow' }, { id: 'elephant_calf', share: 0.3, size: [0.8, 1.25], who: 'calf' }, { id: 'elephant', share: 0.08, size: [0.8, 0.95], who: 'young bull' }],
    herds: 24, size: [4, 13], lone: 14, likes: { ...LOW_DRY, [K.MoistForest]: 1, [K.Shade]: 0.25, [K.Evergreen]: 0.3, [K.HighGrass]: 0.08 }, alt: [250, 2100],
    active: 'any', range: 3200, spread: 16, walk: 1.1, run: 4.5, way: 'graze',
  },
  {
    id: 'gaur', en: 'Indian Gaur', ta: 'காட்டெருமை', sci: 'Bos gaurus', group: 'grazers', iucn: 'VU', source: 'atlas', rank: 80,
    about: 'The largest wild cattle in the world. Herds graze forest edges and are a common sight between the tea gardens round Coonoor and Kotagiri.',
    looks: [{ id: 'gaur_cow', share: 0.72, size: [0.72, 1.02], who: 'cow' }, { id: 'gaur', share: 0.28, size: [0.9, 1.05], who: 'bull' }],
    herds: 30, size: [4, 14], lone: 10, likes: { [K.MoistForest]: 1, [K.DryForest]: 0.7, [K.Shola]: 0.7, [K.HighGrass]: 0.8, [K.Tea]: 0.45, [K.Gum]: 0.4, [K.Pine]: 0.5, [K.River]: 0.8, [K.Shade]: 0.3, [K.DryGrass]: 0.4 }, alt: [500, 2550],
    active: 'dusk', range: 1500, spread: 11, walk: 0.95, run: 9, way: 'graze',
  },
  {
    id: 'sambar', en: 'Sambar Deer', ta: 'கடமான்', sci: 'Rusa unicolor', group: 'grazers', iucn: 'VU', source: 'atlas', rank: 50,
    about: 'The biggest deer of the hills, found from the Moyar valley up to the sholas and grassland of Mukurthi. It feeds mostly at night.',
    looks: [{ id: 'sambar_hind', share: 0.7, size: [0.8, 1.02], who: 'hind' }, { id: 'sambar', share: 0.3, size: [0.92, 1.06], who: 'stag' }],
    herds: 44, size: [1, 5], likes: { ...FOREST, [K.HighGrass]: 0.7, [K.Scrub]: 0.4, [K.Pine]: 0.6, [K.Gum]: 0.4 }, alt: [300, 2600],
    active: 'night', range: 900, spread: 7, walk: 0.9, run: 11, way: 'graze',
  },
  {
    id: 'chital', en: 'Spotted Deer', ta: 'புள்ளி மான்', sci: 'Axis axis', also: 'Chital', group: 'grazers', iucn: 'LC', source: 'atlas', rank: 40,
    about: 'Large herds graze the clearings and roadsides of Mudumalai and Masinagudi. It stays in the lower, drier forest and does not live on the plateau.',
    looks: [{ id: 'chital_doe', share: 0.68, size: [0.76, 1.02], who: 'doe' }, { id: 'chital', share: 0.32, size: [0.92, 1.06], who: 'stag' }],
    herds: 26, size: [8, 30], likes: { [K.DryForest]: 1, [K.DryGrass]: 1, [K.Scrub]: 0.6, [K.MoistForest]: 0.5, [K.River]: 0.7 }, alt: [250, 1150],
    active: 'day', range: 900, spread: 9, walk: 0.85, run: 13, way: 'graze',
  },
  {
    id: 'muntjac', en: 'Barking Deer', ta: 'குரைக்கும் மான்', sci: 'Muntiacus muntjak', also: 'Indian Muntjac', group: 'grazers', iucn: 'LC', source: 'reserve', rank: 30,
    about: 'A small shy deer of thick cover, named after its dog-like alarm call. It lives alone or in pairs in sholas and moist forest.',
    looks: [{ id: 'muntjac', share: 1, size: [0.9, 1.06] }], herds: 32, size: [1, 2], likes: { [K.Shola]: 1, [K.MoistForest]: 0.9, [K.Evergreen]: 0.8, [K.Pine]: 0.5, [K.DryForest]: 0.3, [K.River]: 0.7 }, alt: [400, 2500],
    active: 'dusk', range: 500, spread: 6, walk: 0.8, run: 11, way: 'graze',
  },
  {
    id: 'chevrotain', en: 'Indian Spotted Chevrotain', ta: 'சருகுமான்', sci: 'Moschiola indica', also: 'Mouse Deer', group: 'grazers', iucn: 'LC', source: 'atlas', rank: 26,
    about: 'Hardly bigger than a hare and the smallest hoofed animal of India. It hides on the forest floor and comes out after dark.',
    looks: [{ id: 'chevrotain', share: 1, size: [0.92, 1.06] }], herds: 14, size: [1, 1], likes: { [K.Evergreen]: 1, [K.MoistForest]: 1, [K.DryForest]: 0.4, [K.River]: 0.9 }, alt: [300, 1500],
    active: 'night', range: 220, spread: 3, walk: 0.5, run: 6, way: 'graze',
  },
  {
    id: 'chousingha', en: 'Four-horned Antelope', ta: 'நான்கு கொம்பு மான்', sci: 'Tetracerus quadricornis', also: 'Chousingha', group: 'grazers', iucn: 'VU', source: 'reserve', rank: 34,
    about: 'The only antelope with two pairs of horns. A few live in the dry forest of Mudumalai, usually alone or in pairs.',
    looks: [{ id: 'chousingha', share: 1, size: [0.92, 1.05] }], herds: 12, size: [1, 2], likes: { [K.DryForest]: 1, [K.DryGrass]: 0.7, [K.Scrub]: 0.4 }, alt: [400, 1150],
    active: 'day', range: 450, spread: 6, walk: 0.8, run: 12, way: 'graze',
  },
  {
    id: 'blackbuck', en: 'Blackbuck', ta: 'கலைமான்', sci: 'Antilope cervicapra', group: 'grazers', iucn: 'LC', source: 'reserve', rank: 42,
    about: 'An antelope of open plains. In the district it is found only in the dry country of the Moyar valley, below the northern slopes.',
    looks: [{ id: 'blackbuck_doe', share: 0.7, size: [0.86, 1.02], who: 'doe' }, { id: 'blackbuck', share: 0.3, size: [0.94, 1.05], who: 'buck' }],
    herds: 6, size: [6, 16], likes: { [K.Scrub]: 1, [K.DryGrass]: 1 }, alt: [250, 1000], only: [[11.57, 76.86, 13]],
    active: 'day', range: 900, spread: 9, walk: 0.95, run: 17, way: 'graze',
  },
  {
    id: 'tahr', en: 'Nilgiri Tahr', ta: 'வரையாடு', sci: 'Nilgiritragus hylocrius', group: 'grazers', iucn: 'EN', source: 'atlas', rank: 90,
    about: 'The state animal of Tamil Nadu. Herds graze the high grassland of Mukurthi and escape to the western cliffs. It lives nowhere outside the southern Western Ghats.',
    looks: [{ id: 'tahr_doe', share: 0.74, size: [0.76, 1.02], who: 'ewe' }, { id: 'tahr', share: 0.26, size: [0.92, 1.08], who: 'saddleback' }],
    herds: 13, size: [6, 26], likes: { [K.HighGrass]: 1, [K.Rock]: 0.6, [K.Shola]: 0.05 }, alt: [1850, 2650], only: [[11.27, 76.50, 13], [11.38, 76.5, 6]],
    active: 'day', range: 700, spread: 8, walk: 0.8, run: 9, way: 'graze',
  },
  {
    id: 'boar', en: 'Wild Boar', ta: 'காட்டு பன்றி', sci: 'Sus scrofa', group: 'grazers', iucn: 'LC', source: 'atlas', rank: 28,
    about: 'Family groups root through forest and farmland in every part of the district, mostly between dusk and morning.',
    looks: [{ id: 'boar', share: 1, size: [0.62, 1.08] }], herds: 26, size: [3, 9], likes: { ...FOREST, [K.Scrub]: 0.7, [K.DryGrass]: 0.5, [K.HighGrass]: 0.4, [K.Pine]: 0.6, [K.Gum]: 0.4, [K.Tea]: 0.3, [K.Field]: 0.3, [K.Shade]: 0.6 }, alt: [250, 2500],
    active: 'dusk', range: 1100, spread: 4, walk: 1.0, run: 9, way: 'graze',
  },
  // ---- hunters and scavengers
  {
    id: 'tiger', en: 'Bengal Tiger', ta: 'புலி', sci: 'Panthera tigris tigris', group: 'hunters', iucn: 'EN', source: 'atlas', rank: 100,
    about: 'Lives in Mudumalai and also at 2,000 m and more in Mukurthi. Each adult walks a large territory alone, most of it at night.',
    looks: [{ id: 'tiger', share: 0.45, size: [0.95, 1.05], who: 'male' }, { id: 'tigress', share: 0.55, size: [0.94, 1.04], who: 'female' }],
    herds: 16, size: [1, 1], likes: { ...FOREST, [K.HighGrass]: 0.5, [K.Scrub]: 0.4, [K.DryGrass]: 0.4, [K.Pine]: 0.4 }, alt: [350, 2600], only: [[11.58, 76.55, 17], [11.27, 76.5, 14], [11.55, 76.75, 14]],
    active: 'dusk', range: 3500, spread: 4, walk: 1.15, run: 13, way: 'prowl',
  },
  {
    id: 'leopard', en: 'Indian Leopard', ta: 'சிறுத்தை', sci: 'Panthera pardus fusca', group: 'hunters', iucn: 'VU', source: 'atlas', rank: 92,
    about: 'Found from the plains to the edge of Ooty town. It often hunts near tea estates and villages and is seldom seen.',
    looks: [{ id: 'leopard', share: 1, size: [0.9, 1.06] }], herds: 26, size: [1, 1], likes: { ...FOREST, [K.Scrub]: 0.7, [K.Tea]: 0.4, [K.Pine]: 0.5, [K.Gum]: 0.4, [K.Rock]: 0.8, [K.Shade]: 0.5, [K.HighGrass]: 0.3 }, alt: [250, 2500],
    active: 'night', range: 2400, spread: 4, walk: 1.1, run: 13, way: 'prowl',
  },
  {
    id: 'dhole', en: 'Wild Dog', ta: 'செந்நாய்', sci: 'Cuon alpinus', also: 'Dhole', group: 'hunters', iucn: 'EN', source: 'atlas', rank: 78,
    about: 'Hunts in packs by day, running down spotted deer and sambar. Packs live in Mudumalai, the Sigur plateau and the upper Nilgiris.',
    looks: [{ id: 'dhole', share: 1, size: [0.88, 1.05] }], herds: 8, size: [5, 11], likes: { [K.DryForest]: 1, [K.MoistForest]: 0.9, [K.DryGrass]: 0.8, [K.Scrub]: 0.7, [K.HighGrass]: 0.6, [K.Shola]: 0.4 }, alt: [300, 2550],
    active: 'day', range: 3000, spread: 8, walk: 1.6, run: 13, way: 'prowl',
  },
  {
    id: 'sloth', en: 'Sloth Bear', ta: 'தேன் கரடி', sci: 'Melursus ursinus', group: 'hunters', iucn: 'VU', source: 'atlas', rank: 76,
    about: 'Digs for termites and climbs for honey. Bears also visit tea estates round Kotagiri and Coonoor at night, looking for fruit.',
    looks: [{ id: 'sloth', share: 1, size: [0.86, 1.06] }], herds: 24, size: [1, 2], likes: { [K.DryForest]: 0.9, [K.Scrub]: 1, [K.MoistForest]: 0.7, [K.Tea]: 0.35, [K.Shola]: 0.4, [K.Rock]: 0.9, [K.Pine]: 0.3 }, alt: [250, 2300],
    active: 'night', range: 1600, spread: 4, walk: 1.0, run: 8, way: 'graze',
  },
  {
    id: 'hyena', en: 'Striped Hyena', ta: 'கழுதைப்புலி', sci: 'Hyaena hyaena', group: 'hunters', iucn: 'NT', source: 'checklist', rank: 66,
    about: 'A scavenger of the dry thorn country on the Sigur plateau, active only at night.',
    looks: [{ id: 'hyena', share: 1, size: [0.94, 1.04] }], herds: 8, size: [1, 2], likes: { [K.Scrub]: 1, [K.DryGrass]: 0.8, [K.DryForest]: 0.3 }, alt: [250, 1100], only: [[11.54, 76.76, 17]],
    active: 'night', range: 2600, spread: 6, walk: 1.2, run: 10, way: 'prowl',
  },
  {
    id: 'jackal', en: 'Golden Jackal', ta: 'நரி', sci: 'Canis aureus', group: 'hunters', iucn: 'LC', source: 'checklist', rank: 32,
    about: 'Pairs and small families hunt along forest edges and farmland, usually after sunset.',
    looks: [{ id: 'jackal', share: 1, size: [0.92, 1.06] }], herds: 16, size: [1, 3], likes: { [K.Scrub]: 0.9, [K.DryGrass]: 1, [K.DryForest]: 0.5, [K.Field]: 0.4, [K.HighGrass]: 0.5, [K.Tea]: 0.2 }, alt: [250, 2400],
    active: 'night', range: 1500, spread: 5, walk: 1.2, run: 11, way: 'prowl',
  },
  {
    id: 'jungle_cat', en: 'Jungle Cat', ta: 'காட்டுப் பூனை', sci: 'Felis chaus', group: 'hunters', iucn: 'LC', source: 'atlas', rank: 38,
    about: 'A long-legged cat of grass and scrub, hunting rats, hares and birds at the forest edge.',
    looks: [{ id: 'jungle_cat', share: 1, size: [0.92, 1.06] }], herds: 14, size: [1, 1], likes: { [K.Scrub]: 1, [K.DryGrass]: 1, [K.DryForest]: 0.7, [K.HighGrass]: 0.4, [K.Field]: 0.2 }, alt: [250, 2300],
    active: 'dusk', range: 900, spread: 3, walk: 0.9, run: 11, way: 'prowl',
  },
  {
    id: 'leopard_cat', en: 'Leopard Cat', ta: 'சிறுத்தை பூனை', sci: 'Prionailurus bengalensis', group: 'hunters', iucn: 'LC', source: 'traps', rank: 38,
    about: 'About the size of a house cat, spotted like a leopard. It hunts at night in sholas, moist forest and tea.',
    looks: [{ id: 'leopard_cat', share: 1, size: [0.92, 1.06] }], herds: 12, size: [1, 1], likes: { [K.Shola]: 1, [K.MoistForest]: 0.9, [K.Evergreen]: 0.9, [K.Tea]: 0.3, [K.Pine]: 0.4, [K.River]: 0.8 }, alt: [500, 2500],
    active: 'night', range: 700, spread: 3, walk: 0.8, run: 10, way: 'prowl',
  },
  {
    id: 'rusty_cat', en: 'Rusty-spotted Cat', ta: 'துருஏறிய நிற-புள்ளிகளுடைய பூனை', sci: 'Prionailurus rubiginosus', group: 'hunters', iucn: 'NT', source: 'traps', rank: 40,
    about: 'One of the smallest cats in the world, about 1 kg. It was photographed by camera traps in the dry forest of Mudumalai.',
    looks: [{ id: 'rusty_cat', share: 1, size: [0.94, 1.05] }], herds: 8, size: [1, 1], likes: { [K.DryForest]: 1, [K.Scrub]: 0.8, [K.DryGrass]: 0.5, [K.MoistForest]: 0.3 }, alt: [300, 1300],
    active: 'night', range: 500, spread: 3, walk: 0.7, run: 9, way: 'prowl',
  },
  // ---- small mammals
  {
    id: 'civet_small', en: 'Small Indian Civet', ta: 'இந்திய சிறிய புனுகு பூனை', sci: 'Viverricula indica', group: 'small', iucn: 'LC', source: 'traps', rank: 20,
    about: 'Lives on the ground in grass, scrub and forest edges, and hunts at night.',
    looks: [{ id: 'civet_small', share: 1, size: [0.92, 1.06] }], herds: 16, size: [1, 1], likes: { [K.Scrub]: 0.9, [K.DryForest]: 1, [K.DryGrass]: 0.8, [K.HighGrass]: 0.5, [K.Tea]: 0.2, [K.MoistForest]: 0.5 }, alt: [250, 2300],
    active: 'night', range: 500, spread: 3, walk: 0.7, run: 7, way: 'prowl',
  },
  {
    id: 'civet_palm', en: 'Asian Palm Civet', ta: 'ஆசிய பாம் புனுகு பூனை', sci: 'Paradoxurus hermaphroditus', group: 'small', iucn: 'LC', source: 'traps', rank: 20,
    about: 'A good climber that eats fruit and berries. It is common in coffee, gardens and moist forest.',
    looks: [{ id: 'civet_palm', share: 1, size: [0.92, 1.06] }], herds: 16, size: [1, 1], likes: { [K.Shade]: 1, [K.MoistForest]: 1, [K.DryForest]: 0.5, [K.Evergreen]: 0.5, [K.River]: 0.7 }, alt: [250, 1600],
    active: 'night', range: 400, spread: 3, walk: 0.7, run: 7, way: 'prowl',
  },
  {
    id: 'civet_brown', en: 'Brown Palm Civet', ta: 'ஜெர்ன்தோன்-ன் பாம் புனுகு பூனை', sci: 'Paradoxurus jerdoni', also: "Jerdon's Palm Civet", group: 'small', iucn: 'LC', source: 'carnivores', rank: 30,
    about: 'Lives only in the Western Ghats. It feeds on fruit in the sholas and evergreen forest of the Nilgiris.',
    looks: [{ id: 'civet_brown', share: 1, size: [0.92, 1.06] }], herds: 10, size: [1, 1], likes: { [K.Shola]: 1, [K.Evergreen]: 1, [K.MoistForest]: 0.2 }, alt: [700, 2500],
    active: 'night', range: 400, spread: 3, walk: 0.7, run: 7, way: 'prowl',
  },
  {
    id: 'mongoose_grey', en: 'Indian Grey Mongoose', ta: 'கீரி', sci: 'Herpestes edwardsii', group: 'small', iucn: 'LC', source: 'atlas', rank: 18,
    about: 'Hunts insects, mice and snakes in open scrub, near villages and along roads.',
    looks: [{ id: 'mongoose_grey', share: 1, size: [0.92, 1.06] }], herds: 14, size: [1, 2], likes: { [K.Scrub]: 1, [K.DryGrass]: 0.9, [K.Field]: 0.5, [K.DryForest]: 0.5, [K.Shade]: 0.3 }, alt: [250, 1900],
    active: 'day', range: 400, spread: 3, walk: 0.7, run: 7, way: 'prowl',
  },
  {
    id: 'mongoose_ruddy', en: 'Ruddy Mongoose', ta: 'சிவந்த கீரிப்பிள்ளை', sci: 'Herpestes smithii', group: 'small', iucn: 'LC', source: 'traps', rank: 18,
    about: 'A reddish mongoose of dry forest, with a black tail tip that it carries raised.',
    looks: [{ id: 'mongoose_ruddy', share: 1, size: [0.92, 1.06] }], herds: 10, size: [1, 2], likes: { [K.DryForest]: 1, [K.Scrub]: 0.7, [K.DryGrass]: 0.5 }, alt: [300, 1300],
    active: 'day', range: 400, spread: 3, walk: 0.7, run: 7, way: 'prowl',
  },
  {
    id: 'mongoose_stripe', en: 'Stripe-necked Mongoose', ta: 'கழுத்து-கோடிட்ட கீரிப்பிள்ளை', sci: 'Herpestes vitticollis', group: 'small', iucn: 'LC', source: 'atlas', rank: 24,
    about: 'The largest mongoose of Asia, marked with a black stripe on each side of the neck. It keeps to moist forest near streams.',
    looks: [{ id: 'mongoose_stripe', share: 1, size: [0.92, 1.06] }], herds: 12, size: [1, 2], likes: { [K.MoistForest]: 1, [K.Shola]: 0.8, [K.Evergreen]: 0.8, [K.River]: 1, [K.Tea]: 0.15 }, alt: [400, 2300],
    active: 'day', range: 500, spread: 3, walk: 0.7, run: 7, way: 'prowl',
  },
  {
    id: 'mongoose_brown', en: 'Indian Brown Mongoose', ta: 'பழுப்பு நிற கீரிப்பிள்ளை', sci: 'Herpestes fuscus', group: 'small', iucn: 'LC', source: 'carnivores', rank: 28,
    about: 'A dark, heavy mongoose of the high sholas and tea estates of the southern Western Ghats, out mostly at night.',
    looks: [{ id: 'mongoose_brown', share: 1, size: [0.92, 1.06] }], herds: 7, size: [1, 1], likes: { [K.Shola]: 1, [K.Evergreen]: 0.8, [K.Pine]: 0.3, [K.Tea]: 0.2 }, alt: [900, 2500],
    active: 'night', range: 400, spread: 3, walk: 0.7, run: 7, way: 'prowl',
  },
  {
    id: 'otter_smooth', en: 'Smooth-coated Otter', ta: 'மென்மையான-சரும நீர்நாய்', sci: 'Lutrogale perspicillata', group: 'small', iucn: 'VU', source: 'checklist', rank: 48,
    about: 'Families fish together in the Moyar river, along the northern edge of the district.',
    looks: [{ id: 'otter_smooth', share: 1, size: [0.86, 1.05] }], herds: 5, size: [3, 7], likes: { [K.River]: 1, [K.DryForest]: 0.8, [K.MoistForest]: 0.8, [K.Scrub]: 0.7, [K.DryGrass]: 0.6 }, alt: [250, 1000], only: [[11.6, 76.68, 14], [11.57, 76.9, 14]],
    active: 'day', range: 900, spread: 3, walk: 0.9, run: 6, way: 'prowl', bank: true,
  },
  {
    id: 'otter_small', en: 'Oriental Small-clawed Otter', ta: 'சிறிய நகங்களுடைய நீர்நாய்', sci: 'Aonyx cinereus', group: 'small', iucn: 'VU', source: 'carnivores', rank: 48,
    about: 'The smallest otter in the world. It searches hill streams and the shores of the upper lakes for crabs.',
    looks: [{ id: 'otter_small', share: 1, size: [0.88, 1.05] }], herds: 7, size: [2, 5], likes: { [K.River]: 1, [K.Shola]: 1, [K.HighGrass]: 0.9, [K.Pine]: 0.6, [K.Gum]: 0.4, [K.MoistForest]: 0.7 }, alt: [900, 2400],
    active: 'dusk', range: 600, spread: 2.5, walk: 0.8, run: 5, way: 'prowl', bank: true,
  },
  {
    id: 'marten', en: 'Nilgiri Marten', ta: 'கரும்வெருகு', sci: 'Martes gwatkinsii', group: 'small', iucn: 'VU', source: 'atlas', rank: 64,
    about: 'The only marten of southern India, dark with a yellow throat. It lives in the sholas of the upper Nilgiris and is rarely seen.',
    looks: [{ id: 'marten', share: 1, size: [0.94, 1.05] }], herds: 9, size: [1, 2], likes: { [K.Shola]: 1, [K.Evergreen]: 0.8, [K.Pine]: 0.2 }, alt: [900, 2550],
    active: 'day', range: 900, spread: 5, walk: 0.9, run: 7, way: 'prowl',
  },
  {
    id: 'squirrel', en: 'Indian Giant Squirrel', ta: 'மலை அணில்', sci: 'Ratufa indica', also: 'Malabar Giant Squirrel', group: 'small', iucn: 'LC', source: 'atlas', rank: 36,
    about: 'Up to a metre long with its tail. It lives high in tall forest and comes to the ground only for short crossings, as shown here.',
    looks: [{ id: 'squirrel', share: 1, size: [0.92, 1.05] }], herds: 20, size: [1, 1], likes: { [K.MoistForest]: 1, [K.Evergreen]: 1, [K.Shola]: 0.5, [K.River]: 1, [K.DryForest]: 0.4 }, alt: [300, 2200],
    active: 'day', range: 180, spread: 4, walk: 0.8, run: 5, way: 'prowl',
  },
  {
    id: 'porcupine', en: 'Indian Crested Porcupine', ta: 'முள்ளம்பன்றி', sci: 'Hystrix indica', group: 'small', iucn: 'LC', source: 'atlas', rank: 30,
    about: 'Spends the day in a burrow and comes out at night to dig for roots, also in vegetable fields.',
    looks: [{ id: 'porcupine', share: 1, size: [0.9, 1.06] }], herds: 16, size: [1, 2], likes: { [K.Scrub]: 1, [K.DryForest]: 0.8, [K.HighGrass]: 0.5, [K.Rock]: 0.8, [K.MoistForest]: 0.5, [K.Shola]: 0.4, [K.Field]: 0.2 }, alt: [250, 2400],
    active: 'night', range: 700, spread: 4, walk: 0.7, run: 4, way: 'graze',
  },
  {
    id: 'pangolin', en: 'Indian Pangolin', ta: 'அழுங்கு', sci: 'Manis crassicaudata', group: 'small', iucn: 'EN', source: 'atlas', rank: 62,
    about: 'Covered in scales and feeding only on ants and termites. It is heavily poached and very rarely seen.',
    looks: [{ id: 'pangolin', share: 1, size: [0.92, 1.06] }], herds: 8, size: [1, 1], likes: { [K.DryForest]: 1, [K.Scrub]: 0.8, [K.MoistForest]: 0.7, [K.DryGrass]: 0.5 }, alt: [250, 1500],
    active: 'night', range: 500, spread: 3, walk: 0.45, run: 1.4, way: 'graze',
  },
  {
    id: 'hare', en: 'Indian Hare', ta: 'முயல்', sci: 'Lepus nigricollis', also: 'Black-naped Hare', group: 'small', iucn: 'LC', source: 'atlas', rank: 14,
    about: 'Common in grassland, scrub and field edges, from the plains up to Mukurthi.',
    looks: [{ id: 'hare', share: 1, size: [0.92, 1.06] }], herds: 30, size: [1, 2], likes: { [K.HighGrass]: 1, [K.DryGrass]: 1, [K.Scrub]: 0.9, [K.Field]: 0.4, [K.DryForest]: 0.3 }, alt: [250, 2550],
    active: 'night', range: 350, spread: 5, walk: 0.7, run: 11, way: 'graze',
  },
  // ---- monkeys
  {
    id: 'langur_nilgiri', en: 'Nilgiri Langur', ta: 'கருங்குரங்கு', sci: 'Semnopithecus johnii', group: 'monkeys', iucn: 'VU', source: 'atlas', rank: 72,
    about: 'Black with a golden-brown head. It lives only in the hills of the southern Western Ghats, in sholas and evergreen forest.',
    looks: [{ id: 'langur_nilgiri', share: 1, size: [0.8, 1.05], sit: 'langur_nilgiri_sit' }], herds: 22, size: [4, 10], likes: { [K.Shola]: 1, [K.Evergreen]: 0.9, [K.MoistForest]: 0.3, [K.Pine]: 0.2 }, alt: [500, 2550],
    active: 'day', range: 450, spread: 6, walk: 0.8, run: 7, way: 'sit',
  },
  {
    id: 'langur_tufted', en: 'Tufted Gray Langur', ta: 'ஹனுமான் குரங்கு', sci: 'Semnopithecus priam', group: 'monkeys', iucn: 'NT', source: 'atlas', rank: 34,
    about: 'Large troops live in the dry forest of Mudumalai and the Sigur plateau. Spotted deer often feed below them.',
    looks: [{ id: 'langur_tufted', share: 1, size: [0.78, 1.05], sit: 'langur_tufted_sit' }], herds: 18, size: [7, 18], likes: { [K.DryForest]: 1, [K.River]: 0.9, [K.MoistForest]: 0.4, [K.Scrub]: 0.3 }, alt: [250, 1200],
    active: 'day', range: 600, spread: 7, walk: 0.8, run: 7, way: 'sit',
  },
  {
    id: 'bonnet', en: 'Bonnet Macaque', ta: 'குரங்கு', sci: 'Macaca radiata', group: 'monkeys', iucn: 'VU', source: 'atlas', rank: 26,
    about: 'The common monkey of roadsides, temples and towns in the district, named after the cap of hair on its head.',
    looks: [{ id: 'bonnet', share: 1, size: [0.74, 1.05], sit: 'bonnet_sit' }], herds: 22, size: [7, 20], likes: { [K.DryForest]: 0.7, [K.MoistForest]: 0.7, [K.Shade]: 0.8, [K.Tea]: 0.3, [K.Town]: 0.3, [K.River]: 0.8, [K.Pine]: 0.3, [K.Gum]: 0.2 }, alt: [250, 2300],
    active: 'day', range: 600, spread: 5, walk: 0.8, run: 7, way: 'sit',
  },
  {
    id: 'liontail', en: 'Lion-tailed Macaque', ta: 'சிங்கவால் குரங்கு', sci: 'Macaca silenus', group: 'monkeys', iucn: 'EN', source: 'atlas', rank: 88,
    about: 'Lives only in the evergreen forest of the Western Ghats. In the district it has been seen a few times near Nadugani and Gudalur.',
    looks: [{ id: 'liontail', share: 1, size: [0.78, 1.05], sit: 'liontail_sit' }], herds: 2, size: [8, 14], likes: { [K.Evergreen]: 1, [K.MoistForest]: 0.7, [K.Shade]: 0.1 }, alt: [400, 1500], only: [[11.46, 76.39, 9]],
    active: 'day', range: 500, spread: 6, walk: 0.8, run: 7, way: 'sit',
  },
  // ---- reptiles
  {
    id: 'crocodile', en: 'Marsh Crocodile', ta: 'சதுப்புநில முதலை', sci: 'Crocodylus palustris', also: 'Mugger', group: 'reptiles', iucn: 'VU', source: 'atlas', rank: 70,
    about: 'Lives in the Moyar river and its pools. It warms up on the bank through the morning and slips into the water when disturbed.',
    looks: [{ id: 'crocodile', share: 1, size: [0.62, 1.05] }], herds: 9, size: [1, 3], likes: { [K.River]: 1, [K.DryForest]: 1, [K.Scrub]: 1, [K.DryGrass]: 1, [K.MoistForest]: 0.6 }, alt: [250, 1000], only: [[11.6, 76.65, 15], [11.57, 76.9, 14]],
    active: 'day', range: 260, spread: 7, walk: 0.4, run: 2.5, way: 'bask', bank: true,
  },
  {
    id: 'monitor', en: 'Common Indian Monitor', ta: 'உடும்பு', sci: 'Varanus bengalensis', also: 'Bengal Monitor', group: 'reptiles', iucn: 'NT', source: 'atlas', rank: 24,
    about: 'A large lizard of the lower forest that hunts by day and digs for eggs, insects and mice.',
    looks: [{ id: 'monitor', share: 1, size: [0.75, 1.1] }], herds: 14, size: [1, 1], likes: { [K.DryForest]: 1, [K.Scrub]: 1, [K.DryGrass]: 0.7, [K.River]: 0.8, [K.Rock]: 0.6 }, alt: [250, 1300],
    active: 'day', range: 300, spread: 3, walk: 0.4, run: 2.5, way: 'bask',
  },
  {
    id: 'python', en: 'Indian Python', ta: 'மலைப்பாம்பு', sci: 'Python molurus', also: 'Indian Rock Python', group: 'reptiles', iucn: 'NT', source: 'atlas', rank: 52,
    about: 'A heavy snake that lies in wait near water in the forests of Mudumalai and the Moyar valley.',
    looks: [{ id: 'python', share: 1, size: [0.75, 1.1] }], herds: 8, size: [1, 1], likes: { [K.DryForest]: 1, [K.River]: 1, [K.MoistForest]: 0.6, [K.Scrub]: 0.4 }, alt: [250, 1200],
    active: 'night', range: 260, spread: 3, walk: 0.25, run: 0.8, way: 'bask',
  },
  {
    id: 'kingcobra', en: 'King Cobra', ta: 'ராஜநாகம்', sci: 'Ophiophagus hannah', also: 'Western Ghats population described as O. kaalinga in 2024', group: 'reptiles', iucn: 'VU', source: 'cobra', rank: 74,
    about: 'The longest venomous snake in the world and a hunter of other snakes. It is found in the wet forests round Gudalur.',
    looks: [{ id: 'kingcobra', share: 1, size: [0.8, 1.1] }], herds: 5, size: [1, 1], likes: { [K.Evergreen]: 1, [K.MoistForest]: 1, [K.River]: 1, [K.Shade]: 0.3 }, alt: [350, 1500], only: [[11.48, 76.42, 22]],
    active: 'day', range: 400, spread: 3, walk: 0.4, run: 1.4, way: 'bask',
  },
  // ---- birds
  {
    id: 'peafowl', en: 'Indian Peafowl', ta: 'மயில்', sci: 'Pavo cristatus', group: 'birds', iucn: 'LC', source: 'atlas', rank: 36,
    about: 'The national bird of India. Common in the dry forest and scrub of Mudumalai and the Sigur plateau.',
    looks: [{ id: 'peacock', share: 0.4, size: [0.94, 1.05], who: 'peacock' }, { id: 'peahen', share: 0.6, size: [0.9, 1.04], who: 'peahen' }], herds: 26, size: [2, 6], likes: { [K.Scrub]: 1, [K.DryForest]: 1, [K.DryGrass]: 0.9, [K.Field]: 0.2 }, alt: [250, 1250],
    active: 'day', range: 450, spread: 6, walk: 0.6, run: 4, way: 'peck',
  },
  {
    id: 'junglefowl', en: 'Grey Jungle Fowl', ta: 'காட்டுக்கோழி', sci: 'Gallus sonneratii', group: 'birds', iucn: 'LC', source: 'atlas', rank: 24,
    about: 'A wild relative of the farmyard chicken, found only in India. It scratches for food along forest paths at every height.',
    looks: [{ id: 'junglefowl', share: 0.4, size: [0.94, 1.05], who: 'cock' }, { id: 'junglehen', share: 0.6, size: [0.92, 1.04], who: 'hen' }], herds: 26, size: [2, 5], likes: { [K.MoistForest]: 1, [K.DryForest]: 0.8, [K.Shola]: 0.8, [K.Evergreen]: 0.6, [K.Tea]: 0.2, [K.Pine]: 0.4, [K.Shade]: 0.6 }, alt: [250, 2450],
    active: 'day', range: 350, spread: 4, walk: 0.5, run: 4, way: 'peck',
  },
  {
    id: 'hornbill_great', en: 'Great Indian Hornbill', ta: 'மலை இருவாச்சி', sci: 'Buceros bicornis', group: 'birds', iucn: 'VU', source: 'atlas', rank: 68,
    about: 'More than a metre long, with a large yellow casque. Pairs fly between fruiting trees in the wet western forests.',
    looks: [{ id: 'hornbill_great', share: 1, size: [0.95, 1.04] }], herds: 7, size: [2, 3], likes: { [K.Evergreen]: 1, [K.MoistForest]: 0.7, [K.River]: 0.6 }, alt: [250, 1600],
    active: 'day', range: 1300, spread: 14, walk: 9, run: 13, way: 'fly', air: [38, 70],
  },
  {
    id: 'hornbill_grey', en: 'Malabar Grey Hornbill', ta: 'மலபார் இருவாயன்', sci: 'Ocyceros griseus', group: 'birds', iucn: 'VU', source: 'atlas', rank: 40,
    about: 'A small hornbill without a casque that lives only in the Western Ghats, in moist forest and shaded coffee.',
    looks: [{ id: 'hornbill_grey', share: 1, size: [0.95, 1.05] }], herds: 13, size: [2, 4], likes: { [K.MoistForest]: 1, [K.Evergreen]: 1, [K.Shade]: 0.6, [K.River]: 0.8 }, alt: [250, 1700],
    active: 'day', range: 800, spread: 10, walk: 8, run: 11, way: 'fly', air: [28, 48],
  },
  {
    id: 'serpent_eagle', en: 'Crested Serpent Eagle', ta: 'காட்டுப் பாம்புக்கழுகு', sci: 'Spilornis cheela', group: 'birds', iucn: 'LC', source: 'atlas', rank: 36,
    about: 'Circles over the forest in the late morning, calling loudly. It feeds mostly on snakes and lizards.',
    looks: [{ id: 'serpent_eagle', share: 1, size: [0.95, 1.05] }], herds: 12, size: [1, 2], likes: { ...FOREST, [K.Shade]: 0.4 }, alt: [250, 2300],
    active: 'day', range: 900, spread: 60, walk: 11, run: 14, way: 'soar', air: [90, 240],
  },
  {
    id: 'black_eagle', en: 'Black Eagle', ta: 'கருங்கழுகு', sci: 'Ictinaetus malaiensis', group: 'birds', iucn: 'LC', source: 'atlas', rank: 40,
    about: 'Glides slowly just above the treetops of hill forest, looking for birds’ nests.',
    looks: [{ id: 'black_eagle', share: 1, size: [0.95, 1.05] }], herds: 9, size: [1, 2], likes: { [K.Shola]: 1, [K.Evergreen]: 1, [K.MoistForest]: 0.7 }, alt: [500, 2500],
    active: 'day', range: 1100, spread: 60, walk: 9, run: 13, way: 'soar', air: [45, 110],
  },
  {
    id: 'vulture_rumped', en: 'White-rumped Vulture', ta: 'வெண் கழுத்து கழுகு', sci: 'Gyps bengalensis', group: 'birds', iucn: 'CR', source: 'policy', rank: 82,
    about: 'The Moyar valley holds one of the last nesting colonies of southern India. The Forest Department counted 63 of them in Mudumalai.',
    looks: [{ id: 'vulture_rumped', share: 1, size: [0.95, 1.05] }], herds: 8, size: [3, 8], likes: { [K.Scrub]: 1, [K.DryForest]: 1, [K.DryGrass]: 1, [K.River]: 1, [K.MoistForest]: 0.3 }, alt: [250, 1200], only: [[11.57, 76.74, 18]],
    active: 'day', range: 2600, spread: 90, walk: 12, run: 15, way: 'soar', air: [140, 420],
  },
  {
    id: 'vulture_long', en: 'Long-billed Vulture', ta: 'நீள் அலகு கழுகு', sci: 'Gyps indicus', also: 'Indian Vulture', group: 'birds', iucn: 'CR', source: 'policy', rank: 82,
    about: 'Nests on cliffs along the Moyar gorge. The Forest Department counted 9 in Mudumalai.',
    looks: [{ id: 'vulture_long', share: 1, size: [0.95, 1.05] }], herds: 3, size: [2, 4], likes: { [K.Scrub]: 1, [K.DryForest]: 1, [K.DryGrass]: 1, [K.River]: 1 }, alt: [250, 1200], only: [[11.57, 76.74, 18]],
    active: 'day', range: 2600, spread: 90, walk: 12, run: 15, way: 'soar', air: [140, 420],
  },
  {
    id: 'vulture_red', en: 'Red-headed Vulture', ta: 'சிவப்பு தலை கழுகு', sci: 'Sarcogyps calvus', group: 'birds', iucn: 'CR', source: 'policy', rank: 84,
    about: 'Black with a bare red head, usually seen alone or in pairs. The Forest Department counted 6 in Mudumalai.',
    looks: [{ id: 'vulture_red', share: 1, size: [0.95, 1.05] }], herds: 4, size: [1, 2], likes: { [K.Scrub]: 1, [K.DryForest]: 1, [K.DryGrass]: 1, [K.River]: 1 }, alt: [250, 1200], only: [[11.57, 76.74, 18]],
    active: 'day', range: 2600, spread: 80, walk: 12, run: 15, way: 'soar', air: [120, 360],
  },
];

/** Recorded in the Nilgiris but without a model good enough to show, and records that could not be confirmed. */
export const NOT_SHOWN = 'Not shown: Gray Slender Loris (தேவாங்கு) and Indian Giant Flying Squirrel (இந்திய பறக்கும் அணில்), which live here but have no suitable 3D model; rodents, bats, small birds, frogs and insects; and the Honey Badger, for which no record from the Nilgiris was found.';

export const byId = new Map(SPECIES.map((s) => [s.id, s]));
