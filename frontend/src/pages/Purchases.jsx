import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Plus, Ban, Pencil, Trash2, FileDown, ScanLine, Upload, Loader2, Smartphone, Copy, CheckCircle2, Bell, AlertTriangle, Info, Warehouse, PackageCheck, Paperclip, Eye, X, CreditCard, Search, MoreHorizontal } from "lucide-react";
import { PaymentDialog } from "@/pages/Payments";
import { downloadFile } from "@/lib/mobile";
import DropZone from "@/components/DropZone";
import PartySelect from "@/components/PartySelect";
import { inr, fmtDate, todayISO } from "@/lib/format";

/* ─────────────────────────────────────────────
   GST calculation helpers
───────────────────────────────────────────── */
function calcLine(it, gstMode) {
  const gross = it.qty * it.rate;
  const discount = gross * (it.discount_pct / 100);
  if (gstMode === "inclusive") {
    // Rate already includes GST → back-calculate taxable
    const base = (gross - discount) / (1 + it.gst_rate / 100);
    const gst = base * (it.gst_rate / 100);
    return { taxable: base, gst, total: base + gst };
  }
  // Exclusive — rate is pre-GST
  const taxable = gross - discount;
  const gst = taxable * (it.gst_rate / 100);
  return { taxable, gst, total: taxable + gst };
}

/* ─────────────────────────────────────────────
   AI Scan dialog (inline, rendered inside PurchaseDialog)
───────────────────────────────────────────── */
function AiScanPanel({ onUseData, onCancel }) {
  const [file, setFile] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState(null);

  const scan = async () => {
    if (!file) { toast.error("Select an invoice image or PDF"); return; }
    setScanning(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const { data } = await api.post("/purchases/ai-scan", fd, { headers: { "Content-Type": "multipart/form-data" } });
      setResult(data);
    } catch (e) {
      const msg = e?.response?.data?.detail || e?.message || "";
      if (msg.includes("credit balance") || msg.includes("billing")) {
        toast.error("Anthropic API credits exhausted — contact admin to top up at console.anthropic.com");
      } else if (msg.includes("CORS") || msg.includes("Network")) {
        toast.error("Could not reach AI service — please try again in a moment");
      } else {
        toast.error("AI scan failed — please fill the form manually");
      }
      onCancel();
    } finally { setScanning(false); }
  };

  if (result) {
    return (
      <div className="rounded-xl border p-4 space-y-3 text-sm"
        style={{ background: "hsl(var(--tally-green-light))", borderColor: "hsl(var(--tally-green) / 0.3)" }}>
        <p className="font-semibold" style={{ color: "hsl(var(--tally-green))" }}>AI extracted these details — review before using:</p>
        <div className="grid grid-cols-2 gap-x-6 gap-y-1">
          {result.supplier_name && <div><span className="text-muted-foreground">Supplier:</span> <strong>{result.supplier_name}</strong></div>}
          {result.gstin && <div><span className="text-muted-foreground">GSTIN:</span> {result.gstin}</div>}
          {result.bill_no && <div><span className="text-muted-foreground">Bill #:</span> {result.bill_no}</div>}
          {result.date && <div><span className="text-muted-foreground">Date:</span> {result.date}</div>}
          {result.total && <div><span className="text-muted-foreground">Total:</span> ₹{result.total}</div>}
          {result.items?.length > 0 && <div><span className="text-muted-foreground">Items:</span> {result.items.length} line(s)</div>}
        </div>
        <div className="flex gap-2 pt-1">
          <Button size="sm" variant="outline" onClick={() => { setFile(null); setResult(null); }}>Re-scan</Button>
          <Button size="sm" style={{ background: "hsl(var(--tally-green))", color: "white" }}
            onClick={() => onUseData(result)}>Use This Data</Button>
          <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border p-4 space-y-3">
      <div className="flex items-center gap-2 text-sm font-medium">
        <ScanLine className="h-4 w-4" style={{ color: "hsl(var(--tally-green))" }} />
        Upload supplier invoice — AI will fill the form automatically
      </div>
      <DropZone
        accept="image/*,.pdf"
        onFile={setFile}
        file={file}
        icon={ScanLine}
        label="Click or drag & drop invoice here"
        hint="JPG, PNG, PDF — max 10 MB"
        compact
      />
      <div className="flex gap-2">
        <Button size="sm" onClick={scan} disabled={scanning || !file}
          style={file ? { background: "hsl(var(--tally-green))", color: "white" } : {}}>
          {scanning ? <><Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />Scanning…</> : "Scan with AI"}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────
   Main page
───────────────────────────────────────────── */
export default function Purchases() {
  const [list, setList] = useState([]); const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [prefill, setPrefill] = useState(null);
  const [pendingUploads, setPendingUploads] = useState([]);
  const [showUploadLink, setShowUploadLink] = useState(false);
  const [uploadToken, setUploadToken] = useState("");
  const [copied, setCopied] = useState(false);
  // Filters. The bills list grows fast — by the time a business has a few
  // hundred, "which bills from EID Parry are still unpaid" is the only
  // question anyone asks of this page.
  const [search, setSearch] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [whFilter, setWhFilter] = useState("all");
  // Money paid over a bill stays with the supplier as an advance until a
  // later bill uses it up.
  const [advances, setAdvances] = useState([]);
  const nav = useNavigate();

  const load = async () => {
    setLoading(true);
    const { data } = await api.get("/purchases");
    setList(data);
    setLoading(false);
    api.get("/purchases/supplier-advances")
      .then(r => setAdvances(r.data?.suppliers || []))
      .catch(() => setAdvances([]));
  };

  // Options come from the bills themselves, so the lists only ever offer
  // suppliers and warehouses that actually appear here.
  const supplierOptions = useMemo(
    () => [...new Set(list.map((p) => p.party_name).filter(Boolean))].sort(),
    [list]);
  const warehouseOptions = useMemo(
    () => [...new Set(list.map((p) => p.warehouse_name).filter(Boolean))].sort(),
    [list]);

  const statusOf = (p) => {
    const st = p.payment_status || p.status;
    if (st === "cancelled") return "cancelled";
    if (st === "paid") return "paid";
    if (st === "partial") return "partial";
    return "unpaid";
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return list.filter((p) => {
      if (supplierFilter !== "all" && p.party_name !== supplierFilter) return false;
      if (whFilter !== "all" && p.warehouse_name !== whFilter) return false;
      if (typeFilter !== "all" && (p.type || "purchase") !== typeFilter) return false;
      if (statusFilter !== "all" && statusOf(p) !== statusFilter) return false;
      if (!q) return true;
      return [p.bill_no, p.po_no, p.party_name]
        .some((v) => String(v || "").toLowerCase().includes(q));
    });
  }, [list, search, supplierFilter, statusFilter, typeFilter, whFilter]);

  const filtersOn = search.trim() !== "" || supplierFilter !== "all" ||
                    statusFilter !== "all" || typeFilter !== "all" || whFilter !== "all";
  const clearFilters = () => {
    setSearch(""); setSupplierFilter("all"); setStatusFilter("all");
    setTypeFilter("all"); setWhFilter("all");
  };
  const filteredTotal = filtered.reduce((s2, p) => s2 + (p.totals?.grand_total || 0), 0);
  const filteredDue = filtered.reduce(
    (s2, p) => s2 + (statusOf(p) === "cancelled" ? 0 : (p.due ?? p.payable ?? 0)), 0);

  const loadPendingUploads = async () => {
    try {
      const { data } = await api.get("/purchase-uploads");
      setPendingUploads(data || []);
    } catch {}
  };

  const getUploadToken = async () => {
    try {
      const { data } = await api.get("/business/upload-token");
      setUploadToken(data.token);
      setShowUploadLink(true);
    } catch (e) {
      toast.error("Could not generate upload link — please try again in a moment");
    }
  };

  const copyLink = () => {
    const url = `${window.location.origin}/quick-upload?token=${uploadToken}`;
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const applyPendingUpload = (upload) => {
    setPrefill(upload.ai_data);
    setOpen(true);
    api.delete(`/purchase-uploads/${upload.id}`).catch(() => {});
    setPendingUploads(prev => prev.filter(u => u.id !== upload.id));
  };

  const dismissUpload = async (id) => {
    await api.delete(`/purchase-uploads/${id}`).catch(() => {});
    setPendingUploads(prev => prev.filter(u => u.id !== id));
  };

  useEffect(() => { load(); loadPendingUploads(); }, []);
  const [editPurchase, setEditPurchase] = useState(null); // purchase doc to edit
  const [payTarget, setPayTarget] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);  // bill awaiting a cancel confirmation // purchase to record payment against
  const [attachTarget, setAttachTarget] = useState(null); // {id, name} of purchase to attach vendor invoice
  const [viewAttachment, setViewAttachment] = useState(null); // {b64, name} to view
  const [attachDrag, setAttachDrag] = useState(false);
  const [attachUploading, setAttachUploading] = useState(false);
  const [rowDragId, setRowDragId] = useState(null);
  const cancelPurchase = async (id) => {
    try {
      await api.patch(`/purchases/${id}/cancel`);
      toast.success("Purchase bill cancelled");
      load();
    } catch (e) { toast.error(e?.response?.data?.detail || "Failed to cancel"); }
  };
  const openEdit = (p) => { setPrefill(null); setEditPurchase(p); setOpen(true); };

  const attachVendorInvoice = async (purchaseId, file) => {
    if (!file) return;
    if (!(file.type === "application/pdf" || file.type.startsWith("image/"))) {
      toast.error("Only PDF or image files are supported"); return;
    }
    if (file.size > 5 * 1024 * 1024) { toast.error("File too large (max 5 MB)"); return; }
    const fd = new FormData();
    fd.append("file", file);
    setAttachUploading(true);
    try {
      const { data } = await api.post(`/purchases/${purchaseId}/attach-invoice`, fd, { headers: { "Content-Type": "multipart/form-data" } });
      if (data?.bill_no_updated) {
        toast.success(`Invoice uploaded — Bill # updated to ${data.bill_no}`, {
          description: data.old_bill_no ? `Was "${data.old_bill_no}" · read from ${file.name}` : `Read from ${file.name}`,
          duration: 7000,
        });
      } else if (data?.bill_no) {
        toast.success(`Invoice uploaded ✓ — Bill # ${data.bill_no} confirmed`);
      } else {
        toast.success(`Vendor invoice uploaded ✓ (${file.name})`);
      }
      (data?.warnings || []).forEach(w => toast.warning(w, { duration: 10000 }));
      setAttachTarget(null);
      load();
    } catch (e) { toast.error(e?.response?.data?.detail || "Upload failed"); }
    finally { setAttachUploading(false); }
  };

  const removeAttachment = async (purchaseId) => {
    try {
      await api.delete(`/purchases/${purchaseId}/attach-invoice`);
      toast.success("Attachment removed");
      load();
    } catch { toast.error("Failed"); }
  };
  const downloadPdf = async (p) => {
    try {
      const res = await api.get(`/purchases/${p.id}/pdf`, { responseType: "blob" });
      const url = window.URL.createObjectURL(new Blob([res.data], { type: "application/pdf" }));
      downloadFile(url, `PB-${(p.bill_no || "purchase").replace(/[\/\s]+/g, "_")}.pdf`);
      setTimeout(() => window.URL.revokeObjectURL(url), 3000);
    } catch (err) {
      try {
        const text = await err?.response?.data?.text?.();
        const detail = JSON.parse(text)?.detail || text;
        toast.error(`PDF failed: ${String(detail).slice(0, 120)}`);
      } catch {
        toast.error("PDF download failed — check backend logs");
      }
    }
  };

  return (
    <div className="space-y-6" data-testid="purchases-page">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Purchases / Bills</h1>
          <p className="text-sm text-muted-foreground mt-1">Record bills you get from suppliers. Stock and Input GST update automatically.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={getUploadToken} className="gap-1.5 text-xs">
            <Smartphone className="h-3.5 w-3.5" /> Mobile Upload Link
          </Button>
          <Button onClick={() => setOpen(true)} className="bg-blue-600 hover:bg-blue-700" data-testid="purchase-new-button">
            <Plus className="h-4 w-4 mr-1.5" /> New Purchase
          </Button>
        </div>
      </div>

      {/* Pending mobile uploads notification */}
      {pendingUploads.length > 0 && (
        <div className="rounded-xl border-2 border-amber-300 bg-amber-50 dark:bg-amber-950/20 p-4 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-amber-800 dark:text-amber-300 text-sm">
            <Bell className="h-4 w-4" />
            {pendingUploads.length} bill{pendingUploads.length > 1 ? "s" : ""} waiting from mobile upload
          </div>
          {pendingUploads.map(u => (
            <div key={u.id} className="flex items-center justify-between gap-3 rounded-lg bg-white dark:bg-black/20 border border-amber-200 px-3 py-2 text-sm">
              <div className="min-w-0">
                <span className="font-medium">{u.ai_data?.supplier_name || "Unknown supplier"}</span>
                <span className="text-muted-foreground ml-2">#{u.ai_data?.bill_no || "—"}</span>
                {u.ai_data?.total > 0 && <span className="text-muted-foreground ml-2">₹{u.ai_data.total}</span>}
                <div className="text-xs text-muted-foreground truncate">{u.filename}</div>
              </div>
              <div className="flex gap-2 shrink-0">
                <Button size="sm" className="bg-amber-600 hover:bg-amber-700 text-white h-7 text-xs"
                  onClick={() => applyPendingUpload(u)}>
                  Fill Form
                </Button>
                <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground"
                  onClick={() => dismissUpload(u.id)}>
                  Dismiss
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Mobile upload link modal */}
      {showUploadLink && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-card rounded-2xl shadow-2xl w-full max-w-sm border border-border p-6 space-y-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-green-600 grid place-items-center shrink-0">
                <Smartphone className="h-5 w-5 text-white" />
              </div>
              <div>
                <h3 className="font-bold">Mobile Upload Link</h3>
                <p className="text-xs text-muted-foreground">Bookmark this on your phone</p>
              </div>
            </div>
            <div className="rounded-lg bg-muted p-3 text-xs font-mono break-all text-muted-foreground">
              {window.location.origin}/quick-upload?token={uploadToken}
            </div>
            <Button className="w-full gap-2" onClick={copyLink}>
              {copied ? <><CheckCircle2 className="h-4 w-4" /> Copied!</> : <><Copy className="h-4 w-4" /> Copy Link</>}
            </Button>
            <div className="text-xs text-muted-foreground space-y-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/20 border border-blue-200 p-3">
              <p className="font-semibold text-blue-800 dark:text-blue-300">How to use from WhatsApp:</p>
              <p>1. Open the bill PDF in WhatsApp</p>
              <p>2. Tap the share icon → <strong>Copy to…</strong> or <strong>Open in Browser</strong></p>
              <p>3. Or just open your bookmark and select the PDF</p>
              <p>4. AI scans it instantly → bill appears here ready to save</p>
            </div>
            <Button variant="outline" className="w-full" onClick={() => setShowUploadLink(false)}>Close</Button>
          </div>
        </div>
      )}

      {/* ── Filters ── */}
      <div className="flex flex-wrap gap-2 items-center">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)}
                 placeholder="Search bill #, PO # or supplier..."
                 className="pl-9" data-testid="purchase-search" />
        </div>
        <Select value={supplierFilter} onValueChange={setSupplierFilter}>
          <SelectTrigger className="w-[190px]" data-testid="purchase-supplier-filter">
            <SelectValue placeholder="All suppliers" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All suppliers</SelectItem>
            {supplierOptions.map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[140px]" data-testid="purchase-status-filter">
            <SelectValue placeholder="All status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All status</SelectItem>
            <SelectItem value="unpaid">Unpaid</SelectItem>
            <SelectItem value="partial">Part paid</SelectItem>
            <SelectItem value="paid">Paid</SelectItem>
            <SelectItem value="cancelled">Cancelled</SelectItem>
          </SelectContent>
        </Select>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-[150px]" data-testid="purchase-type-filter">
            <SelectValue placeholder="All types" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            <SelectItem value="purchase">Purchase</SelectItem>
            <SelectItem value="purchase_order">Purchase order</SelectItem>
            <SelectItem value="debit_note">Debit note</SelectItem>
          </SelectContent>
        </Select>
        {warehouseOptions.length > 0 && (
          <Select value={whFilter} onValueChange={setWhFilter}>
            <SelectTrigger className="w-[170px]" data-testid="purchase-warehouse-filter">
              <SelectValue placeholder="All warehouses" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All warehouses</SelectItem>
              {warehouseOptions.map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        {filtersOn && (
          <Button variant="ghost" size="sm" onClick={clearFilters} data-testid="purchase-clear-filters">
            Clear
          </Button>
        )}
      </div>

      {/* What the filtered set is worth — the reason anyone filters. */}
      {!loading && filtersOn && (
        <p className="text-sm text-muted-foreground -mt-2">
          {filtered.length} of {list.length} bills ·{" "}
          <strong className="text-foreground">{inr(filteredTotal)}</strong> total
          {filteredDue > 0 && <> · <strong className="text-rose-600">{inr(filteredDue)}</strong> still payable</>}
        </p>
      )}

      {!loading && (() => {
        const shown = supplierFilter === "all"
          ? advances : advances.filter(a => a.party_name === supplierFilter);
        if (!shown.length) return null;
        return (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 dark:bg-emerald-950/20 dark:border-emerald-900 px-4 py-2.5 text-sm"
            data-testid="supplier-advance-banner">
            <span className="font-semibold text-emerald-700 dark:text-emerald-400">Advance with suppliers</span>
            <span className="text-muted-foreground"> · paid over their bills, adjusts against the next bill</span>
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1">
              {shown.map(a => (
                <button key={a.party_id} type="button"
                  className="hover:underline text-left"
                  onClick={() => setSupplierFilter(a.party_name)}>
                  {a.party_name} <strong className="text-emerald-700 dark:text-emerald-400 font-mono-fin">{inr(a.advance)}</strong>
                </button>
              ))}
            </div>
          </div>
        );
      })()}

      <Card>
        <div className="overflow-x-auto">
          <table className="app-table">
            <thead><tr><th>PO # / Bill #</th><th>Supplier</th><th>Date</th><th>Warehouse</th><th>Type</th><th className="text-right">Taxable</th><th className="text-right">GST</th><th className="text-right">Total</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {loading ? [1,2,3].map(i => <tr key={i}><td colSpan={10}><Skeleton className="h-8 w-full" /></td></tr>) :
                filtered.length === 0 ? <tr><td colSpan={10} className="text-center text-muted-foreground py-8">
                  {list.length ? "No bills match these filters." : "No purchases yet."}
                </td></tr> :
                filtered.map(p => (
                  <tr key={p.id} data-testid={`purchase-row-${p.bill_no}`}
                    className={rowDragId === p.id ? "outline outline-2 outline-dashed outline-indigo-400 bg-indigo-50/60" : ""}
                    onDragOver={(e) => { if (p.status === "cancelled" || !e.dataTransfer.types.includes("Files")) return; e.preventDefault(); setRowDragId(p.id); }}
                    onDragLeave={() => setRowDragId(null)}
                    onDrop={(e) => { if (p.status === "cancelled") return; e.preventDefault(); setRowDragId(null); attachVendorInvoice(p.id, e.dataTransfer.files[0]); }}>
                    <td className="font-mono-fin">
                      {p.po_no && <div className="text-blue-600 font-semibold whitespace-nowrap">{p.po_no}</div>}
                      <div className={p.po_no ? "text-[11px] text-muted-foreground whitespace-nowrap" : "text-blue-600 font-medium"}>{p.po_no ? `Bill #${p.bill_no}` : p.bill_no}</div>
                    </td>
                    <td className="font-medium">{p.party_name}</td>
                    <td className="text-muted-foreground">{fmtDate(p.purchase_date)}</td>
                    <td className="text-muted-foreground text-sm">
                      {p.warehouse_name ? <span className="flex items-center gap-1"><Warehouse className="h-3 w-3" />{p.warehouse_name}</span> : "—"}
                    </td>
                    <td><Badge variant="secondary">{p.type}</Badge></td>
                    <td className="num">{inr(p.totals.taxable_amount)}</td>
                    <td className="num">{inr(p.totals.cgst + p.totals.sgst + p.totals.igst)}</td>
                    <td className="num">
                      <div className="font-semibold">{inr(p.totals.grand_total)}</div>
                      {p.tds_amount > 0 && (
                        <div className="text-[11px] text-muted-foreground whitespace-nowrap" title={`TDS u/s 194Q @ ${p.tds_rate}% deducted`}>
                          − TDS {inr(p.tds_amount)}
                        </div>
                      )}
                      {p.advance_adjusted > 0 && (
                        <div className="text-[11px] text-emerald-700 whitespace-nowrap" title="Knocked off from money already paid to this supplier">
                          Advance adjusted {inr(p.advance_adjusted)}
                        </div>
                      )}
                      {p.excess_paid > 0 && (
                        <div className="text-[11px] font-semibold text-emerald-700 whitespace-nowrap" title="Paid over this bill — kept as advance with the supplier">
                          Excess paid {inr(p.excess_paid)} → advance
                        </div>
                      )}
                      {p.status !== "cancelled" && p.payment_status !== "paid" && (p.tds_amount > 0 || p.paid > 0) && (
                        <div className="text-[11px] font-semibold text-rose-600 whitespace-nowrap">
                          Payable {inr(p.due ?? p.payable)}
                        </div>
                      )}
                    </td>
                    <td>
                      {(p.payment_status || p.status) === "cancelled" ? (
                        <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-slate-100 text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">cancelled</span>
                      ) : p.payment_status === "paid" || p.status === "paid" ? (
                        <span className="text-xs px-2 py-0.5 rounded-full font-semibold bg-violet-100 text-violet-700">✓ Paid</span>
                      ) : p.payment_status === "partial" ? (
                        <span className="text-xs px-2 py-0.5 rounded-full font-semibold bg-amber-100 text-amber-700" title={`Paid ${inr(p.paid)} of ${inr(p.totals?.grand_total)}`}>
                          Partial · due {inr(p.due)}
                        </span>
                      ) : (
                        <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-rose-100 text-rose-600">Unpaid</span>
                      )}
                    </td>
                    <td className="text-right whitespace-nowrap">
                      {/* Same treatment as the sales register: the action you
                          came for stays out, the rest is a named menu, and the
                          column is quiet until the row is hovered. */}
                      <div className="row-actions inline-flex items-center justify-end gap-0.5">
                        {p.status !== "cancelled" && p.status !== "paid" && (
                          <Button size="icon" variant="ghost" title="Record payment"
                            onClick={() => setPayTarget(p)}
                            className="h-7 w-7 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40">
                            <CreditCard className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {p.vendor_invoice_b64 && (
                          <Button size="icon" variant="ghost" title="View vendor invoice"
                            onClick={() => setViewAttachment({ b64: p.vendor_invoice_b64, name: p.vendor_invoice_name || "invoice" })}
                            className="h-7 w-7 text-muted-foreground hover:text-foreground">
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button size="icon" variant="ghost" title="More actions"
                              className="h-7 w-7 text-muted-foreground hover:text-foreground">
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="min-w-[210px] text-sm">
                            {p.status !== "cancelled" && (
                              <DropdownMenuItem onClick={() => openEdit(p)}>
                                <Pencil className="mr-2 h-3.5 w-3.5" /> Edit
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem onClick={() => downloadPdf(p)}>
                              <FileDown className="mr-2 h-3.5 w-3.5" /> Download PDF
                            </DropdownMenuItem>
                            {p.vendor_invoice_b64 ? (
                              <DropdownMenuItem onClick={() => removeAttachment(p.id)}>
                                <X className="mr-2 h-3.5 w-3.5" /> Remove vendor invoice
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem onClick={() => setAttachTarget({ id: p.id, name: p.party_name, bill_no: p.bill_no })}>
                                <Upload className="mr-2 h-3.5 w-3.5" /> Attach vendor invoice
                              </DropdownMenuItem>
                            )}
                            {p.type === "purchase" && p.purchase_category !== "service" && p.status !== "cancelled" && (
                              <DropdownMenuItem onClick={() => nav("/grn", { state: { fromPurchase: p } })}>
                                <PackageCheck className="mr-2 h-3.5 w-3.5" /> Create GRN from this bill
                              </DropdownMenuItem>
                            )}
                            {p.status !== "cancelled" && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem className="text-rose-600 focus:text-rose-600"
                                  onClick={() => setCancelTarget(p)}>
                                  <Ban className="mr-2 h-3.5 w-3.5" /> Cancel bill
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </Card>

      <AlertDialog open={!!cancelTarget} onOpenChange={(o) => { if (!o) setCancelTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel {cancelTarget?.bill_no}?</AlertDialogTitle>
            <AlertDialogDescription>
              The bill will be marked as cancelled. It stays in your records, but stock and GST
              changes are not reversed automatically.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction className="bg-rose-600 hover:bg-rose-700"
              onClick={() => { const t = cancelTarget; setCancelTarget(null); cancelPurchase(t.id); }}>
              Yes, cancel bill
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <PurchaseDialog
        open={open}
        onClose={() => { setOpen(false); setPrefill(null); setEditPurchase(null); }}
        onSaved={load}
        prefill={prefill}
        editDoc={editPurchase}
      />

      {/* Pay button dialog — opens with PO pre-linked */}
      {payTarget && (
        <PaymentDialog
          open={!!payTarget}
          onClose={() => setPayTarget(null)}
          direction="paid"
          defaultPartyId={payTarget.party_id}
          defaultAmount={payTarget.due ?? (payTarget.totals?.grand_total || 0)}
          initialData={{
            direction: "paid",
            party_id: payTarget.party_id,
            amount: payTarget.due ?? (payTarget.totals?.grand_total || 0),
            invoice_id: payTarget.id,
            linked_type: "invoice",
            linked_ref: payTarget.po_no || `PO-${payTarget.bill_no || ""}`,
          }}
          onSaved={() => { setPayTarget(null); load(); }}
        />
      )}

      {/* Vendor invoice upload (drag & drop) */}
      <Dialog open={!!attachTarget} onOpenChange={(o) => { if (!o && !attachUploading) { setAttachTarget(null); setAttachDrag(false); } }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Upload className="h-4 w-4 text-indigo-500" />
              Upload Vendor Invoice
            </DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground -mt-2">
            {attachTarget?.name} · Bill #{attachTarget?.bill_no}
          </p>
          <label
            className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 text-center cursor-pointer transition-colors ${
              attachDrag ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/30" : "border-muted-foreground/30 hover:border-indigo-400 hover:bg-muted/40"
            } ${attachUploading ? "pointer-events-none opacity-70" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setAttachDrag(true); }}
            onDragLeave={() => setAttachDrag(false)}
            onDrop={(e) => { e.preventDefault(); setAttachDrag(false); attachVendorInvoice(attachTarget.id, e.dataTransfer.files[0]); }}
          >
            <input type="file" accept="application/pdf,image/*" className="hidden" disabled={attachUploading}
              onChange={(e) => { attachVendorInvoice(attachTarget.id, e.target.files[0]); e.target.value = ""; }} />
            {attachUploading ? (
              <>
                <Loader2 className="h-10 w-10 text-indigo-500 animate-spin" />
                <span className="text-sm font-medium">Uploading & reading invoice number…</span>
              </>
            ) : (
              <>
                <Upload className={`h-10 w-10 ${attachDrag ? "text-indigo-600" : "text-muted-foreground"}`} />
                <span className="text-sm font-semibold">{attachDrag ? "Drop to upload" : "Drag & drop the invoice here"}</span>
                <span className="text-xs text-muted-foreground">or <span className="text-indigo-600 font-medium underline">browse files</span> · PDF, JPG, PNG · max 5 MB</span>
              </>
            )}
          </label>
          <p className="text-[11px] text-muted-foreground">The invoice number is read from the file and replaces the Bill # on this PO. You can also drop a file directly onto a purchase row.</p>
          <DialogFooter>
            <Button variant="outline" disabled={attachUploading} onClick={() => setAttachTarget(null)}>Cancel</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Vendor invoice viewer */}
      <Dialog open={!!viewAttachment} onOpenChange={() => setViewAttachment(null)}>
        <DialogContent className="max-w-3xl h-[80vh] flex flex-col p-0">
          <DialogHeader className="p-4 pb-0">
            <DialogTitle className="flex items-center gap-2">
              <Paperclip className="h-4 w-4 text-indigo-500" />
              Vendor Invoice — {viewAttachment?.name}
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-auto p-4">
            {viewAttachment?.b64?.startsWith("data:application/pdf") ? (
              <iframe src={viewAttachment.b64} className="w-full h-full min-h-96 rounded border" title="Vendor Invoice" />
            ) : (
              <img src={viewAttachment?.b64} alt="Vendor Invoice" className="max-w-full mx-auto rounded border" />
            )}
          </div>
          <DialogFooter className="p-4 pt-0">
            <Button variant="outline" onClick={() => setViewAttachment(null)}>Close</Button>
            {viewAttachment && (
              <a href={viewAttachment.b64} download={viewAttachment.name}>
                <Button><FileDown className="h-4 w-4 mr-1.5" />Download</Button>
              </a>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ─────────────────────────────────────────────
   Purchase form dialog
───────────────────────────────────────────── */
function PurchaseDialog({ open, onClose, onSaved, prefill, editDoc }) {
  const [suppliers, setSuppliers] = useState([]);
  const [products, setProducts] = useState([]);
  const [banks, setBanks] = useState([]);
  const [branches, setBranches] = useState([]);
  const [warehouses, setWarehouses] = useState([]);

  const [partyId, setPartyId] = useState("");
  const [billNo, setBillNo] = useState("");
  const [date, setDate] = useState(todayISO());
  const [type, setType] = useState("purchase");
  const [items, setItems] = useState([blank()]);
  const [notes, setNotes] = useState("");
  const [bankId, setBankId] = useState("__none__");
  const [branchId, setBranchId] = useState("__none__");
  const [warehouseId, setWarehouseId] = useState("__none__");
  const [gstMode, setGstMode] = useState("exclusive"); // "exclusive" | "inclusive"
  const [showScan, setShowScan] = useState(false);
  const [ewayBillNo, setEwayBillNo] = useState("");
  const [vehicleNo, setVehicleNo] = useState("");
  const [purchaseCategory, setPurchaseCategory] = useState("stock"); // "stock" | "service"

  // TDS state
  const [tdsInfo,    setTdsInfo]    = useState(null);   // vendor YTD info from backend
  const [tdsRate,    setTdsRate]    = useState(0.1);    // default 0.1% (Sec 194Q)
  const [tdsEnabled, setTdsEnabled] = useState(false);  // manual toggle

  useEffect(() => {
    if (!open) return;
    api.get("/parties", { params: { type: "supplier" } }).then(r => setSuppliers(r.data));
    const orgId = localStorage.getItem("be_org_id") || "";
    const mode = localStorage.getItem(`biz_mode_${orgId}`) || "b2b";
    api.get("/products", { params: { mode } }).then(r => setProducts(r.data));
    api.get("/bank-accounts").then(r => setBanks(r.data));
    api.get("/orgs/current/branches").then(r => setBranches((r.data || []).filter(b => b.active))).catch(() => {});
    api.get("/warehouses").then(r => setWarehouses((r.data || []).filter(w => w.active !== false))).catch(() => {});
  }, [open]);

  // Apply editDoc when editing an existing purchase
  useEffect(() => {
    if (!editDoc || !open) return;
    setPartyId(editDoc.party_id || "");
    setBillNo(editDoc.bill_no || "");
    setDate(editDoc.purchase_date || todayISO());
    setType(editDoc.type || "purchase");
    setNotes(editDoc.notes || "");
    setBranchId(editDoc.branch_id || "__none__");
    setWarehouseId(editDoc.warehouse_id || "__none__");
    setEwayBillNo(editDoc.eway_bill_no || "");
    setVehicleNo(editDoc.vehicle_no || "");
    setPurchaseCategory(editDoc.purchase_category || "stock");
    // Reopen an inclusive bill the way it was entered, not as exclusive.
    setGstMode(editDoc.tax_inclusive || editDoc.totals?.tax_inclusive ? "inclusive" : "exclusive");
    if (editDoc.items?.length) {
      setItems(editDoc.items.map(it => ({
        product_id: it.product_id || "",
        name: it.name || "",
        hsn: it.hsn || "",
        qty: it.qty || 1,
        unit: it.unit || "NOS",
        rate: it.rate || 0,
        discount_pct: it.discount_pct || 0,
        gst_rate: it.gst_rate ?? 18,
      })));
    }
  }, [editDoc, open]);

  // Apply prefill from AI scan
  useEffect(() => {
    if (!prefill) return;
    if (prefill.bill_no) setBillNo(prefill.bill_no);
    if (prefill.date) setDate(prefill.date);
    if (prefill.notes) setNotes(prefill.notes);
    if (prefill.items?.length) {
      setItems(prefill.items.map(it => ({
        product_id: "",
        name: it.name || "",
        hsn: it.hsn || "",
        qty: parseFloat(it.qty) || 1,
        unit: it.unit || "NOS",
        rate: parseFloat(it.rate) || 0,
        discount_pct: 0,
        gst_rate: parseFloat(it.gst_rate) || 18,
      })));
    }
  }, [prefill]);

  function blank() {
    return { product_id: "", name: "", hsn: "", qty: 1, unit: "NOS", rate: 0, discount_pct: 0, gst_rate: 18 };
  }

  const setItem = (i, patch) => setItems(prev => prev.map((it, idx) => idx === i ? { ...it, ...patch } : it));

  const pickProduct = (i, pid) => {
    const p = products.find(x => x.id === pid);
    if (!p) return;
    setItem(i, { product_id: p.id, name: p.name, hsn: p.hsn, unit: p.unit, rate: p.purchase_price, gst_rate: p.gst_rate });
  };

  // What has already been bought from this seller this year. When editing a
  // bill, that bill must be left out — otherwise it is counted against itself
  // and appears to have doubled.
  const [partyAdvance, setPartyAdvance] = useState(0);
  useEffect(() => {
    if (!partyId) { setPartyAdvance(0); return; }
    api.get("/purchases/supplier-advances", { params: { party_id: partyId } })
      .then(r => setPartyAdvance(r.data?.total || 0))
      .catch(() => setPartyAdvance(0));
  }, [partyId]);

  useEffect(() => {
    if (!partyId) { setTdsInfo(null); setTdsEnabled(false); return; }
    api.get(`/purchases/vendor-ytd/${partyId}`,
            { params: editDoc?.id ? { exclude_id: editDoc.id } : {} })
      .then(r => setTdsInfo(r.data))
      .catch(() => setTdsInfo(null));
  }, [partyId, editDoc?.id]);

  const totals = useMemo(() => {
    return items.reduce((acc, it) => {
      const { taxable, gst, total } = calcLine(it, gstMode);
      return { taxable: acc.taxable + taxable, gst: acc.gst + gst, total: acc.total + total };
    }, { taxable: 0, gst: 0, total: 0 });
  }, [items, gstMode]);

  // Sec 194Q: the first ₹50 lakh from a seller each year carries no TDS, so
  // only the amount above it is taxed — never the whole bill.
  const TDS_THRESHOLD = 5000000;
  const tds = useMemo(() => {
    const prior = Number(tdsInfo?.ytd_total || 0);
    const current = totals.taxable;
    const cumulative = prior + current;
    if (!tdsEnabled || cumulative <= TDS_THRESHOLD) {
      return { base: 0, amount: 0, exemptHere: current, cumulative, prior };
    }
    const base = Math.min(current, cumulative - TDS_THRESHOLD);
    return {
      base,
      amount: Math.round((base * tdsRate) / 100 * 100) / 100,
      exemptHere: Math.max(0, current - base),
      cumulative,
      prior,
    };
  }, [tdsEnabled, tdsRate, totals.taxable, tdsInfo]);
  const tdsAmount = tds.amount;
  // Whether this bill crosses the line is about the running total, not what
  // was bought before it — a first purchase can be over on its own.
  const overThreshold = tds.cumulative > TDS_THRESHOLD;
  // Switch TDS on once it applies, unless the user has turned it off by hand.
  const tdsTouched = useRef(false);
  useEffect(() => {
    if (!tdsTouched.current) setTdsEnabled(overThreshold);
  }, [overThreshold]);

  const netPayable = totals.total - tdsAmount;

  const applyAiData = (data) => {
    if (data.bill_no) setBillNo(data.bill_no);
    if (data.date) setDate(data.date);
    if (data.notes) setNotes(data.notes);
    if (data.eway_bill_no) setEwayBillNo(data.eway_bill_no);
    if (data.vehicle_no) setVehicleNo(data.vehicle_no);
    if (data.items?.length) {
      setItems(data.items.map(it => ({
        product_id: "",
        name: it.name || "",
        hsn: it.hsn || "",
        qty: parseFloat(it.qty) || 1,
        unit: it.unit || "NOS",
        rate: parseFloat(it.rate) || 0,
        discount_pct: 0,
        gst_rate: parseFloat(it.gst_rate) || 18,
      })));
    }
    setShowScan(false);
    toast.success("Bill data filled from AI scan — review and save");
  };

  const save = async () => {
    if (!partyId || !billNo) { toast.error("Supplier and bill # required"); return; }
    // The supplier's rate is saved as it appears on their bill, with a flag
    // saying whether GST is inside it. Rewriting it into a taxable base made
    // our record disagree with the paper bill it came from.
    const normalizedItems = items;
    const payload = {
      party_id: partyId, bill_no: billNo, purchase_date: date,
      items: normalizedItems, notes, type,
      bank_account_id: (bankId && bankId !== "__none__") ? bankId : null,
      branch_id: (branchId && branchId !== "__none__") ? branchId : "",
      warehouse_id: (warehouseId && warehouseId !== "__none__") ? warehouseId : "",
      eway_bill_no: ewayBillNo || "",
      vehicle_no: vehicleNo || "",
      purchase_category: purchaseCategory,
      tax_inclusive: gstMode === "inclusive",
      tds_rate: tdsEnabled ? tdsRate : 0,
      tds_amount: tdsEnabled ? tdsAmount : 0,
    };
    try {
      if (editDoc) {
        await api.put(`/purchases/${editDoc.id}`, payload);
        toast.success("Purchase bill updated");
      } else {
        const { data } = await api.post("/purchases", payload);
        if (data?.advance_adjusted > 0) {
          toast.success("Purchase bill saved", {
            description: `${inr(data.advance_adjusted)} adjusted from supplier advance · ${data.due > 0 ? `${inr(data.due)} still payable` : "fully paid"}`,
            duration: 7000,
          });
        } else {
          toast.success("Purchase bill saved");
        }
      }
      handleClose();
      onSaved();
    } catch (e) { toast.error(e?.response?.data?.detail || "Failed to save"); }
  };

  const handleClose = () => {
    setPartyId(""); setBillNo(""); setDate(todayISO()); setType("purchase");
    setItems([blank()]); setNotes(""); setBankId("__none__"); setBranchId("__none__"); setWarehouseId("__none__");
    setGstMode("exclusive"); setShowScan(false);
    setEwayBillNo(""); setVehicleNo(""); setPurchaseCategory("stock");
    setTdsInfo(null); setTdsEnabled(false); setTdsRate(0.1);
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-5xl sm:w-[calc(100vw-2rem)]" data-testid="purchase-dialog">
        <DialogHeader>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <DialogTitle>{editDoc ? `Edit Bill — ${editDoc.bill_no}` : "New Purchase Bill"}</DialogTitle>
            {!showScan && (
              <Button size="sm" variant="outline" onClick={() => setShowScan(true)} className="gap-1.5 text-xs sm:mr-6">
                <ScanLine className="h-3.5 w-3.5" /> Upload & Scan Bill
              </Button>
            )}
          </div>
        </DialogHeader>

        {/* AI Scan panel — shown inline when triggered */}
        {showScan && (
          <AiScanPanel onUseData={applyAiData} onCancel={() => setShowScan(false)} />
        )}

        {/* Header fields */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="space-y-1.5 col-span-2">
            <Label>Supplier *</Label>
            <PartySelect
              parties={suppliers} value={partyId} onChange={setPartyId}
              role="supplier" testId="purchase-supplier-select"
              onCreated={(p) => setSuppliers(prev => [...prev, p])} />
          </div>
          <div className="space-y-1.5">
            <Label>Bill #</Label>
            <Input value={billNo} onChange={(e) => setBillNo(e.target.value)} data-testid="purchase-bill-input" />
          </div>
          <div className="space-y-1.5">
            <Label>Date</Label>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="purchase-date-input" />
          </div>
          <div className="space-y-1.5">
            <Label>Type</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger data-testid="purchase-type-select"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="purchase">Purchase</SelectItem>
                <SelectItem value="debit_note">Debit Note</SelectItem>
                <SelectItem value="purchase_return">Purchase Return</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Payment Bank</Label>
            <Select value={bankId} onValueChange={setBankId}>
              <SelectTrigger data-testid="purchase-bank-select"><SelectValue placeholder="No bank / cash" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">No bank / cash</SelectItem>
                {banks.map(b => <SelectItem key={b.id} value={b.id}>{b.bank_name} — {b.account_no}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {branches.length > 0 && (
            <div className="space-y-1.5 col-span-2">
              <Label>Receiving Branch / GSTIN</Label>
              <Select value={branchId} onValueChange={setBranchId}>
                <SelectTrigger data-testid="purchase-branch-select"><SelectValue placeholder="HO — Primary GSTIN (default)" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">HO — Primary GSTIN</SelectItem>
                  {branches.map(b => (
                    <SelectItem key={b.id} value={b.id}>{b.name} — {b.state}{b.gstin ? ` · ${b.gstin}` : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {/* Warehouse — always shown for stock purchases */}
          {purchaseCategory === "stock" && (
            <div className="space-y-1.5 col-span-2">
              <Label className="flex items-center gap-1.5"><Warehouse className="h-3.5 w-3.5" /> Receiving Warehouse</Label>
              <Select value={warehouseId} onValueChange={setWarehouseId}>
                <SelectTrigger><SelectValue placeholder="Select warehouse (optional)" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">— No specific warehouse —</SelectItem>
                  {warehouses.length === 0
                    ? <SelectItem value="_loading" disabled>Loading warehouses…</SelectItem>
                    : warehouses.map(w => <SelectItem key={w.id} value={w.id}>{w.name}{w.branch_name ? ` · ${w.branch_name}` : ""}</SelectItem>)
                  }
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Selecting a warehouse enables quick GRN creation from this purchase bill.</p>
            </div>
          )}
          {purchaseCategory === "stock" && (<>
            <div className="space-y-1.5 col-span-1 md:col-span-2">
              <Label>e-Way Bill No</Label>
              <Input value={ewayBillNo} onChange={(e) => setEwayBillNo(e.target.value)} placeholder="e.g. 282235713434" data-testid="purchase-eway-input" />
            </div>
            <div className="space-y-1.5 col-span-1 md:col-span-2">
              <Label>Vehicle No</Label>
              <Input value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value)} placeholder="e.g. TN34MB4437" data-testid="purchase-vehicle-input" />
            </div>
          </>)}
        </div>

        {/* Line items */}
        <div>
          {/* Category + GST mode toggles */}
          <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Line Items</span>
              <div className="flex rounded-md border overflow-hidden text-xs">
                <button type="button" onClick={() => setPurchaseCategory("stock")}
                  className={`px-3 py-1.5 font-medium transition-colors ${purchaseCategory === "stock" ? "bg-blue-600 text-white" : "text-muted-foreground hover:bg-muted/50"}`}>
                  Stock / Inventory
                </button>
                <button type="button" onClick={() => setPurchaseCategory("service")}
                  className={`px-3 py-1.5 font-medium transition-colors border-l ${purchaseCategory === "service" ? "bg-violet-600 text-white" : "text-muted-foreground hover:bg-muted/50"}`}>
                  Service / Expense
                </button>
              </div>
            </div>
            <div className="flex rounded-md border overflow-hidden text-xs">
              <button
                type="button"
                onClick={() => setGstMode("exclusive")}
                className={`px-3 py-1.5 font-medium transition-colors ${gstMode === "exclusive"
                  ? "text-white"
                  : "text-muted-foreground hover:bg-muted/50"}`}
                style={gstMode === "exclusive" ? { background: "hsl(var(--tally-green))" } : {}}>
                GST Exclusive
              </button>
              <button
                type="button"
                onClick={() => setGstMode("inclusive")}
                className={`px-3 py-1.5 font-medium transition-colors border-l ${gstMode === "inclusive"
                  ? "text-white"
                  : "text-muted-foreground hover:bg-muted/50"}`}
                style={gstMode === "inclusive" ? { background: "hsl(var(--tally-green))" } : {}}>
                GST Inclusive
              </button>
            </div>
          </div>
          {purchaseCategory === "stock" && (
            <p className="text-xs text-muted-foreground mb-2">Stock levels will be updated when this bill is saved.</p>
          )}
          {purchaseCategory === "service" && (
            <p className="text-xs text-muted-foreground mb-2">Service / expense purchase — no stock movement.</p>
          )}

          <div className="hidden sm:block overflow-x-auto rounded-lg border">
            <table className="app-table">
              <thead>
                <tr>
                  <th>{purchaseCategory === "stock" ? "Product" : "Description"}</th>
                  {purchaseCategory === "stock" && <th>HSN</th>}
                  <th>Qty</th>
                  <th>Rate {gstMode === "inclusive" ? <span className="font-normal opacity-60">(incl. GST)</span> : <span className="font-normal opacity-60">(excl. GST)</span>}</th>
                  <th>GST %</th>
                  <th className="text-right">Amount</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {items.map((it, i) => {
                  const { taxable, gst, total } = calcLine(it, gstMode);
                  return (
                    <tr key={i}>
                      <td>
                        {purchaseCategory === "stock" && (
                          <Select value={it.product_id} onValueChange={(v) => pickProduct(i, v)}>
                            <SelectTrigger className="h-9 w-full min-w-[11rem]"><SelectValue placeholder="Pick product" /></SelectTrigger>
                            <SelectContent>
                              {products.length === 0 && (
                                <div className="px-3 py-2 text-xs text-muted-foreground max-w-[16rem]">
                                  No products in this business profile yet. Add them under Products &amp; Stock,
                                  or just type the item name here — the bill still saves, only stock won't move.
                                </div>
                              )}
                              {products.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        )}
                        <Input className={`h-8 text-xs ${purchaseCategory === "stock" ? "mt-1" : ""}`} placeholder={purchaseCategory === "stock" ? "Or type name" : "Service / expense description"} value={it.name} onChange={(e) => setItem(i, { name: e.target.value })} />
                      </td>
                      {purchaseCategory === "stock" && <td><Input className="w-20 h-9" value={it.hsn} onChange={(e) => setItem(i, { hsn: e.target.value })} /></td>}
                      <td><Input className="w-20 h-9" type="number" value={it.qty} onChange={(e) => setItem(i, { qty: parseFloat(e.target.value || 0) })} /></td>
                      <td>
                        <Input className="w-28 h-9" type="number" value={it.rate} onChange={(e) => setItem(i, { rate: parseFloat(e.target.value || 0) })} />
                        {gstMode === "inclusive" && it.gst_rate > 0 && (
                          <div className="text-[10px] text-muted-foreground mt-0.5">
                            Taxable: ₹{taxable.toFixed(2)} | GST: ₹{gst.toFixed(2)}
                          </div>
                        )}
                      </td>
                      <td>
                        <Select value={String(it.gst_rate)} onValueChange={(v) => setItem(i, { gst_rate: parseFloat(v) })}>
                          <SelectTrigger className="h-9 w-20"><SelectValue /></SelectTrigger>
                          <SelectContent>{[0, 5, 12, 18, 28].map(r => <SelectItem key={r} value={String(r)}>{r}%</SelectItem>)}</SelectContent>
                        </Select>
                      </td>
                      <td className="text-right font-mono-fin text-sm">{inr(total)}</td>
                      <td>
                        <Button size="icon" variant="ghost" onClick={() => setItems(items.filter((_, idx) => idx !== i))}>
                          <Trash2 className="h-4 w-4 text-rose-500" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* Phone: one card per line, fields stacked — no sideways scrolling. */}
          <div className="sm:hidden space-y-3">
            {items.map((it, i) => {
              const { taxable, gst, total } = calcLine(it, gstMode);
              return (
                <div key={i} className="rounded-lg border p-3 space-y-2" data-testid={`purchase-line-card-${i}`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-muted-foreground">Item {i + 1}</span>
                    <Button size="icon" variant="ghost" className="h-7 w-7 -mr-1"
                      onClick={() => setItems(items.filter((_, idx) => idx !== i))}>
                      <Trash2 className="h-4 w-4 text-rose-500" />
                    </Button>
                  </div>
                  {purchaseCategory === "stock" && (
                    <Select value={it.product_id} onValueChange={(v) => pickProduct(i, v)}>
                      <SelectTrigger className="h-10"><SelectValue placeholder="Pick product" /></SelectTrigger>
                      <SelectContent>
                        {products.length === 0 && (
                          <div className="px-3 py-2 text-xs text-muted-foreground max-w-[16rem]">
                            No products in this business profile yet. Type the item name below — the bill still saves, only stock won't move.
                          </div>
                        )}
                        {products.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                  <Input className="h-10" placeholder={purchaseCategory === "stock" ? "Or type name" : "Service / expense description"}
                    value={it.name} onChange={(e) => setItem(i, { name: e.target.value })} />
                  <div className="grid grid-cols-2 gap-2">
                    {purchaseCategory === "stock" && (
                      <div className="space-y-1">
                        <Label className="text-xs">HSN</Label>
                        <Input className="h-10" value={it.hsn} onChange={(e) => setItem(i, { hsn: e.target.value })} />
                      </div>
                    )}
                    <div className="space-y-1">
                      <Label className="text-xs">Qty</Label>
                      <Input className="h-10" type="number" inputMode="decimal" value={it.qty}
                        onChange={(e) => setItem(i, { qty: parseFloat(e.target.value || 0) })} />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Rate {gstMode === "inclusive" ? "(incl. GST)" : "(excl. GST)"}</Label>
                      <Input className="h-10" type="number" inputMode="decimal" value={it.rate}
                        onChange={(e) => setItem(i, { rate: parseFloat(e.target.value || 0) })} />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">GST %</Label>
                      <Select value={String(it.gst_rate)} onValueChange={(v) => setItem(i, { gst_rate: parseFloat(v) })}>
                        <SelectTrigger className="h-10"><SelectValue /></SelectTrigger>
                        <SelectContent>{[0, 5, 12, 18, 28].map(r => <SelectItem key={r} value={String(r)}>{r}%</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="flex justify-between items-baseline pt-1 border-t text-sm">
                    <span className="text-muted-foreground text-xs">
                      {gstMode === "inclusive" && it.gst_rate > 0 ? `Taxable ₹${taxable.toFixed(2)} · GST ₹${gst.toFixed(2)}` : "Amount"}
                    </span>
                    <span className="font-mono-fin font-semibold">{inr(total)}</span>
                  </div>
                </div>
              );
            })}
          </div>
          <Button variant="outline" size="sm" onClick={() => setItems([...items, blank()])} className="mt-2" data-testid="purchase-add-line">
            <Plus className="h-3.5 w-3.5 mr-1" /> Add line
          </Button>
        </div>

        {/* TDS Banner */}
        {partyId && tdsInfo && (
          <div className={`rounded-lg border px-4 py-3 text-sm ${
            overThreshold
              ? "bg-amber-50 border-amber-300 dark:bg-amber-950/30 dark:border-amber-700"
              : "bg-blue-50 border-blue-200 dark:bg-blue-950/20 dark:border-blue-800"
          }`}>
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="flex items-start gap-2">
                {overThreshold
                  ? <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
                  : <Info className="h-4 w-4 text-blue-500 mt-0.5 shrink-0" />}
                <div>
                  {overThreshold ? (
                    <>
                      <p className="font-semibold text-amber-800 dark:text-amber-300">
                        TDS Applicable — Sec 194Q
                      </p>
                      <p className="text-amber-700 dark:text-amber-400 text-xs mt-0.5">
                        Bought from this seller before this bill:{" "}
                        <strong>{inr(tdsInfo.ytd_total)}</strong>
                        {tdsInfo.tds_opening_balance > 0 && (
                          <span className="ml-1">(incl. {inr(tdsInfo.tds_opening_balance)} opening)</span>
                        )}
                        {". "}With this bill it is <strong>{inr(tds.cumulative)}</strong>.
                      </p>
                      <p className="text-amber-700 dark:text-amber-400 text-xs mt-1">
                        The first <strong>₹50,00,000</strong> each year carries no TDS
                        {tds.exemptHere > 0
                          ? <> — {inr(tds.exemptHere)} of this bill falls inside it</>
                          : <> and was already used up</>}
                        , so TDS @ {tdsRate}% applies to <strong>{inr(tds.base)}</strong>.
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="font-medium text-blue-700 dark:text-blue-300">
                        TDS threshold not yet reached
                      </p>
                      <p className="text-blue-600 dark:text-blue-400 text-xs mt-0.5">
                        Bought from this seller: <strong>{inr(tds.cumulative)}</strong>{" "}
                        including this bill
                        {tdsInfo.tds_opening_balance > 0 && (
                          <span className="ml-1">(incl. {inr(tdsInfo.tds_opening_balance)} opening)</span>
                        )}
                        · {inr(Math.max(0, TDS_THRESHOLD - tds.cumulative))} more before
                        TDS starts at ₹50,00,000.
                      </p>
                    </>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs text-muted-foreground">TDS Rate %</span>
                <input
                  type="number" step="0.01" min="0" max="10"
                  value={tdsRate}
                  onChange={e => setTdsRate(parseFloat(e.target.value) || 0)}
                  className="w-16 text-sm border rounded px-2 py-1 text-right"
                  disabled={!tdsEnabled}
                />
                <button
                  type="button"
                  onClick={() => { tdsTouched.current = true; setTdsEnabled(v => !v); }}
                  className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                    tdsEnabled
                      ? "bg-amber-600 text-white border-amber-600"
                      : "bg-white text-muted-foreground border-border dark:bg-zinc-800"
                  }`}>
                  {tdsEnabled ? "TDS ON" : "TDS OFF"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Notes + Bill breakdown */}
        <div className="flex flex-col-reverse sm:flex-row sm:justify-between sm:items-start gap-4">
          <Textarea placeholder="Notes" rows={2} className="w-full sm:max-w-xs text-sm" value={notes} onChange={(e) => setNotes(e.target.value)} />

          <div className="w-full sm:w-auto sm:min-w-[280px] rounded-lg border text-sm overflow-hidden">
            <div className="flex justify-between px-4 py-2 border-b">
              <span className="text-muted-foreground">Taxable Amount</span>
              <span className="font-mono-fin">{inr(totals.taxable)}</span>
            </div>
            <div className="flex justify-between px-4 py-2 border-b">
              <span className="text-muted-foreground">GST</span>
              <span className="font-mono-fin">{inr(totals.gst)}</span>
            </div>
            <div className="flex justify-between px-4 py-2 border-b">
              <span className="text-muted-foreground font-medium">Bill Total</span>
              <span className="font-mono-fin font-semibold">{inr(totals.total)}</span>
            </div>
            {tdsEnabled && tdsAmount > 0 && (
              <div className="flex justify-between px-4 py-2 border-b bg-amber-50 dark:bg-amber-950/20">
                <span className="text-amber-700 dark:text-amber-400">
                  TDS Deducted ({tdsRate}% on {inr(tds.base)})
                </span>
                <span className="font-mono-fin text-amber-700 dark:text-amber-400">− {inr(tdsAmount)}</span>
              </div>
            )}
            <div className="flex justify-between px-4 py-2.5 font-semibold"
              style={{ background: "hsl(var(--tally-green-light))" }}>
              <span style={{ color: "hsl(var(--tally-green))" }}>
                {tdsEnabled && tdsAmount > 0 ? "Net Payable" : "Bill Total"}
              </span>
              <span className="font-mono-fin text-lg" style={{ color: "hsl(var(--tally-green))" }}>
                {inr(netPayable)}
              </span>
            </div>
            {!editDoc && partyAdvance > 0 && netPayable > 0 && (
              <div className="flex justify-between px-4 py-2 border-t text-sm bg-emerald-50 dark:bg-emerald-950/20"
                data-testid="purchase-advance-adjust">
                <span className="text-emerald-700 dark:text-emerald-400">
                  Advance with supplier ({inr(partyAdvance)}) — adjusted on save
                </span>
                <span className="font-mono-fin text-emerald-700 dark:text-emerald-400">
                  − {inr(Math.min(partyAdvance, netPayable))}
                </span>
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={handleClose}>Cancel</Button>
          <Button className="bg-blue-600 hover:bg-blue-700" onClick={save} data-testid="purchase-save-button">Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
