import { useState } from "react";

import { Badge, Button, Card, Checkbox, ConfirmDialog, Dialog, EmptyState, Select, TextArea, TextField, optionsFrom, useToast } from "../../components";
import { strings } from "../../i18n";
import { api } from "../../lib/api";
import { useOrg } from "../../lib/org";
import { useInvalidateOrg, useOrgQuery } from "../../lib/queries";
import type { Estate, EstateInfo, EstateInfoCategory } from "../../lib/types";
import { actionError } from "../shared";

const t = strings.estates.info;
type Draft = { category: EstateInfoCategory; title: string; body: string; is_published: boolean };
const EMPTY: Draft = { category: "rules", title: "", body: "", is_published: true };

/** The estate's rules and information, which residents read and the assistant answers from. */
export function EstateInfoTab({ estate }: { estate: Estate }) {
  const { org, can } = useOrg();
  const toast = useToast();
  const invalidate = useInvalidateOrg();
  const q = useOrgQuery<EstateInfo[]>("/estate-info/", { estate: estate.id });
  const [editing, setEditing] = useState<EstateInfo | "new" | null>(null);
  const [form, setForm] = useState<Draft>(EMPTY);
  const [errors, setErrors] = useState<{ title?: string; body?: string }>({});
  const [deleting, setDeleting] = useState<EstateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const manage = can("estate.manage");

  const open = (e: EstateInfo | "new") => {
    setForm(e === "new" ? EMPTY : { category: e.category, title: e.title, body: e.body, is_published: e.is_published });
    setErrors({});
    setError(null);
    setEditing(e);
  };

  const save = async () => {
    const e: typeof errors = {};
    if (!form.title.trim()) e.title = strings.common.required;
    if (!form.body.trim()) e.body = strings.common.required;
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    setError(null);
    try {
      const body = { ...form, estate: estate.id, title: form.title.trim(), body: form.body.trim() };
      if (editing === "new") await api(`/orgs/${org.id}/estate-info/`, { method: "POST", body });
      else if (editing) await api(`/orgs/${org.id}/estate-info/${editing.id}/`, { method: "PATCH", body });
      await invalidate();
      toast.show(t.saved);
      setEditing(null);
    } catch (err) {
      setError(actionError(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await api(`/orgs/${org.id}/estate-info/${deleting.id}/`, { method: "DELETE" });
      await invalidate();
      toast.show(t.deleted);
      setDeleting(null);
    } catch (err) {
      toast.show(actionError(err));
    } finally {
      setBusy(false);
    }
  };

  const entries = q.data ?? [];
  return (
    <div className="space-y-4 pt-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-ink-700">{t.intro}</p>
        {manage && <Button onClick={() => open("new")}>{t.add}</Button>}
      </div>
      {q.data && entries.length === 0 ? <EmptyState title={t.empty} body={t.emptyHint} /> : null}
      {entries.map((e) => (
        <Card key={e.id} as="article">
          <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
            <h3 className="flex flex-wrap items-center gap-2 font-display text-lg font-semibold text-ink-900">
              {e.title}
              <Badge tone="info">{t.categories[e.category]}</Badge>
              {!e.is_published && <Badge tone="neutral">{t.draft}</Badge>}
            </h3>
            {manage && (
              <span className="flex gap-2">
                <Button variant="secondary" onClick={() => open(e)} aria-label={`${strings.common.edit}: ${e.title}`}>
                  {strings.common.edit}
                </Button>
                <Button variant="secondary" onClick={() => setDeleting(e)} aria-label={`${strings.common.delete}: ${e.title}`}>
                  {strings.common.delete}
                </Button>
              </span>
            )}
          </div>
          <p className="whitespace-pre-wrap text-ink-800">{e.body}</p>
        </Card>
      ))}
      <Dialog
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === "new" ? t.add : t.edit}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              {strings.common.cancel}
            </Button>
            <Button onClick={() => void save()} loading={busy}>
              {strings.common.save}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {error && <p className="text-sm text-danger-700">{error}</p>}
          <Select
            label={t.category}
            value={form.category}
            options={optionsFrom(t.categories)}
            onChange={(e) => setForm({ ...form, category: e.target.value as EstateInfoCategory })}
          />
          <TextField label={t.title} hint={t.titleHint} maxLength={120} value={form.title} error={errors.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <TextArea label={t.body} hint={t.bodyHint} rows={6} maxLength={3000} value={form.body} error={errors.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          <Checkbox label={t.published} checked={form.is_published} onChange={(e) => setForm({ ...form, is_published: e.target.checked })} />
        </div>
      </Dialog>
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => void remove()}
        title={t.deleteTitle}
        description={deleting?.title}
        confirmLabel={strings.common.delete}
        destructive
        loading={busy}
      />
    </div>
  );
}
