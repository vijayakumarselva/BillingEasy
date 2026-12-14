import { useEffect, useState } from "react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { todayISO } from "@/lib/format";

const NONE = "__none__";
const NEW = "__new__";
const num = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 3 });

/**
 * Order Number on a sale invoice: pick one of the customer's POs.
 *
 * A PO for 10,000 bags is billed over several invoices; each option shows what
 * is still pending, and the picked PO shows what this invoice leaves pending.
 * The invoice stores the PO number in po_number, so old invoices with a typed
 * order number keep working.
 */
export default function CustomerPOSelect({ partyId, value, onChange, invoiceId = "", thisQty = 0 }) {
  const [pos, setPos] = useState([]);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({ po_number: "", po_date: todayISO(), qty: "", unit: "Bags" });
  const [saving, setSaving] = useState(false);

  const load = () => {
    if (!partyId) { setPos([]); return; }
    api.get("/customer-pos", { params: { party_id: partyId, exclude_invoice: invoiceId || "" } })
      .then(r => setPos(r.data || []))
      .catch(() => setPos([]));
  };
  useEffect(load, [partyId, invoiceId]);

  const selected = pos.find(p => p.po_number === value);
  // Fully billed or closed POs drop out of the list, unless this invoice uses one.
  const options = pos.filter(p => p.po_number === value || (p.status !== "closed" && p.pending > 0));

  const onPick = (v) => {
    if (v === NEW) { setDraft(d => ({ ...d, po_number: "", qty: "" })); setCreating(true); return; }
    onChange(v === NONE ? "" : v);
  };

  const create = async () => {
    if (!draft.po_number.trim()) { toast.error("Enter the PO number"); return; }
    if (!(Number(draft.qty) > 0)) { toast.error("Enter the PO quantity"); return; }
    setSaving(true);
    try {
      const { data } = await api.post("/customer-pos", { ...draft, party_id: partyId, qty: Number(draft.qty) });
      setPos(prev => [data, ...prev]);
      onChange(data.po_number);
      setCreating(false);
      toast.success(`PO ${data.po_number} added — ${num(data.qty)} ${data.unit}`);
    } catch (e) {
      toast.error(e?.response?.data?.detail || "Could not add the PO");
    } finally { setSaving(false); }
  };

  const after = selected ? Math.round((selected.pending - Number(thisQty || 0)) * 1000) / 1000 : 0;

  return (
    <div>
      <Select value={value || NONE} onValueChange={onPick} disabled={!partyId}>
        <SelectTrigger className="h-9 text-sm" data-testid="inv-order-select">
          <SelectValue placeholder={partyId ? "Select PO" : "Pick a customer first"} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>— No PO —</SelectItem>
          {options.map(p => (
            <SelectItem key={p.id} value={p.po_number}>
              {p.po_number} · {num(p.pending)} of {num(p.qty)} {p.unit} pending
            </SelectItem>
          ))}
          {value && !selected && <SelectItem value={value}>{value}</SelectItem>}
          <SelectItem value={NEW} className="text-blue-600 font-medium">+ New PO…</SelectItem>
        </SelectContent>
      </Select>

      {selected && (
        <div className="mt-1.5 rounded-md border bg-muted/30 px-2.5 py-1.5 text-xs space-y-0.5" data-testid="inv-po-pending">
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">Ordered</span>
            <span className="font-mono-fin">{num(selected.qty)} {selected.unit}</span>
          </div>
          {selected.invoices.length > 0 && (
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground truncate"
                title={selected.invoices.map(i => `${i.invoice_no}: ${num(i.qty)}`).join("\n")}>
                Already billed ({selected.invoices.map(i => `${i.invoice_no} · ${num(i.qty)}`).join(", ")})
              </span>
              <span className="font-mono-fin shrink-0">− {num(selected.invoiced)}</span>
            </div>
          )}
          {Number(thisQty) > 0 && (
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">This invoice</span>
              <span className="font-mono-fin">− {num(thisQty)}</span>
            </div>
          )}
          <div className={`flex justify-between gap-2 font-semibold border-t pt-0.5 ${after < 0 ? "text-rose-600" : "text-emerald-700"}`}>
            <span>{after < 0 ? "Over the PO by" : "Pending after this invoice"}</span>
            <span className="font-mono-fin">{num(Math.abs(after))} {selected.unit}</span>
          </div>
        </div>
      )}

      <Dialog open={creating} onOpenChange={(o) => !saving && setCreating(o)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>New customer PO</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 space-y-1.5">
              <Label>PO number *</Label>
              <Input autoFocus value={draft.po_number} placeholder="e.g. PO-001"
                onChange={e => setDraft({ ...draft, po_number: e.target.value })} data-testid="new-po-number" />
            </div>
            <div className="space-y-1.5">
              <Label>Quantity *</Label>
              <Input type="number" inputMode="decimal" value={draft.qty} placeholder="10000"
                onChange={e => setDraft({ ...draft, qty: e.target.value })} data-testid="new-po-qty" />
            </div>
            <div className="space-y-1.5">
              <Label>Unit</Label>
              <Input value={draft.unit} onChange={e => setDraft({ ...draft, unit: e.target.value })} />
            </div>
            <div className="col-span-2 space-y-1.5">
              <Label>PO date</Label>
              <Input type="date" value={draft.po_date} onChange={e => setDraft({ ...draft, po_date: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreating(false)} disabled={saving}>Cancel</Button>
            <Button onClick={create} disabled={saving} data-testid="new-po-save">Add PO</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
