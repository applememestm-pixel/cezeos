import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import { visibleSql } from './access.mjs';
import { problem } from './posts.mjs';

const flags = 0x0808; // UTF-8 filenames and trailing descriptors.
const zip32 = 0xffffffff;

function header(signature, size) {
  const b = Buffer.alloc(size);
  b.writeUInt32LE(signature, 0);
  return b;
}

function* jsonRows(statement, args) {
  yield '[';
  let first = true;
  for (const row of statement.iterate(args)) {
    if (!first) yield ',';
    yield JSON.stringify(row);
    first = false;
  }
  yield ']\n';
}

function* zip(entries) {
  const directory = [];
  let offset = 0;
  for (const [filename, chunks] of entries) {
    const name = Buffer.from(filename);
    const start = offset;
    const local = header(0x04034b50, 30);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(33, 12); // 1980-01-01
    local.writeUInt16LE(name.length, 26);
    yield local;
    yield name;
    offset += local.length + name.length;
    let size = 0;
    let crc = 0;
    for (const chunk of chunks) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      offset += bytes.length;
      if (offset > zip32) throw new Error('Экспорт превышает предел формата ZIP32.');
      crc = crc32(bytes, crc);
      yield bytes;
    }
    const descriptor = header(0x08074b50, 16);
    descriptor.writeUInt32LE(crc, 4);
    descriptor.writeUInt32LE(size, 8);
    descriptor.writeUInt32LE(size, 12);
    yield descriptor;
    offset += descriptor.length;

    const central = header(0x02014b50, 46);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(33, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(start, 42);
    directory.push(Buffer.concat([central, name]));
  }
  const bytes = directory.reduce((sum, item) => sum + item.length, 0);
  if (offset + bytes + 22 > zip32) throw new Error('Экспорт превышает предел формата ZIP32.');
  for (const entry of directory) yield entry;
  const end = header(0x06054b50, 22);
  end.writeUInt16LE(directory.length, 8);
  end.writeUInt16LE(directory.length, 10);
  end.writeUInt32LE(bytes, 12);
  end.writeUInt32LE(offset, 16);
  yield end;
}

export function createExport(filename) {
  const active = new Set();

  return async function exportAccount(member, res) {
    if (active.has(member) || active.size >= 2) throw problem(429, 'Экспорт уже готовится. Попробуйте позже.');
    active.add(member);
    let db;
    try {
      db = new DatabaseSync(filename, { readOnly: true });
      db.exec('BEGIN');
      const own = sql => jsonRows(db.prepare(sql), { member });
      const visible = sql => jsonRows(db.prepare(sql), { viewer:member });
      const manifest = {
        version: 1,
        exportedAt: new Date().toISOString(),
        account: member,
        note: 'Ссылки на медиа открываются в CeZeOs с действующей сессией и текущими правами доступа.'
      };
      const entries = [
        ['manifest.json', [JSON.stringify(manifest)+'\n']],
        ['profile.json', own(`SELECT id,name,handle,bio,created,
          '/api/m/' || avatar AS avatar,'/api/m/' || cover AS cover FROM profiles WHERE id=:member`)],
        ['posts.json', own(`SELECT p.id,p.group_id,p.kind,p.title,p.body,p.credit,p.work_type,p.visibility,p.created,p.updated,p.repost_of,
          CASE WHEN p.media_path IS NOT NULL THEN p.media_path
            WHEN EXISTS (SELECT 1 FROM attachments a WHERE a.post=p.id) THEN '/api/media/' || p.id END AS legacy_media
          FROM posts p WHERE p.author=:member AND p.deleted IS NULL ORDER BY p.created,p.id`)],
        ['media.json', own(`SELECT m.post,m.kind,m.title,m.name,m.mime,m.size,
          CASE WHEN m.kind='link' THEN json_extract(m.meta,'$.url') ELSE '/api/m/' || m.id END AS url,
          '/api/m/' || m.preview AS preview
          FROM post_media m JOIN posts p ON p.id=m.post WHERE p.author=:member AND p.deleted IS NULL
          AND m.purpose='attachment' ORDER BY m.post,m.position`)],
        ['comments.json', visible(`SELECT c.id,c.post,c.parent,c.body,c.created FROM comments c JOIN posts p ON p.id=c.post
          WHERE c.author=:viewer AND c.deleted IS NULL AND ${visibleSql('p')} ORDER BY c.created,c.id`)],
        ['collections.json', own(`SELECT id,title,description,visibility,created FROM boards
          WHERE owner=:member ORDER BY created,id`)],
        ['collection-items.json', visible(`SELECT b.board,b.post,b.added FROM board_items b JOIN boards d ON d.id=b.board
          JOIN posts p ON p.id=b.post WHERE d.owner=:viewer AND ${visibleSql('p')} ORDER BY b.added,b.post`)],
        ['saved.json', visible(`SELECT b.post,b.saved FROM bookmarks b JOIN posts p ON p.id=b.post
          WHERE b.member=:viewer AND ${visibleSql('p')} ORDER BY b.saved,b.post`)]
      ];
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="cezeos-export.zip"',
        'Cache-Control': 'private, no-store'
      });
      await pipeline(Readable.from(zip(entries)), res);
    } finally {
      try { db?.close(); } finally { active.delete(member); }
    }
  };
}
