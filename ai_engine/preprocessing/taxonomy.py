"""Species names -> a canonical key and a taxonomic group, so a file that says "wild boar" or "Asian elephant"
finds the right reference statistics.

    canonical("Wild boar")        -> "Sus scrofa"
    canonical("Elephas maximus")  -> "Elephas maximus"
    group("Asian elephant")       -> "Elephantidae"     (African elephants in training stand in for it)

Names that are not in the table are kept as given (trimmed), and their group is the genus's group when the genus
is listed, else None. Nothing here changes the species value shown in results; it only picks statistics.
"""
from __future__ import annotations

import re

# scientific name -> (taxonomic group, common names)
SPECIES: dict[str, tuple[str, tuple[str, ...]]] = {
    # elephants
    "Loxodonta africana": ("Elephantidae", ("african elephant", "african savanna elephant", "african bush elephant",
                                            "savanna elephant", "savannah elephant")),
    "Loxodonta cyclotis": ("Elephantidae", ("african forest elephant", "forest elephant")),
    "Elephas maximus": ("Elephantidae", ("asian elephant", "asiatic elephant", "indian elephant", "elephant")),
    # pigs
    "Sus scrofa": ("Suidae", ("wild boar", "wild pig", "feral pig", "feral hog", "wild hog", "boar", "indian boar",
                              "eurasian wild pig", "wild pig/boar")),
    "Phacochoerus africanus": ("Suidae", ("common warthog", "warthog")),
    # deer
    "Odocoileus virginianus": ("Cervidae", ("white-tailed deer", "whitetail deer", "white tailed deer")),
    "Odocoileus hemionus": ("Cervidae", ("mule deer", "black-tailed deer")),
    "Cervus elaphus": ("Cervidae", ("red deer", "elk", "wapiti")),
    "Cervus canadensis": ("Cervidae", ("elk", "wapiti")),
    "Alces alces": ("Cervidae", ("moose", "eurasian elk")),
    "Rangifer tarandus": ("Cervidae", ("reindeer", "caribou")),
    "Capreolus capreolus": ("Cervidae", ("roe deer", "european roe deer")),
    "Dama dama": ("Cervidae", ("fallow deer",)),
    "Rusa unicolor": ("Cervidae", ("sambar", "sambar deer", "sambhar")),
    "Axis axis": ("Cervidae", ("chital", "spotted deer", "axis deer", "cheetal")),
    "Muntiacus muntjak": ("Cervidae", ("barking deer", "indian muntjac", "muntjac", "red muntjac")),
    "Rucervus duvaucelii": ("Cervidae", ("barasingha", "swamp deer")),
    # bovids
    "Syncerus caffer": ("Bovidae", ("african buffalo", "cape buffalo", "buffalo")),
    "Connochaetes taurinus": ("Bovidae", ("wildebeest", "blue wildebeest", "white-bearded wildebeest", "gnu")),
    "Bos gaurus": ("Bovidae", ("gaur", "indian bison", "indian gaur")),
    "Bos taurus": ("Bovidae", ("cattle", "cow", "domestic cattle")),
    "Bubalus bubalis": ("Bovidae", ("water buffalo", "wild water buffalo")),
    "Boselaphus tragocamelus": ("Bovidae", ("nilgai", "blue bull")),
    "Nilgiritragus hylocrius": ("Bovidae", ("nilgiri tahr", "tahr")),
    "Antilope cervicapra": ("Bovidae", ("blackbuck",)),
    "Ovis canadensis": ("Bovidae", ("bighorn sheep",)),
    "Antilocapra americana": ("Antilocapridae", ("pronghorn",)),
    # horses, tapirs
    "Equus ferus": ("Equidae", ("feral horse", "wild horse", "horse")),
    "Equus quagga": ("Equidae", ("plains zebra", "zebra")),
    "Tapirus terrestris": ("Tapiridae", ("lowland tapir", "south american tapir", "tapir")),
    # dogs
    "Canis lupus": ("Canidae", ("grey wolf", "gray wolf", "wolf")),
    "Canis latrans": ("Canidae", ("coyote",)),
    "Canis mesomelas": ("Canidae", ("black-backed jackal",)),
    "Canis aureus": ("Canidae", ("golden jackal", "jackal")),
    "Cuon alpinus": ("Canidae", ("dhole", "asiatic wild dog", "indian wild dog", "red dog")),
    # cats
    "Panthera onca": ("Felidae", ("jaguar",)),
    "Puma concolor": ("Felidae", ("cougar", "puma", "mountain lion")),
    "Panthera tigris": ("Felidae", ("tiger", "bengal tiger")),
    "Panthera pardus": ("Felidae", ("leopard", "indian leopard")),
    "Panthera leo": ("Felidae", ("lion",)),
    "Acinonyx jubatus": ("Felidae", ("cheetah",)),
    # bears
    "Ursus americanus": ("Ursidae", ("american black bear", "black bear")),
    "Ursus arctos": ("Ursidae", ("brown bear", "grizzly bear")),
    "Melursus ursinus": ("Ursidae", ("sloth bear",)),
}
GENUS_GROUP = {sci.split()[0].lower(): grp for sci, (grp, _) in SPECIES.items()}
_BY_NAME: dict[str, str] = {}
for _sci, (_grp, _commons) in SPECIES.items():
    _BY_NAME.setdefault(_sci.lower(), _sci)
    for _c in _commons:
        _BY_NAME.setdefault(_c, _sci)          # first listing wins ("elk" -> Cervus elaphus, Movebank's usage)


def _key(name: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[_]+", " ", str(name))).strip().lower()


def canonical(name) -> str:
    """Scientific name for a known common/scientific name; otherwise the trimmed input (subspecies trimmed)."""
    if name is None:
        return "unknown"
    k = _key(name)
    if k in _BY_NAME:
        return _BY_NAME[k]
    parts = k.split()
    if len(parts) >= 3 and " ".join(parts[:2]) in _BY_NAME:      # "Rangifer tarandus caribou" -> "Rangifer tarandus"
        return _BY_NAME[" ".join(parts[:2])]
    return str(name).strip() or "unknown"


def group(name) -> str | None:
    """Taxonomic family used as a fallback reference, e.g. 'Cervidae'; None if unknown."""
    sci = canonical(name)
    if sci in SPECIES:
        return SPECIES[sci][0]
    genus = _key(sci).split(" ")[0] if sci else ""
    return GENUS_GROUP.get(genus)
