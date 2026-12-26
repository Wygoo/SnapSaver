# Galerie de memories Snapchat

Donne-lui les zips exportés par Snapchat : l'application réassemble chaque photo et vidéo avec ses textes et dessins, puis les affiche dans une galerie. Tout reste sur ton PC.

## Lancer

Il faut [Node 24](https://nodejs.org) ou plus récent, et [FFmpeg](https://ffmpeg.org).

```powershell
npm install
npm start
```

Ouvre ensuite http://127.0.0.1:4321.

## Où vont les fichiers

- **Tes zips** sont seulement lus. Garde-les : ce sont tes seuls originaux.
- **`../bibliotheque/`** contient les photos, les vidéos, les calques, les miniatures et la base `memories.db`.

Réglages possibles, par variables d'environnement : `PORT`, `BIBLIOTHEQUE`, `FFMPEG_PATH`, `FFPROBE_PATH`, `CONVERSION=non`.

## Comment ça marche

| Fichier | Rôle |
|---|---|
| `server/import/scan.ts` | lit le sommaire des zips et réunit chaque média avec son calque |
| `server/import/match.ts` | retrouve l'heure exacte et le lieu, compte les memories manquantes |
| `server/import/dedupe.ts` | trie : déjà connue, identique, à vérifier ou nouvelle |
| `server/import/extract.ts` | extrait seulement ce qui est nouveau |
| `server/media/convert.ts` | convertit les vidéos HEVC en H.264, en arrière-plan |
| `server/db.ts` | la base SQLite, avec tout le SQL |
| `web/` | l'interface React |

## Développer

`npm test` lance les tests, `npm run types` vérifie les types. Pour modifier l'interface en direct : `npm run serveur` et `npm run dev` dans deux terminaux.
