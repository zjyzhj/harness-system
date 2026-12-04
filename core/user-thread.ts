/**
 * G12：哪些 Session 算侧栏「用户线程」。
 * 内部执行会话（例行 / webhook / bot 间 / 历史编排 / 群聊容器）不进线程列表。
 */
import type { Session } from "./types";

const INTERNAL_PREFIX = /^(plan|sched|wh|b2b|group)-/;

export function isUserThreadId(id: string): boolean {
  if (!id) return false;
  return !INTERNAL_PREFIX.test(id);
}

export function isUserThread(s: Pick<Session, "id" | "userThread" | "archived">): boolean {
  if (s.archived) return false;
  if (s.userThread === false) return false;
  if (s.userThread === true) return true;
  return isUserThreadId(s.id);
}

export function newUserThreadId(): string {
  return `s-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}
