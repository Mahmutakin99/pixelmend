'use strict';
const path = require('node:path');
const crypto = require('node:crypto');

/**
 * Recent projects for the Home screen. Paths stay in main: the renderer gets an opaque id,
 * the file name, size, time and a small JPEG thumbnail (data URL).
 */
function createRecent({dir, fs, limit = 8, now = () => Date.now()}) {
  const index = path.join(dir, 'recent.json');
  const idOf = file => crypto.createHash('sha256').update(file).digest('hex').slice(0, 24);
  const thumbPath = id => path.join(dir, `${id}.jpg`);
  const read = () => {
    try {
      const value = JSON.parse(fs.readFileSync(index, 'utf8'));
      return Array.isArray(value) ? value.filter(item => typeof item?.file === 'string' && path.isAbsolute(item.file)) : [];
    } catch { return []; }
  };
  const write = items => {
    fs.mkdirSync(dir, {recursive: true});
    const temp = `${index}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(items));
    fs.renameSync(temp, index);
  };
  const drop = id => { try { fs.unlinkSync(thumbPath(id)); } catch {} };
  const exists = file => { try { return fs.statSync(file).isFile(); } catch { return false; } };

  return {
    /** Adds or moves a project to the top; a thumbnail is optional (JPEG bytes). */
    add(file, {width, height, thumbnail} = {}) {
      const id = idOf(file);
      const all = read(), before = all.find(item => item.file === file);
      const items = all.filter(item => item !== before);
      if (thumbnail?.length) { fs.mkdirSync(dir, {recursive: true}); fs.writeFileSync(thumbPath(id), thumbnail); }
      items.unshift({file, width: (width ?? before?.width) | 0, height: (height ?? before?.height) | 0, at: now()});
      for (const old of items.splice(limit)) drop(idOf(old.file));
      write(items);
    },
    /** Lists projects that still exist; missing files leave the list for good. */
    list() {
      const items = read();
      const kept = items.filter(item => exists(item.file));
      if (kept.length !== items.length) { for (const item of items) if (!kept.includes(item)) drop(idOf(item.file)); write(kept); }
      return kept.map(item => {
        const id = idOf(item.file);
        let thumb = null;
        try { thumb = `data:image/jpeg;base64,${fs.readFileSync(thumbPath(id)).toString('base64')}`; } catch {}
        return {id, name: path.basename(item.file, '.pixelmend'), width: item.width, height: item.height, at: item.at, thumb};
      });
    },
    /** Resolves an id back to its path, or null when it is not in the list. */
    file(id) { return read().find(item => idOf(item.file) === id)?.file ?? null; },
    remove(id) {
      const items = read();
      const kept = items.filter(item => idOf(item.file) !== id);
      if (kept.length !== items.length) { drop(id); write(kept); }
    },
  };
}

module.exports = {createRecent};
