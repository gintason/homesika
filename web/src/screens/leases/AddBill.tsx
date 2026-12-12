import { useState } from "react";

import {
  Banner,
  Button,
  Dialog,
  MoneyInput,
  Select,
  TextField,
  useToast,
} from "../../components";
import { strings } from "../../i18n";
import { api, errorText } from "../../lib/api";
import { todayISO } from "../../lib/dates";
import { useIdempotencyKey } from "../../lib/idempotency";
import { parseMoneyInput } from "../../lib/money";
import { useOrg } from "../../lib/org";
import { useInvalidateOrg } from "../../lib/queries";
import type { ChargeKind, Lease } from "../../lib/types";

const t = strings.charges;
const BILL_KINDS: ChargeKind[] = [
  "electricity",
  "water",
  "waste",
  "service_charge",
  "other",
];

/** Add a one-off bill (electricity, water, waste...) to a lease. Reminders pick it up on its due date. */
export function AddBill({ lease }: { lease: Lease }) {
  const { org } = useOrg();
  const toast = useToast();
  const invalidate = useInvalidateOrg();
  const idem = useIdempotencyKey();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ChargeKind>("electricity");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [due, setDue] = useState(todayISO());
  const [errors, setErrors] = useState<{ amount?: string; due?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setOpen(false);
    setDescription("");
    setAmount("");
    setErrors({});
    setError(null);
  };

  const save = async () => {
    const parsed = parseMoneyInput(amount);
    const next = {
      amount:
        parsed && parsed !== "0.00" ? undefined : strings.fields.amountInvalid,
      due: due ? undefined : strings.common.required,
    };
    setErrors(next);
    if (next.amount || next.due) return;
    const body = {
      lease: lease.id,
      kind,
      description: description.trim(),
      amount: parsed,
      due_date: due,
    };
    setBusy(true);
    setError(null);
    try {
      await api(`/orgs/${org.id}/charges/`, {
        method: "POST",
        body,
        idempotencyKey: idem.keyFor(body),
      });
      await invalidate();
      toast.show(t.billAdded);
      close();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {t.addBill}
      </Button>
      <Dialog
        open={open}
        onClose={close}
        title={t.addBillTitle}
        description={t.addBillHint}
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              {strings.common.cancel}
            </Button>
            <Button onClick={() => void save()} loading={busy}>
              {t.addBill}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {error && <Banner tone="error">{error}</Banner>}
          <Select
            label={t.kind}
            options={BILL_KINDS.map((k) => ({ value: k, label: t.kinds[k] }))}
            value={kind}
            onChange={(e) => setKind(e.target.value as ChargeKind)}
          />
          <TextField
            label={t.description}
            optional
            hint={t.descriptionHint}
            maxLength={160}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <MoneyInput
            label={t.amount}
            required
            value={amount}
            onChange={setAmount}
            error={errors.amount}
          />
          <TextField
            label={t.due}
            type="date"
            required
            value={due}
            onChange={(e) => setDue(e.target.value)}
            error={errors.due}
          />
        </div>
      </Dialog>
    </>
  );
}
