import { validatePageTheme } from '../public/ace-page.js';
import { problem } from './posts.mjs';

export function createAcePages(db) {
  const prepared = Object.fromEntries([
    ['profile','ace_profile_themes'],
    ['group','ace_group_themes']
  ].map(([kind,table]) => [kind, {
    lookup: db.prepare(`SELECT theme FROM ${table} WHERE subject=?`),
    remove: db.prepare(`DELETE FROM ${table} WHERE subject=?`),
    write: db.prepare(`INSERT INTO ${table} (subject,theme) VALUES (?,?)
      ON CONFLICT(subject) DO UPDATE SET theme=excluded.theme`)
  }]));
  return {
    get(kind, id) {
      const row = prepared[kind].lookup.get(id);
      return row ? JSON.parse(row.theme) : null;
    },
    set(kind, id, value) {
      let theme;
      try { theme = validatePageTheme(value); }
      catch (error) { throw problem(400, error.message); }
      const table = prepared[kind];
      if (theme) table.write.run(id, JSON.stringify(theme));
      else table.remove.run(id);
      return { theme };
    }
  };
}
