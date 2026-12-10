import React, { useCallback, useEffect, useState } from "react";
import { Globe, KeyRound, Pencil, Plus, Trash2 } from "lucide-react";
import { getBridge, formatError } from "../lib/bridge";
import { useAppStore } from "../store/appStore";

interface LoginVaultEntry {
  id: string;
  website: string;
  username: string;
  hint?: string;
  note?: string;
  hasPassword?: boolean;
}

/**
 * 网站登录保险库管理卡片（对接 logins:list / logins:upsert / logins:remove）
 * 密码经本机加密存储，智能体通过 vault.login.list 与 browser.fillLogin 自动免密填表，模型全程不可见明文密码。
 */
export function WebsiteLoginVaultCard() {
  const pushToast = useAppStore((s) => s.pushToast);
  const [items, setItems] = useState<LoginVaultEntry[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [website, setWebsite] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [hint, setHint] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDelId, setConfirmDelId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const list = (await getBridge()?.logins?.list?.().catch(() => [])) as LoginVaultEntry[];
    setItems(Array.isArray(list) ? list : []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const resetForm = () => {
    setEditingId(null);
    setWebsite("");
    setUsername("");
    setPassword("");
    setHint("");
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!website.trim() || !username.trim() || (!editingId && !password.trim()) || saving) return;
    setSaving(true);
    try {
      await getBridge()?.logins?.upsert?.({
        ...(editingId ? { id: editingId } : {}),
        website: website.trim(),
        username: username.trim(),
        ...(password ? { password } : {}),
        ...(hint.trim() ? { hint: hint.trim() } : {}),
      });
      resetForm();
      await load();
      pushToast({
        tone: "success",
        title: editingId ? "已更新网站登录账号" : "已加密保存网站登录账号",
        detail: "AI 在内置浏览器打开该网站时可自动安全填表，模型全程看不到你的明文密码",
      });
    } catch (err) {
      pushToast({ tone: "error", title: "保存登录凭据失败", detail: formatError(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="craft-card space-y-3 rounded-2xl p-4 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          <Globe className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
          <div>
            <h3 className="text-xs font-semibold text-[var(--fg-primary)]">网站登录保险库（让 AI 替你自动登录网页）</h3>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--fg-muted)]">
              当你需要 AI 替你登录后台系统、导出报表或填单时，把常用网站账号存在这里。AI 打开对应网页后会自动帮你填入账号密码，全程本机加密，<strong>大模型看不到你的明文密码</strong>。
            </p>
          </div>
        </div>
      </div>

      <form onSubmit={(e) => void handleSave(e)} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
        <input
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
          placeholder="网站名或域名（如 github.com）"
          required
          className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)] sm:col-span-3"
        />
        <input
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="账号 / 邮箱 / 手机号"
          required
          className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)] sm:col-span-3"
        />
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={editingId ? "新密码（留空保持不变）" : "登录密码（本机加密）"}
          required={!editingId}
          className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)] sm:col-span-3"
        />
        <input
          value={hint}
          onChange={(e) => setHint(e.target.value)}
          placeholder="备注（如：测试环境账号）"
          className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 outline-none focus:border-[var(--accent)] sm:col-span-3"
        />
        <div className="flex justify-end gap-2 sm:col-span-12">
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="cursor-pointer rounded-lg px-2.5 py-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)]"
            >
              取消编辑
            </button>
          )}
          <button
            type="submit"
            disabled={saving}
            className="btn-apex-primary inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 font-medium disabled:opacity-45"
          >
            <Plus className="h-3.5 w-3.5" />
            {editingId ? "更新登录项" : "存入登录保险库"}
          </button>
        </div>
      </form>

      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-4 text-center text-[11px] text-[var(--fg-muted)]">
          尚未保存任何网站账号。如果你不需要让 AI 自动登录网页后台，这里留空即可。
        </div>
      ) : (
        <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70">
          {items.map((it) => {
            const confirming = confirmDelId === it.id;
            return (
              <div
                key={it.id}
                onMouseLeave={() => { if (confirming) setConfirmDelId(null); }}
                className="flex items-center justify-between gap-2 px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-medium text-[var(--fg-primary)]">
                    <KeyRound className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    <span className="truncate">{it.website}</span>
                    <span className="truncate font-mono text-[11px] text-[var(--fg-secondary)]">{it.username}</span>
                  </div>
                  {it.hint && <div className="mt-0.5 truncate text-[10.5px] text-[var(--fg-muted)]">{it.hint}</div>}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(it.id);
                      setWebsite(it.website);
                      setUsername(it.username);
                      setPassword("");
                      setHint(it.hint || "");
                    }}
                    title="编辑登录项"
                    className="cursor-pointer rounded-lg p-1 text-[var(--fg-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--fg-primary)]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!confirming) {
                        setConfirmDelId(it.id);
                        return;
                      }
                      setConfirmDelId(null);
                      await getBridge()?.logins?.remove?.(it.id);
                      await load();
                      pushToast({ tone: "info", title: `已移除登录项「${it.website}」` });
                    }}
                    title={confirming ? "再次点击确认删除" : "删除登录项"}
                    className={`cursor-pointer rounded-lg px-1.5 py-1 text-[11px] transition-colors ${
                      confirming
                        ? "bg-rose-600 font-medium text-white"
                        : "text-rose-500 hover:bg-rose-500/10"
                    }`}
                  >
                    {confirming ? "确认删除?" : <Trash2 className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
