import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Keeps claims in memory and mirrors them to a private JSON file. */
export class ClaimStore {
  #path;
  #claims = new Map();

  constructor(path) {
    this.#path = path;
    let text;
    try { text = readFileSync(path, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    try { this.#claims = new Map(JSON.parse(text).map((claim) => [claim.id, claim])); }
    catch { throw new Error(`Claim file ${path} is damaged. Move it away to start with no claims.`); }
  }

  get size() { return this.#claims.size; }
  get(id) { return this.#claims.get(id); }
  values() { return [...this.#claims.values()]; }

  set(claim) {
    this.#claims.set(claim.id, claim);
    this.#save();
  }

  deleteWhere(matches) {
    const before = this.#claims.size;
    for (const claim of this.#claims.values()) if (matches(claim)) this.#claims.delete(claim.id);
    if (this.#claims.size !== before) this.#save();
  }

  // Write-then-rename leaves the old file intact if the process stops midway.
  #save() {
    mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 });
    const temporary = `${this.#path}.tmp`;
    writeFileSync(temporary, JSON.stringify([...this.#claims.values()]), { mode: 0o600 });
    renameSync(temporary, this.#path);
  }
}
