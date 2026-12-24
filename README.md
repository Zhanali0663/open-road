# Open Road (рабочее название)

Аркадно-реалистичные гонки в открытом мире. Three.js + Rapier + TypeScript.
Три локации (лес, каньон, побережье) и три уровня графики, выбираются в меню.
Уровень графики меняет только картинку, не геймплей.

## Скачать

В разделе Releases: `OpenRoad.exe` для Windows (двойной клик открывает игру) и `OpenRoad.apk` для Android.
Авторы моделей и музыки: [CREDITS.md](CREDITS.md).

## Запуск из исходников

    npm install
    npm run dev

- ПК: http://localhost:5173
- Android: адрес `Network` из терминала (телефон в той же сети Wi‑Fi)

## Управление

W/↑ газ, S/↓ тормоз и задний ход, A D / ← → руль, Пробел ручник, R на дорогу, C камера.
На телефоне — кнопки на экране. Геймпад тоже поддерживается.

## Где что менять

| Файл | Что там |
|---|---|
| `src/vehicle.ts` | физика, все настройки езды в объекте `TUNE` |
| `src/maps.ts` | локации: трассы, рельеф, свет, растения |
| `src/terrain.ts` | построение рельефа, покрытия (`SURFACES`) |
| `src/scenery.ts` | земля, дорога, деревья, ограждения, арка |
| `src/quality.ts` | уровни графики |
| `src/camera.ts`, `src/audio.ts`, `src/effects.ts` | камера, звук, дым и следы |

## Проверки

    npm run test:physics   # разгон, тормоза, повороты
    npm run test:lap       # автопилот проезжает круг
    npm run build          # сборка в папку dist
    powershell -ExecutionPolicy Bypass -File launcher/build.ps1   # OpenRoad.exe из dist
