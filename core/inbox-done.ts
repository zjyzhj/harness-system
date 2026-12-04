/** G12：收件箱「已完成」标记（仅通知类；同意决定不走这里） */
import { join } from "node:path";
import { readJsonSafe, writeJsonAtomic } from "./atomic-fs";

const FILE = "inbox-done.json";
const MAX = 500;

export class InboxDoneStore {
  private ids = new Set<string>();
  private path: string;

  constructor(home: string) {
    this.path = join(home, FILE);
    const raw = readJsonSafe<{ ids?: string[] }>(this.path, {});
    for (const id of raw.ids ?? []) this.ids.add(id);
  }

  has(id: string): boolean {
    return this.ids.has(id);
  }

  mark(id: string): void {
    this.ids.add(id);
    this.persist();
  }

  unmark(id: string): void {
    this.ids.delete(id);
    this.persist();
  }

  list(): string[] {
    return [...this.ids];
  }

  private persist(): void {
    const ids = this.list().slice(-MAX);
    this.ids = new Set(ids);
    writeJsonAtomic(this.path, { ids });
  }
}
