import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ts from 'typescript';
import { collectCandidateFiles, extractAstTextSlots, findContentTemplateLiteral } from './apply.mjs';
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
export class SourceCache {
  constructor({ onParse = () => {} } = {}) { this.onParse = onParse; this.parsed = new Map(); this.templates = new Map(); this.disk = new Map(); }
  parse(file, text) {
    const key = file + ':' + digest(text);
    if (!this.parsed.has(key)) {
      this.onParse(file, text);
      const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      this.parsed.set(key, { sourceFile, slots: extractAstTextSlots(file, text, sourceFile) });
      if (this.parsed.size > 2000) this.parsed.delete(this.parsed.keys().next().value);
    }
    return this.parsed.get(key);
  }
  template(file, text) {
    const key = file + ':' + digest(text);
    if (!this.templates.has(key)) this.templates.set(key, findContentTemplateLiteral(text));
    return this.templates.get(key);
  }
  snapshot(root) {
    const files = collectCandidateFiles(root), all = [...files];
    const content = path.join(root, 'content');
    if (fs.existsSync(content)) for (const entry of fs.readdirSync(content, { withFileTypes: true })) {
      const file = path.join(content, entry.name, 'content.tsx'); if (entry.isDirectory() && fs.existsSync(file)) all.push(file);
    }
    const contents = new Map(), versions = [];
    for (const file of all.sort()) {
      const stat = fs.statSync(file), stamp = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`;
      let record = this.disk.get(file);
      if (record?.stamp !== stamp) { const text = fs.readFileSync(file, 'utf8'); record = { stamp, text, hash: digest(text) }; this.disk.set(file, record); }
      contents.set(file, record.text); versions.push(file + ':' + record.hash);
    }
    return { files, contents, fingerprint: digest(versions.join('\n')) };
  }
}
