"""Public GPS tracking datasets from the Movebank Data Repository used by the multi-dataset model.

Generated from the repository records (title, DOI, licence, citation) and the verified downloads (byte size
and SHA-256 of every file). Only CC0 1.0 and CC BY 4.0 datasets are listed; CC BY 4.0 requires the citation.
Files go to data/raw/movebank_extra/<dir>/ (gitignored); ai_engine.datasets.fetch downloads and verifies them.
"""

MOVEBANK_EXTRA = {
    'black_bears_connecticut': {
        "title": "Data from: Study \"American black bear movement ecology in Connecticut\"",
        "doi": "doi:10.5441/001/1.706",
        "licence": "Attribution 4.0 International",
        "species": "Ursus americanus",
        "citation": "Data from: Study \"American black bear movement ecology in Connecticut\". Movebank Data Repository. https://doi.org/10.5441/001/1.706",
        "dir_name": "movebank_1_706",
        "median_fix_interval_min": 60.0,
        "files": [
                {
                        "name": "American black bear movement ecology in Connecticut.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/9ccaea48-fe76-4bda-bcbb-dcdb59c1d5e1/content",
                        "bytes": 24442790,
                        "sha256": "f3f06fcc89b3f06bd4a85bab31ea97438f1914eae1ef98ef47797be5363e31c0"
                },
                {
                        "name": "American black bear movement ecology in Connecticut-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/1ae94508-b8f0-42da-a408-1501a6e3d135/content",
                        "bytes": 4964,
                        "sha256": "9ab50aeaddc9808ab8aa69ed6b0632ae1f42557d0725788ed4d7b277441de098"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/23a9bb21-981a-4c5a-8d5c-660e0649bc4e/content",
                        "bytes": 16680,
                        "sha256": "d99ee2e63f564c9008000282fe02fab1a52e91a2ed4075b23d29ca254615bf2e"
                }
        ]
    },
    'buffalo_kruger': {
        "title": "Data from: Nonparameteric kernel methods for constructing home ranges and utilization distributions",
        "doi": "doi:10.5441/001/1.j900f88t",
        "licence": "CC0 1.0 Universal",
        "species": "Syncerus caffer",
        "citation": "Getz WM, Fortmann-Roe S, Cross PC, Lyons AJ, Ryan SJ, Wilmers CC (2007) LoCoH: Nonparameteric kernel methods for constructing home ranges and utilization distributions. PLoS ONE 2(2): e207. doi:10.1371/journal.pone.0000207",
        "dir_name": "movebank_1_j900f88t",
        "median_fix_interval_min": 60.0,
        "files": [
                {
                        "name": "Kruger African Buffalo, GPS tracking, South Africa-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/a76fcaed-4659-4caf-949b-1bb7e74d4cde/content",
                        "bytes": 1982,
                        "sha256": "60d945bb940df33e030036a9e15ebaee08864106235bb06fa130c5611e14bdc6"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/649b9759-1075-4bc3-9dfc-5d5ca55a61d8/content",
                        "bytes": 11038,
                        "sha256": "5125945901cee60da454ad931b11203dbe75c9102cdbb4cc8a26e270e07fa23d"
                },
                {
                        "name": "Kruger African Buffalo, GPS tracking, South Africa.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/fc11a6f1-66ff-4166-a57e-515334975223/content",
                        "bytes": 4026675,
                        "sha256": "ce34adeb5c1aa1f8df5f028dd6e3dcb1a3c1a35e50f0dae6bd39e848514c7da2"
                }
        ]
    },
    'cougars_coyotes_utah_idaho': {
        "title": "Data from: Uncovering behavioural states from animal activity and site fidelity patterns",
        "doi": "doi:10.5441/001/1.7d8301h2",
        "licence": "CC0 1.0 Universal",
        "species": "Canis latrans, Puma concolor",
        "citation": "Mahoney PJ, Young JK (2016) Uncovering behavioural states from animal activity and site fidelity patterns. Methods in Ecology and Evolution 8(2): 174–183. doi:10.1111/2041-210X.12658",
        "dir_name": "movebank_1_7d8301h2",
        "median_fix_interval_min": 5.0,
        "files": [
                {
                        "name": "Site fidelity in cougars and coyotes, Utah_Idaho USA (data from Mahoney et al. 2016)-gps.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/d1689ecc-218f-44fc-9644-d827d8f002a5/content",
                        "bytes": 42472188,
                        "sha256": "cc8cef0587d8d6648cf5a59bcd2a8161731b3392d19333632c27b967e68c8b63"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/a7bd3d28-6136-46e9-9b64-0d8aa7bd6fad/content",
                        "bytes": 11787,
                        "sha256": "7fa104f42cf0548a31abfdb346f42ee53f2cdcca0a49c4a921f2e9a2c4d25352"
                },
                {
                        "name": "Site fidelity in cougars and coyotes, Utah_Idaho USA (data from Mahoney et al. 2016)-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/70c063e0-f82b-48ba-81cd-762cffbd98b8/content",
                        "bytes": 4545,
                        "sha256": "ce372f40d8209e76708c31a47824b88b686c4abeb70b36118470b098e686cea3"
                }
        ]
    },
    'cougars_utah': {
        "title": "Study \"GPS tracking of cougars in Utah by UDWR (2019-2020)\"",
        "doi": "doi:10.5441/001/1.712",
        "licence": "CC0 1.0 Universal",
        "species": "Puma concolor",
        "citation": "Study \"GPS tracking of cougars in Utah by UDWR (2019-2020)\". Movebank Data Repository. https://doi.org/10.5441/001/1.712",
        "dir_name": "movebank_1_712",
        "median_fix_interval_min": 120.0,
        "files": [
                {
                        "name": "GPS tracking of cougars in Utah by UDWR (2019-2020).csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/704656c2-04c9-4199-a6fe-1bdc318cf84d/content",
                        "bytes": 7776803,
                        "sha256": "626ea5862732916dcd931498e8aa700b4a51b462f2802015eb8eee40718a3a2a"
                },
                {
                        "name": "GPS tracking of cougars in Utah by UDWR (2019-2020)-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/59518a47-7426-4023-9904-891e407f0126/content",
                        "bytes": 12257,
                        "sha256": "6fb2b7ed0a0684c742f482bfd633b6adf4b551851b3f4de4867c830eaea0e231"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/2b51ed42-dc47-48f7-a45b-f8dfb5d0a5c5/content",
                        "bytes": 16109,
                        "sha256": "5e81efbc13e244751aecc503a11afebb956fbe1245f4d64d829dea93ee4f7e8d"
                }
        ]
    },
    'elephants_kenya_ste': {
        "title": "Data from: Elliptical Time-Density model to estimate wildlife utilization distributions",
        "doi": "doi:10.5441/001/1.f321pf80",
        "licence": "CC0 1.0 Universal",
        "species": "Loxodonta africana",
        "citation": "Wall J, Wittemyer G, LeMay V, Douglas-Hamilton I, Klinkenberg B (2014) Elliptical Time-Density model to estimate wildlife utilization distributions: Methods in Ecology and Evolution. doi:10.1111/2041-210X.12218",
        "dir_name": "movebank_1_f321pf80",
        "median_fix_interval_min": 60.0,
        "files": [
                {
                        "name": "Elliptical Time-Density Model (Wall et al. 2014) African Elephant Dataset (Source-Save the Elephants).csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/77e38af2-b5fc-4c10-9e6d-f36b2adf9ea9/content",
                        "bytes": 7217101,
                        "sha256": "5c3452b70bd8a9722589621d81a3bac74645a2dba4d2598af8aa42c486a908f8"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/f4adba2a-e2a8-4879-a30d-52d64b5d189d/content",
                        "bytes": 9403,
                        "sha256": "8458e8924a24bc58c42a503bf4625b74a19f2c31175ee4865d4d4cbd8575cbc6"
                },
                {
                        "name": "Elliptical Time-Density Model (Wall et al. 2014) African Elephant Dataset (Source-Save the Elephants)-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/368b24a0-6046-4005-be0c-5a0fa7a24fe3/content",
                        "bytes": 306,
                        "sha256": "c8af79305083d8c982437f6a31fd0e811490f33fbda33793a2dd62fce509b767"
                }
        ]
    },
    'elk_banff': {
        "title": "Data from: A multi-scale test of the forage maturation hypothesis in a partially migratory ungulate population",
        "doi": "doi:10.5441/001/1.k8s2g5v7",
        "licence": "CC0 1.0 Universal",
        "species": "Cervus elaphus",
        "citation": "Hebblewhite M, Merrill EH, McDermid G (2008) A multi-scale test of the forage maturation hypothesis in a partially migratory ungulate population. Ecological Monographs 78(2):141-166. doi:10.1890/06-1708.1",
        "dir_name": "movebank_1_k8s2g5v7",
        "median_fix_interval_min": 60.0,
        "files": [
                {
                        "name": "Ya Ha Tinda elk project, Banff National Park (data from Hebblewhite et al. 2008)-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/774c3d60-731d-423e-bb9a-19974986350e/content",
                        "bytes": 9248,
                        "sha256": "89479318be1366e2da4b8a8fede07e59c9e52663972b695845ff6e18417e94ba"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/dd32f74e-1e84-46ce-bba9-b8404e8eae3e/content",
                        "bytes": 11903,
                        "sha256": "5547d1a070a5998ba4f6ce4d43c7bb243b4ba006e88ab536659393230eff9c20"
                },
                {
                        "name": "Ya Ha Tinda elk project, Banff National Park (data from Hebblewhite et al. 2008)-gps.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/52fb885d-9c52-4036-92f8-9b4638a3cb97/content",
                        "bytes": 31862377,
                        "sha256": "f48d842dae1cdf3dcb72a02371eb4df5e788209b0ccaef2125f7676641b7e666"
                }
        ]
    },
    'feral_horses_wyoming': {
        "title": "Data from: Study \"Feral horse (Equus ferus caballus), Wyoming/Colorado, USA\"",
        "doi": "doi:10.5441/001/1.4q2t4fn8",
        "licence": "CC0 1.0 Universal",
        "species": "Equus ferus",
        "citation": "Hennig JD, Scasta JD, Pratt AC, Wanner CP, Beck JL. 2022. Habitat selection and space use overlap between feral horses, pronghorn, and greater sage-grouse in cold arid steppe. J Wildlife Manage. e22329. doi:10.1002/jwmg.22329",
        "dir_name": "movebank_1_4q2t4fn8",
        "median_fix_interval_min": 240.0,
        "files": [
                {
                        "name": "Feral horse (Equus ferus caballus) Wyoming_Colorado USA-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/08b96bf3-7cfc-44ed-8510-c0fd6dc25165/content",
                        "bytes": 4148,
                        "sha256": "1f3bf085d2a9cd2bb85fcd830962a33fcedabd6463bfa22482e683f86a1560f5"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/d8474aea-9781-4d71-b8ca-d1e439688cee/content",
                        "bytes": 12903,
                        "sha256": "317a34c7e26cacd3d809571ce2af2a523d602e18a2ed0f576c396061eb52ec43"
                },
                {
                        "name": "Feral horse (Equus ferus caballus) Wyoming_Colorado USA.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/f4cfde2b-3538-408f-be9e-3e7b437ef0c5/content",
                        "bytes": 13867087,
                        "sha256": "5dafe20010c70859d3663ccee0474714414f19ad64156cbc98bb9eccd16d3822"
                }
        ]
    },
    'jackals_etosha': {
        "title": "Data from: Resource-driven encounters among consumers and implications for the spread of infectious disease",
        "doi": "doi:10.5441/001/1.n1r7ds5r",
        "licence": "CC0 1.0 Universal",
        "species": "Canis mesomelas",
        "citation": "Borchering RK, Bellan SE, Flynn JM, Pulliam JRC, McKinley SA (2017) Resource-driven encounters among consumers and implications for the spread of infectious disease. Journal of the Royal Society Interface 14(135):20170555. doi:10.1098/rsif.2017.0555",
        "dir_name": "movebank_1_n1r7ds5r",
        "median_fix_interval_min": 60.0,
        "files": [
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/c89c506b-3813-4c5a-a211-721967c8b6b0/content",
                        "bytes": 14000,
                        "sha256": "79c7c58de0165df509193439f251561eadd9c6387a327b669ceb36a891255a10"
                },
                {
                        "name": "Black-backed jackal, Etosha National Park, Namibia.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/751e4679-3e89-45cb-9627-cbd812adfc85/content",
                        "bytes": 19835832,
                        "sha256": "ee11f290112b68038601aa87e225fd709e5d3c4be8ba2f14b6977f715ff9c47b"
                },
                {
                        "name": "Black-backed jackal, Etosha National Park, Namibia-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/cf01d9c2-e9a4-4921-95c6-a12690ed1624/content",
                        "bytes": 4848,
                        "sha256": "c36072ef5a39570ced42752da7b7901cce3db981745a47c4fe181425831f4cb8"
                }
        ]
    },
    'jaguars_pantanal': {
        "title": "Data from: Jaguar movement database—a GPS-based movement dataset of an apex predator in the Neotropics",
        "doi": "doi:10.5441/001/1.3c4fv0m4",
        "licence": "CC0 1.0 Universal",
        "species": "Panthera onca",
        "citation": "Morato RG Thompson JJ, Paviolo A, De la Torre JA, Lima F, McBride Jr RT, De Paula RC, Cullen Jr L, Silveira L, Kantek DLZ, et al. 2018. Jaguar movement database: a GPS-based movement dataset of an apex predator in the Neotropics. Ecology. 99(7):1691. doi:10.1002/ecy.2379",
        "dir_name": "movebank_1_3c4fv0m4",
        "median_fix_interval_min": 60.0,
        "files": [
                {
                        "name": "Movement ecology of the jaguar in the largest floodplain of the world the Brazilian Pantanal-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/36c08be6-c879-4655-aebc-f9eafc4df17c/content",
                        "bytes": 2656,
                        "sha256": "09f5351c0ad55c2eb6533a0b87492667a20dd8a149c799550da2cd166f38a25a"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/b36b2921-e4f3-48c8-96f7-54a2e9a69eb8/content",
                        "bytes": 16573,
                        "sha256": "0066ff9ece10e2079eb220894366faec6231946bc69dbd7d9ce1039588973476"
                },
                {
                        "name": "Movement ecology of the jaguar in the largest floodplain of the world the Brazilian Pantanal.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/6e6e50c2-5ca9-4092-af15-d3bf967dd8e5/content",
                        "bytes": 8538558,
                        "sha256": "41c5d3eca9cc91553ec6818d9557c22039083583e8aa7e9e5e3d1836397659d8"
                }
        ]
    },
    'moose_wyoming': {
        "title": "Data from: Study \"Wyoming Bighorn Mountain Moose\" [part]",
        "doi": "doi:10.5441/001/1.714",
        "licence": "CC0 1.0 Universal",
        "species": "Alces alces",
        "citation": "Data from: Study \"Wyoming Bighorn Mountain Moose\" [part]. Movebank Data Repository. https://doi.org/10.5441/001/1.714",
        "dir_name": "movebank_1_714",
        "median_fix_interval_min": 120.0,
        "files": [
                {
                        "name": "Wyoming Bighorn Mountain Moose_part.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/0e310385-b9cd-46e7-9c8c-ca394ecb1ef6/content",
                        "bytes": 7967385,
                        "sha256": "fef985764e47bdd03faeb78fc907c24df2dd1a943ebf8d405c9e6ac6d7a8caaa"
                },
                {
                        "name": "Wyoming Bighorn Mountain Moose_part-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/40cbc236-3117-447a-b8d0-dcf348450e4c/content",
                        "bytes": 3869,
                        "sha256": "f81fdc386d70568efd680e20a9c6ea1b0e5ededcab2843040cc861e457f2bdc3"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/73890dba-33d3-446a-a6b3-5fe05889d48c/content",
                        "bytes": 19461,
                        "sha256": "031db05555eebe8488040a28196c8044edfcdf20c34cb180aab05ba6637659e4"
                }
        ]
    },
    'mule_deer_wyoming': {
        "title": "Data from: Study \"Wyoming Sublette Mule Deer (2018-2020)\"",
        "doi": "doi:10.5441/001/1.708",
        "licence": "CC0 1.0 Universal",
        "species": "Odocoileus hemionus",
        "citation": "Data from: Study \"Wyoming Sublette Mule Deer (2018-2020)\". Movebank Data Repository. https://doi.org/10.5441/001/1.708",
        "dir_name": "movebank_1_708",
        "median_fix_interval_min": 120.0,
        "files": [
                {
                        "name": "Wyoming Sublette Mule Deer (2018-2020).csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/de7b956a-f5b6-4727-a2cc-a119a1217a68/content",
                        "bytes": 134497843,
                        "sha256": "4dbed25db77c4da9eea328ff8f41725d1cced1c4a8ee87227f537a7217eafd4e"
                },
                {
                        "name": "Wyoming Sublette Mule Deer (2018-2020)-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/b7d477e8-bf33-4cd0-9f49-c9617a99b2f3/content",
                        "bytes": 13150,
                        "sha256": "84eb3131c847c03f48b790e0388f4408cbc0a26f6852f5346d579bdd35fffff2"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/a3d98327-2069-4e1d-9d0c-c8d4f500afa4/content",
                        "bytes": 15536,
                        "sha256": "6700e5d9ed86b2fcbeb1a229f633baa5870698fdc85f511d0615966474d411e4"
                }
        ]
    },
    'pronghorn_wyoming': {
        "title": "Data from: Study \"Pronghorn (Antilocapra americana), Wyoming/Colorado, USA\"",
        "doi": "doi:10.5441/001/1.74pf3n2p",
        "licence": "CC0 1.0 Universal",
        "species": "Antilocapra americana",
        "citation": "Hennig JD, Scasta JD, Pratt AC, Wanner CP, Beck JL. 2022. Habitat selection and space use overlap between feral horses, pronghorn, and greater sage-grouse in cold arid steppe. J Wildlife Manage. e22329. doi:10.1002/jwmg.22329",
        "dir_name": "movebank_1_74pf3n2p",
        "median_fix_interval_min": 240.0,
        "files": [
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/a47b6b2a-4b77-4c32-9d23-2acf72e1ceb7/content",
                        "bytes": 14159,
                        "sha256": "86406f46d7f0d1377f58403987ab780dcf2d6a503862f32978ca70296bef75bf"
                },
                {
                        "name": "Pronghorn (Antilocapra americana) Wyoming_Colorado USA.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/17ee83f6-d3ec-4030-94fb-e7cdbfeabc1d/content",
                        "bytes": 16689348,
                        "sha256": "a8d85fa5e328fb173aa4632c0e068870f5cecac1b805a43461dfac88d7866c32"
                },
                {
                        "name": "Pronghorn (Antilocapra americana) Wyoming_Colorado USA-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/8d182f67-c36d-4a21-bdea-7ad112020d64/content",
                        "bytes": 5506,
                        "sha256": "11e3a3a983911698f294ae04dd022df44590337715922cbc9dcdeb671711532d"
                }
        ]
    },
    'reindeer_iceland': {
        "title": "Data from: Study \"Reindeer movement in East Iceland\"",
        "doi": "doi:10.5441/001/1.vp4cf4qg",
        "licence": "CC0 1.0 Universal",
        "species": "Rangifer tarandus, Rangifer tarandus",
        "citation": "Þórisson SG, Ágústsdóttir K. 2014. Snæfellshjörð: Áhrif náttúru og manna á líf Snæfellshjarðar í ljósi vöktunar síðustu áratugi og staðsetninga hreinkúa með GPS-hálskraga 2009-2011 [Snæfells herd: Impact of climate and human activities on the Snæfells herd based on the 2009-2011 monitoring of reindeer with GPS collars]. Egilsstaðir (Iceland): Náttúrustofa Austurlands [East Iceland Nature Research Centre]. doi:10.5441/001/1.vp4cf4qg/3",
        "dir_name": "movebank_1_vp4cf4qg",
        "median_fix_interval_min": 180.0,
        "files": [
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/58b57ec9-6c32-4ee9-bc2a-4a0c48317874/content",
                        "bytes": 12796,
                        "sha256": "7ad49517971015b3836db1ae856fab8280bd66f92a8121c00f14686d7f9fb9bf"
                },
                {
                        "name": "Reindeer movement in East Iceland-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/51c48038-7293-4694-822d-5b09c855db73/content",
                        "bytes": 1497,
                        "sha256": "1e9627c03af11625b1fdce1304ebc325cd235a376e5281e2c4991c48553b3413"
                },
                {
                        "name": "Reindeer movement in East Iceland.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/36755066-0b85-4862-823b-246d0c1f61ad/content",
                        "bytes": 3180228,
                        "sha256": "4b2ce80b2e1b520e2de8e9974ea2563cf405bf201fbde88df628e4f82860917a"
                }
        ]
    },
    'tapirs_brazil': {
        "title": "Data from: Study \"Lowland tapirs, Tapirus terrestris, in Southern Brazil\"",
        "doi": "doi:10.5441/001/1.03ck4s52",
        "licence": "CC0 1.0 Universal",
        "species": "Tapirus terrestris",
        "citation": "Medici EP, Mezzini S, Fleming CH, Calabrese JM, Noonan MJ. 2022. Movement ecology of vulnerable lowland tapirs between areas of varying human disturbance. Move Ecol. 10:14. doi:10.1186/s40462-022-00313-w",
        "dir_name": "movebank_1_03ck4s52",
        "median_fix_interval_min": 60.0,
        "files": [
                {
                        "name": "Lowland tapirs Tapirus terrestris in Southern Brazil-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/996de5fc-952f-4be0-87d3-d488550673d6/content",
                        "bytes": 11764,
                        "sha256": "cf3ad59de71fc66d107ec9fd1b74cb4542a4969eded2f30c970b72f27313cf7e"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/c948ac0a-994b-4cf5-925d-29e7dbe0fa2e/content",
                        "bytes": 16529,
                        "sha256": "e2208f6308021dcbd204728dc6726c0c6aa5f3b99c3c737bd2e65f655ea5c568"
                },
                {
                        "name": "Lowland tapirs Tapirus terrestris in Southern Brazil-gps.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/c4f2506f-1929-494f-b0c9-081eae80fc35/content",
                        "bytes": 52189597,
                        "sha256": "22c25f318c723f59da2e28ad3bd811a49eb12025254e0da573662884321b9e3d"
                }
        ]
    },
    'whitetail_deer_florida': {
        "title": "Data from: Influence of visual perception on movement decisions by an ungulate prey species",
        "doi": "doi:10.5441/001/1.293",
        "licence": "CC0 1.0 Universal",
        "species": "Odocoileus virginianus",
        "citation": "Newman BA, Dyal JR, Miller KV, Cherry MJ, D'Angelo GJ. 2023. Influence of visual perception on movement decisions by an ungulate prey species. Biol Open. 12(10):bio059932. https://doi.org/10.1242/bio.059932",
        "dir_name": "movebank_1_293",
        "median_fix_interval_min": 10.0,
        "files": [
                {
                        "name": "White-tailed Deer Movement Florida.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/5e4c8652-4c29-4502-b837-b7a11c64ae0b/content",
                        "bytes": 6809097,
                        "sha256": "98a6d8eb8a01e89e328aa96b3505de7b18a68c66905c89e99c3135bbc579bacd"
                },
                {
                        "name": "White-tailed Deer Movement Florida-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/01b1fb28-8c3c-43f9-b61d-a05ba4c9ddca/content",
                        "bytes": 3154,
                        "sha256": "6f2171819849ed68a859511280589f93e006f95ea9869463925b4fa6409a37f5"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/1066b888-6b7f-4c82-b896-24e6c83647a5/content",
                        "bytes": 14967,
                        "sha256": "f5bd10618580a709989ca8f8bcb8e313748e5d478fe4b7af369f87ce89fbdeba"
                }
        ]
    },
    'whitetail_deer_virginia': {
        "title": "Data from: Study \"GPS tracking of white-tailed deer in western Virginia\"",
        "doi": "doi:10.5441/001/1.718",
        "licence": "CC0 1.0 Universal",
        "species": "Odocoileus virginianus",
        "citation": "Data from: Study \"GPS tracking of white-tailed deer in western Virginia\". Movebank Data Repository. https://doi.org/10.5441/001/1.718",
        "dir_name": "movebank_1_718",
        "median_fix_interval_min": 60.0,
        "files": [
                {
                        "name": "GPS tracking of white-tailed deer in western Virginia.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/adc045b4-de87-4e0c-990f-4f74a2445b8c/content",
                        "bytes": 92244241,
                        "sha256": "7dd8626be05b1e1c15be478485ba89007026100db7d9f1785d4eb45c3b667107"
                },
                {
                        "name": "GPS tracking of white-tailed deer in western Virginia-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/91fbd70c-6897-47c9-aa0a-f225947b16d9/content",
                        "bytes": 5243,
                        "sha256": "7745f1a79d743e5abf24000a9d3626fb6bb97a796e582e1f6053e2cb9ad958ba"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/884fe0b1-fb9e-4eac-959c-51693bb5b6e2/content",
                        "bytes": 15274,
                        "sha256": "aec80485fbe4c8bba48755a7b5effad5408d568c1f060a9da9210b479a3db414"
                }
        ]
    },
    'wild_pigs_florida': {
        "title": "Data from: Study \"GPS tracking of wild pigs in southern Florida (2019-2021)\"",
        "doi": "doi:10.5441/001/1.719",
        "licence": "CC0 1.0 Universal",
        "species": "Sus scrofa",
        "citation": "Data from: Study \"GPS tracking of wild pigs in southern Florida (2019-2021)\". Movebank Data Repository. https://doi.org/10.5441/001/1.719",
        "dir_name": "movebank_1_719",
        "median_fix_interval_min": 30.0,
        "files": [
                {
                        "name": "GPS tracking of wild pigs in southern Florida (2019-2021).csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/42323c7f-e101-4d2e-9544-0179d9db121c/content",
                        "bytes": 12107941,
                        "sha256": "0b6c901c4f74495dd6ceb55473f461e47179a3d35f16f515900324e6598d2ce3"
                },
                {
                        "name": "GPS tracking of wild pigs in southern Florida (2019-2021)-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/23df009a-3988-4f1e-8ce4-aece8af887c6/content",
                        "bytes": 3071,
                        "sha256": "664b1f6fed131b2a85993152369e20a96fc9e57a059a8880925b5ce292765d6f"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/f38b372d-33d4-4ca5-a6ca-55d54f18cfdf/content",
                        "bytes": 16414,
                        "sha256": "35b1a1f3ade5c8754c5918b9e9d1ae138267a5864fb3819b6aa6630ad4b9345b"
                }
        ]
    },
    'wild_pigs_oklahoma': {
        "title": "Data from: Study \"Wild Pig/Boar GPS Study on Rangeland-Sus scrofa-Oklahoma\" [part]",
        "doi": "doi:10.5441/001/1.672",
        "licence": "CC0 1.0 Universal",
        "species": "Sus scrofa",
        "citation": "Data from: Study \"Wild Pig/Boar GPS Study on Rangeland-Sus scrofa-Oklahoma\" [part]. Movebank Data Repository. https://doi.org/10.5441/001/1.672",
        "dir_name": "movebank_1_672",
        "median_fix_interval_min": 60.0,
        "files": [
                {
                        "name": "Wild Pig_Boar GPS Study on Rangeland-Sus scrofa-Oklahoma_part.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/6daf2bd5-00c9-4e61-995a-de7f815acfea/content",
                        "bytes": 8597658,
                        "sha256": "85e99000f8cbe5b0401d37858c973fdb97823f19043f90ffce649c80a4ecf03e"
                },
                {
                        "name": "Wild Pig_Boar GPS Study on Rangeland-Sus scrofa-Oklahoma_part-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/03f5d8ec-f48a-4503-bd24-efc16dbd741c/content",
                        "bytes": 5285,
                        "sha256": "9e728bd2c38569a61d143c82a8d581c200799cb5b24affc70a15884286bc16dc"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/f153d489-0fda-4ee6-83e7-332a2cb87210/content",
                        "bytes": 20213,
                        "sha256": "ea926bb5ace9f2952c1d79622d909fa4e917d5ce046eebbf8052ad61be922c02"
                }
        ]
    },
    'wild_pigs_south_carolina': {
        "title": "Data from: Invasive wild pig movement and space use in a mixed-use forest landscape, South Carolina",
        "doi": "doi:10.5441/001/1.667",
        "licence": "CC0 1.0 Universal",
        "species": "Sus scrofa",
        "citation": "Data from: Invasive wild pig movement and space use in a mixed-use forest landscape, South Carolina. Movebank Data Repository. https://doi.org/10.5441/001/1.667",
        "dir_name": "movebank_1_667",
        "median_fix_interval_min": 61.0,
        "files": [
                {
                        "name": "Wild pigs in Clemson Experimental Forest (South Carolina USA).csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/65c227e5-2315-4780-a7f6-74b194516818/content",
                        "bytes": 2505631,
                        "sha256": "2e19e6bdd60a74409af4948a3ff4b584452869d2bd07242074684b33ce0786df"
                },
                {
                        "name": "Wild pigs in Clemson Experimental Forest (South Carolina USA)-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/90ca2b93-72f1-439b-9a16-f409f6728876/content",
                        "bytes": 6560,
                        "sha256": "ed33a6198f7fe33ecb35ebf2b13e9364f21cacff52c4f3c5d5e6e4cb0131a1e0"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/5c494a1e-a922-4174-8851-d8af2a6525b4/content",
                        "bytes": 20832,
                        "sha256": "15f459a973eca3a6cd7bd27eced4a32f59188ba47c8beeea3a314bff898139f6"
                }
        ]
    },
    'wildebeest_kenya': {
        "title": "Data from: Comparison of movement strategies of three populations of white-bearded wildebeest",
        "doi": "doi:10.5441/001/1.h0t27719",
        "licence": "CC0 1.0 Universal",
        "species": "Connochaetes taurinus",
        "citation": "Stabach JA, Hughey LF, Crego RD, Fleming CH, Hopcraft JGC, Leimgruber P, Morrison TA, Ogutu JO, Reid RS, Worden JS, Boone RB. 2022. Increasing anthropogenic disturbance restricts wildebeest movement across East African grazing systems. Front Ecol Evol. doi:10.3389/fevo.2022.846171",
        "dir_name": "movebank_1_h0t27719",
        "median_fix_interval_min": 60.0,
        "files": [
                {
                        "name": "White-bearded wildebeest in Kenya-gps.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/1ff949f2-3df4-45fb-ac16-bbf1ddf32108/content",
                        "bytes": 49178444,
                        "sha256": "f323e3224298151dcb6d8570f00d518bc7d3a7934599c2b8c844f7b444604757"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/e0281ca4-c3da-4571-a499-de967f151c1a/content",
                        "bytes": 13782,
                        "sha256": "c9ef3569f8e689a7fb39567a9d055ad13af6221e6610db57530b3f16c9574b3a"
                },
                {
                        "name": "White-bearded wildebeest in Kenya-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/62a3e43e-faa8-4e8e-83b5-93c6204bdc45/content",
                        "bytes": 9770,
                        "sha256": "d50a08560975859aa1c137e5842bdf8dba1cdf80d83cfbc1e6b0b0fea7e4d646"
                }
        ]
    },
    'wolves_alberta_bc': {
        "title": "Data from: Study \"Hebblewhite Alberta-BC Wolves\"",
        "doi": "doi:10.5441/001/1.662",
        "licence": "Attribution 4.0 International",
        "species": "Canis lupus",
        "citation": "Data from: Study \"Hebblewhite Alberta-BC Wolves\". Movebank Data Repository. https://doi.org/10.5441/001/1.662",
        "dir_name": "movebank_1_662",
        "median_fix_interval_min": 61.0,
        "files": [
                {
                        "name": "Hebblewhite Alberta-BC Wolves.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/ef3ba589-c3fc-4ada-84b8-c25bc26dd16e/content",
                        "bytes": 26144567,
                        "sha256": "a13999d3663c65f82b98266d3afa302bc356b65b4f019e04a5bd07cbd0b97f30"
                },
                {
                        "name": "Hebblewhite Alberta-BC Wolves-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/c1a59471-8e68-4060-a692-783cdb8e9ad9/content",
                        "bytes": 18785,
                        "sha256": "dab5b1b7a45b702c9ecaad281314265471222bcc6a1d5e2ef5056a0f4e8c55b9"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/e47594e8-55ee-421b-b169-6573d7602eb7/content",
                        "bytes": 21060,
                        "sha256": "b41fc58d390e4e6c61d40f1fdda99deda0a513bf34e17291ecc4773ccf0893df"
                }
        ]
    },
    'wolves_alberta_latham': {
        "title": "Data from: Wolf ecology and caribou-primary prey-wolf spatial relationships in low productivity peatland complexes in northeastern Alberta",
        "doi": "doi:10.5441/001/1.7vr1k987",
        "licence": "CC0 1.0 Universal",
        "species": "Canis lupus",
        "citation": "Latham ADM (2009) Wolf ecology and caribou-primary prey-wolf spatial relationships in low productivity peatland complexes in northeastern Alberta. Dissertation. ProQuest Dissertations Publishing, University of Alberta, Canada, NR55419, 197 p.",
        "dir_name": "movebank_1_7vr1k987",
        "median_fix_interval_min": 120.0,
        "files": [
                {
                        "name": "Latham Alberta Wolves.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/485c621d-5177-4a88-a033-d81ed3a53d8c/content",
                        "bytes": 1922661,
                        "sha256": "7f8e8872a393242b93654f9b13924f47d1dbd134de17314164b54e58e0711bfb"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/a3c44197-81f1-4d93-bb5f-ebc090d56806/content",
                        "bytes": 11935,
                        "sha256": "217a3a48d9ea10fd4674105113f38afe360e52071b57f5c30a54eca14ed35ff7"
                },
                {
                        "name": "Latham Alberta Wolves-reference-data.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/a563c585-88fa-4989-8d2a-dd96a5cefc8d/content",
                        "bytes": 4249,
                        "sha256": "9fdbf23b43e71d8297a246b4dd9486c2818789953bc48ef26a698e2f2b35bf23"
                }
        ]
    },
    'wolves_yellowstone': {
        "title": "Data from: Study \"Wolves, Stahler, Yellowstone National Park\" [part]",
        "doi": "doi:10.5441/001/1.717",
        "licence": "CC0 1.0 Universal",
        "species": "Canis lupus",
        "citation": "Data from: Study \"Wolves, Stahler, Yellowstone National Park\" [part]. Movebank Data Repository. https://doi.org/10.5441/001/1.717",
        "dir_name": "movebank_1_717",
        "median_fix_interval_min": 60.0,
        "files": [
                {
                        "name": "Wolves Stahler Yellowstone National Park_part.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/4640a4f8-4fb3-4415-b8ea-3101050236cb/content",
                        "bytes": 3854637,
                        "sha256": "817417e0b9395ebac659455f6967b927f2f015c07b5d0b5e41eaace18e23d0d1"
                },
                {
                        "name": "Wolves Stahler Yellowstone National Park-reference-data_part.csv",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/af08602e-e6f9-4890-81f8-595473165a6b/content",
                        "bytes": 3280,
                        "sha256": "d6f129ab7d89ca18597aa1d5ec8437d740b7418873112960d36010ff7c855d35"
                },
                {
                        "name": "README.txt",
                        "url": "https://datarepository.movebank.org/server/api/core/bitstreams/0dc540f4-c7e0-430e-b8f3-44f15590bd3c/content",
                        "bytes": 16373,
                        "sha256": "94af51acc6fad060a3bbca8a4f75636042c01aede6adc6d79261ad1b5dc66d36"
                }
        ]
    },
}

# fix interval <= 65 min: training populations; coarser datasets: stress test only
EXTRA_TRAINING = [
    [
        "black_bears_connecticut",
        "American black bear movement ecology in Connecticut.csv"
    ],
    [
        "buffalo_kruger",
        "Kruger African Buffalo, GPS tracking, South Africa.csv"
    ],
    [
        "cougars_coyotes_utah_idaho",
        "Site fidelity in cougars and coyotes, Utah_Idaho USA (data from Mahoney et al. 2016)-gps.csv"
    ],
    [
        "elephants_kenya_ste",
        "Elliptical Time-Density Model (Wall et al. 2014) African Elephant Dataset (Source-Save the Elephants).csv"
    ],
    [
        "elk_banff",
        "Ya Ha Tinda elk project, Banff National Park (data from Hebblewhite et al. 2008)-gps.csv"
    ],
    [
        "jackals_etosha",
        "Black-backed jackal, Etosha National Park, Namibia.csv"
    ],
    [
        "jaguars_pantanal",
        "Movement ecology of the jaguar in the largest floodplain of the world the Brazilian Pantanal.csv"
    ],
    [
        "tapirs_brazil",
        "Lowland tapirs Tapirus terrestris in Southern Brazil-gps.csv"
    ],
    [
        "whitetail_deer_florida",
        "White-tailed Deer Movement Florida.csv"
    ],
    [
        "whitetail_deer_virginia",
        "GPS tracking of white-tailed deer in western Virginia.csv"
    ],
    [
        "wild_pigs_florida",
        "GPS tracking of wild pigs in southern Florida (2019-2021).csv"
    ],
    [
        "wild_pigs_oklahoma",
        "Wild Pig_Boar GPS Study on Rangeland-Sus scrofa-Oklahoma_part.csv"
    ],
    [
        "wild_pigs_south_carolina",
        "Wild pigs in Clemson Experimental Forest (South Carolina USA).csv"
    ],
    [
        "wildebeest_kenya",
        "White-bearded wildebeest in Kenya-gps.csv"
    ],
    [
        "wolves_alberta_bc",
        "Hebblewhite Alberta-BC Wolves.csv"
    ],
    [
        "wolves_yellowstone",
        "Wolves Stahler Yellowstone National Park_part.csv"
    ]
]
EXTRA_STRESS = [
    [
        "cougars_utah",
        "GPS tracking of cougars in Utah by UDWR (2019-2020).csv"
    ],
    [
        "feral_horses_wyoming",
        "Feral horse (Equus ferus caballus) Wyoming_Colorado USA.csv"
    ],
    [
        "moose_wyoming",
        "Wyoming Bighorn Mountain Moose_part.csv"
    ],
    [
        "mule_deer_wyoming",
        "Wyoming Sublette Mule Deer (2018-2020).csv"
    ],
    [
        "pronghorn_wyoming",
        "Pronghorn (Antilocapra americana) Wyoming_Colorado USA.csv"
    ],
    [
        "reindeer_iceland",
        "Reindeer movement in East Iceland.csv"
    ],
    [
        "wolves_alberta_latham",
        "Latham Alberta Wolves.csv"
    ]
]
