// Bounded, redacted engine log for support: one active file plus one rotated copy.
const fs = require('node:fs');
const path = require('node:path');

function createLog(directory, {limit = 1024 * 1024, secrets = () => []} = {}) {
  const file = path.join(directory, 'engine.log');
  let size = 0;
  try { fs.mkdirSync(directory, {recursive: true, mode: 0o700}); size = fs.statSync(file).size; } catch {}
  return {
    file,
    write(chunk) {
      let text = String(chunk);
      for (const secret of secrets()) if (secret) text = text.split(secret).join('[REDACTED]');
      try {
        if (size + text.length > limit) {
          fs.renameSync(file, `${file}.1`);
          size = 0;
        }
        fs.appendFileSync(file, text, {mode: 0o600});
        size += Buffer.byteLength(text);
      } catch { /* Logging must never break the app. */ }
    },
  };
}
module.exports = {createLog};
