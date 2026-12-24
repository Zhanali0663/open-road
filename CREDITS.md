# Чужие материалы в проекте

| Что | Автор / источник | Лицензия |
|---|---|---|
| Модель машины CarConcept | Khronos glTF Sample Assets, https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept (авторы указаны в README модели) | CC BY 4.0 (логотипы не входят; в игре они скрыты: номерной знак и эмблема) |
| Текстуры asphalt_02, aerial_grass_rock, forrest_ground_01, rock_face_03, coast_sand_01, dry_ground_rocks, leafy_grass; небо kloofendal_48d_partly_cloudy_puresky, qwantani_sunset_puresky, table_mountain_2_puresky; камни rock_07, rock_09, boulder_01, namaqualand_boulder_02 | https://polyhaven.com | CC0 |
| Деревья (@dgreenheck/ez-tree) | Daniel Greenheck | MIT |
| meshoptimizer | Arseny Kapoulkine | MIT |
| Three.js | three.js authors | MIT |
| Rapier | Dimforge | Apache-2.0 |

CC BY 4.0 требует указывать автора: при публикации игры эти сведения должны быть доступны игрокам.
В игре изменено: детали объединены, стекло упрощено, часть деталей скрыта.

## Car models

"Generic passenger car pack" by Comrade1280, https://sketchfab.com/3d-models/generic-passenger-car-pack-20f9af9b8a404d5cb022ac6fe87f21f5
Licence: CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).
Changes: split into ten single cars (scripts/split-cars.ts), repainted and given rally parts at load time (src/livery.ts).

"Jaguar XJ220 1991", https://sketchfab.com/3d-models/jaguar-xj220-1991-d99bb7b0fc0e4e3c9553246679dd067f, and
"Generic civil service vehicles pack", https://sketchfab.com/3d-models/generic-civil-service-vehicles-pack-8ff2a13f30914932a70c7950cfa58465,
both by Comrade1280, CC BY 4.0. Changes: cut into single cars with separate wheels (scripts/split-more.ts).
Jaguar is a registered trade mark: check before publishing the game.

"Low Poly Vehicle Mini Pack" by Vladek, https://sketchfab.com/3d-models/low-poly-vehicle-mini-pack-ef3c9ca5bc6b45ea9d6e1464155c7ec6,
Sketchfab Free Standard licence. Changes: three cars cut out with separate wheels (scripts/split-more.ts).

Single cars, CC BY 4.0 unless said otherwise, each cut into a body and wheels (scripts/split-more.ts):
"Generic Sport Car Low Poly" (two models) by Han66st, https://sketchfab.com/Han66st;
"Generic Coupe \"Azura\"" by mk2design, https://sketchfab.com/mk2design;
"Generic Sport Coupé Car" by Márcio Meireles (MMC Works), https://sketchfab.com/marciomeireles (interior removed, simplified);
"Milano '95 Racemod" by Daniel Zhabotinsky, https://sketchfab.com/DanielZhabotinsky, Sketchfab Free Standard licence.

## Music

"Beat Symphony" by Shane Ivers, https://www.silvermansound.com/free-music/beat-symphony, CC BY 4.0. Changes: none.


Cars by Daniel Zhabotinsky (https://sketchfab.com/DanielZhabotinsky), CC BY 4.0: Compact '07, Kiri '86, Ace '11, Kiri '10, Urban '10, Kiri '94, Tozzo '98, Sigil '07, Libeccio V6 '91, Asti Stradale '89, Phoenix 455 '71, Thunderbolt '96, Saba V12 '95, NFR '90, APX '70, Stinger '96, Olympic '95, Tiara GT '83, Murphy '92, Illinois '90, Lolita '91, Conquer '89 Pickup, Phoenix '93, Trinity '03, Exterminator '00, JDM Sport '99.
Changes: split into body and wheels, badges and number plates removed, textures reduced (scripts/split-zhabo.ts).
