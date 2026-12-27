# Memories gallery

Local app that reassembles a Snapchat memories export and shows it in a gallery. Read `ARCHITECTURE.md` first: how the app is organised, how it works and what is planned. `README.md` says how to run it.

## Rules

- **Write all code in English**: comments, names (files, functions, variables, types), API routes, JSON keys, database tables and values, test titles, documentation and commit messages.
- **The only French text is what the user reads in the app**: labels, messages and errors shown on screen, plus the console messages of the server. Keep it plain and informal ("tu").
- Never modify or delete the Snapchat zips. The library (`../bibliotheque`) holds real personal data: test on a temporary library, never on it.
- A file still used by a memory must never be removed. Record files in the `cleanup` table before removing them.
- Run `npm run types` and `npm test` before committing.
- Update `ARCHITECTURE.md` when a change makes it wrong: features, routes, tables, decisions, roadmap.
