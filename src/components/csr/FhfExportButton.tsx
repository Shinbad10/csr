"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, Building2, Check, ChevronDown, FileArchive, FileSpreadsheet, FileText, Loader2, MapPin, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/providers/ToastProvider";

/*
  Nút "Xuất FHF" (trang Đợt khám):
  - Danh sách FHF: chọn định dạng (Excel / Word) + cách gom (theo xã / theo địa điểm), rồi chọn MỘT xã hoặc
    MỘT địa điểm — các đợt của nơi đó trong danh sách đang lọc gộp thành một danh sách.
  - Báo cáo số liệu: mẫu báo cáo của bệnh viện gửi FHF, cho đúng xã / địa điểm đã chọn (đếm Nam / Nữ theo cột FHF).
*/

export interface FhfDot {
  id: string;
  xa?: string | null;
  diaDiem?: string | null;
  _count?: { hoSo: number };
}

type DinhDang = "excel" | "word";
/** Khoá của lựa chọn "Tất cả" — xuất mỗi xã / địa điểm một file, nén ZIP */
const TAT_CA = "__tat_ca__";
type Gom = "xa" | "diaDiem";

const boXa = (v?: string | null) => (v || "").trim().replace(/^xã\s+/i, "");
const khoa = (v: string) => v.toLowerCase().normalize("NFC");
/** Bỏ dấu để tìm "an hiep" ra "An Hiệp" */
const boDau = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();

const BTN =
  "inline-flex items-center gap-1.5 h-8 px-3 rounded-[6px] border border-[var(--navy)]/20 bg-[var(--navy-50)] text-[12px] font-semibold text-[var(--navy)] hover:bg-[var(--navy)] hover:border-[var(--navy)] hover:text-white transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap";

function Nhan({ children, id, phai }: { children: React.ReactNode; id?: string; phai?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between mb-1.5">
      <span id={id} className="text-[12px] font-semibold text-[var(--ink-soft)]">{children}</span>
      {phai}
    </div>
  );
}

function Segmented<T extends string>({ value, onChange, options }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: string; icon: React.ElementType }[];
}) {
  return (
    <div className="grid grid-cols-2 gap-1 p-1 rounded-[8px] bg-[var(--surface-soft)] border border-[var(--line)]">
      {options.map((o) => {
        const Icon = o.icon;
        const on = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.value)}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 h-8 rounded-[6px] text-[13px] font-semibold transition-colors cursor-pointer",
              on ? "bg-[var(--surface)] text-[var(--navy)] shadow-xs ring-1 ring-[var(--navy)]/25" : "text-[var(--ink-soft)] hover:text-[var(--ink)]",
            )}
          >
            <Icon className="w-4 h-4" aria-hidden="true" />
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Tải file từ /api/csr/export, lấy tên file theo Content-Disposition. */
async function taiFile(qs: URLSearchParams, tenDuPhong: string) {
  const res = await fetch(`/api/csr/export?${qs.toString()}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Không thể xuất file");
  }
  const star = (res.headers.get("Content-Disposition") || "").match(/filename\*=UTF-8''([^;]+)/i);
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = star ? decodeURIComponent(star[1]) : tenDuPhong;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function FhfExportButton({ dots, rangeText }: { dots: FhfDot[]; rangeText: string }) {
  const { addToast } = useToast();
  const [open, setOpen] = useState(false);
  const [dinhDang, setDinhDang] = useState<DinhDang>("excel");
  const [gom, setGom] = useState<Gom>("xa");
  const [chon, setChon] = useState("");
  const [tim, setTim] = useState("");
  const [busy, setBusy] = useState<"ds" | "bc" | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("mousedown", h);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("mousedown", h); window.removeEventListener("keydown", esc); };
  }, [open]);

  // Xã / địa điểm có trong các đợt đang hiển thị
  const nhom = useMemo(() => {
    const m = new Map<string, { ten: string; label: string; ids: string[]; bn: number }>();
    for (const d of dots) {
      const ten = gom === "xa" ? boXa(d.xa) : (d.diaDiem || "").trim();
      if (!ten) continue;
      const k = khoa(ten);
      const g = m.get(k) ?? { ten, label: gom === "xa" ? `Xã ${ten}` : ten, ids: [], bn: 0 };
      g.ids.push(d.id);
      g.bn += d._count?.hoSo ?? 0;
      m.set(k, g);
    }
    return [...m.entries()].map(([k, g]) => ({ key: k, ...g })).sort((a, b) => a.ten.localeCompare(b.ten, "vi"));
  }, [dots, gom]);

  const hienThi = useMemo(() => {
    const q = boDau(tim.trim());
    return q ? nhom.filter((g) => boDau(g.ten).includes(q)) : nhom;
  }, [nhom, tim]);

  const tenGom = gom === "xa" ? "xã" : "địa điểm";
  const laTatCa = chon === TAT_CA;
  const dangChon = laTatCa
    ? nhom.length
      ? { key: TAT_CA, ten: `Tất cả ${nhom.length} ${tenGom}`, label: `tất cả ${nhom.length} ${tenGom}`, ids: nhom.flatMap((g) => g.ids), bn: nhom.reduce((a, g) => a + g.bn, 0) }
      : null
    : nhom.find((g) => g.key === chon) ?? null;
  /** Tham số chung: các đợt đã chọn (+ toanBo khi chọn Tất cả) */
  const thamSo = (extra: Record<string, string>) => {
    const qs = new URLSearchParams({ ...extra, gom, buoiKhamIds: dangChon!.ids.join(",") });
    if (laTatCa) qs.set("toanBo", "1");
    return qs;
  };

  const xuatDanhSach = async () => {
    if (!dangChon || busy) return;
    setBusy("ds");
    try {
      const ext = laTatCa ? "zip" : dinhDang === "excel" ? "xlsx" : "docx";
      await taiFile(thamSo({ format: dinhDang === "excel" ? "fhfExcel" : "fhf" }), `Mau_FHF_${dangChon.label.replace(/\s+/g, "_")}.${ext}`);
      addToast({
        type: "success",
        title: dinhDang === "excel" ? "Xuất Excel thành công" : "Xuất Word thành công",
        message: laTatCa
          ? `Danh sách FHF ${dangChon.label} — mỗi ${tenGom} một file, nén ZIP`
          : `Mẫu FHF ${dangChon.label} — ${dangChon.ids.length} đợt, ${dangChon.bn} bệnh nhân`,
      });
      setOpen(false);
    } catch (e) {
      addToast({ type: "error", title: "Lỗi xuất FHF", message: e instanceof Error ? e.message : "Có lỗi xảy ra" });
    } finally {
      setBusy(null);
    }
  };

  const xuatBaoCao = async () => {
    if (!dangChon || busy) return;
    setBusy("bc");
    try {
      await taiFile(
        thamSo({ format: "fhfBaoCao", dinhDang }),
        `Bao_cao_so_lieu_${dangChon.ten.replace(/\s+/g, "_")}.${laTatCa ? "zip" : dinhDang === "excel" ? "xlsx" : "docx"}`,
      );
      addToast({
        type: "success",
        title: "Đã xuất báo cáo số liệu",
        message: laTatCa
          ? `Báo cáo ${dangChon.label} — mỗi ${tenGom} một file (${dinhDang === "excel" ? "Excel" : "Word"}), nén ZIP`
          : `${dangChon.label} — ${dangChon.bn} bệnh nhân (${dinhDang === "excel" ? "Excel" : "Word"})`,
      });
      setOpen(false);
    } catch (e) {
      addToast({ type: "error", title: "Lỗi xuất báo cáo", message: e instanceof Error ? e.message : "Có lỗi xảy ra" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title="Xuất danh sách / báo cáo theo mẫu The Fred Hollows Foundation"
        className={cn(BTN, open && "bg-[var(--navy)] text-white border-[var(--navy)]")}
      >
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" aria-hidden="true" />}
        Xuất FHF
        <ChevronDown className={cn("w-3.5 h-3.5 transition-transform", open && "rotate-180")} aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1 w-[360px] bg-[var(--surface)] border border-[var(--line-strong)] rounded-[10px] shadow-[var(--shadow-lg)] z-50 animate-dropdown overflow-hidden">
          {/* ── Danh sách FHF ── */}
          <div className="p-3.5 space-y-3.5">
            <div>
              <Nhan>Định dạng</Nhan>
              <Segmented<DinhDang>
                value={dinhDang}
                onChange={setDinhDang}
                options={[
                  { value: "excel", label: "Excel", icon: FileSpreadsheet },
                  { value: "word", label: "Word", icon: FileText },
                ]}
              />
            </div>

            <div>
              <Nhan>Xuất theo</Nhan>
              <Segmented<Gom>
                value={gom}
                onChange={(v) => { setGom(v); setChon(""); setTim(""); }}
                options={[
                  { value: "xa", label: "Theo xã", icon: Building2 },
                  { value: "diaDiem", label: "Theo địa điểm", icon: MapPin },
                ]}
              />
            </div>

            <div>
              <Nhan id="fhf-chon-nhan" phai={nhom.length > 0 && <span className="text-[11.5px] text-[var(--mute)] tabular-nums">{nhom.length} {tenGom}</span>}>
                Chọn {tenGom}
              </Nhan>
              {nhom.length ? (
                <div className="rounded-[8px] border border-[var(--line-strong)] overflow-hidden">
                  {nhom.length > 6 && (
                    <div className="relative border-b border-[var(--line)]">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--mute)]" aria-hidden="true" />
                      <input
                        type="search"
                        value={tim}
                        onChange={(e) => setTim(e.target.value)}
                        placeholder={`Tìm ${tenGom}…`}
                        aria-label={`Tìm ${tenGom}`}
                        className="w-full h-9 pl-9 pr-3 bg-transparent text-[13px] text-[var(--ink)] placeholder:text-[var(--mute)] outline-none"
                      />
                    </div>
                  )}
                  <div role="listbox" aria-labelledby="fhf-chon-nhan" className="max-h-[236px] overflow-y-auto overscroll-contain p-1">
                    {nhom.length > 1 && !tim.trim() && (
                      <button
                        type="button"
                        role="option"
                        aria-selected={laTatCa}
                        onClick={() => setChon(TAT_CA)}
                        className={cn(
                          "w-full flex items-center gap-2 h-9 px-2.5 mb-1 rounded-[6px] text-left transition-colors cursor-pointer border-b border-[var(--line-soft)]",
                          laTatCa ? "bg-[var(--navy)] text-white border-transparent" : "text-[var(--navy)] hover:bg-[var(--navy-50)]",
                        )}
                      >
                        <FileArchive className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span className="flex-1 min-w-0 truncate text-[13px] font-semibold">Tất cả {nhom.length} {tenGom}</span>
                        <span className={cn("shrink-0 text-[12.5px] tabular-nums", laTatCa ? "text-white" : "text-[var(--ink-soft)]")}>
                          {nhom.reduce((a, g) => a + g.bn, 0)} BN
                        </span>
                        <Check className={cn("w-4 h-4 shrink-0", laTatCa ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                      </button>
                    )}
                    {hienThi.map((g) => {
                      const on = g.key === chon;
                      return (
                        <button
                          key={g.key}
                          type="button"
                          role="option"
                          aria-selected={on}
                          onClick={() => setChon(g.key)}
                          title={g.label}
                          className={cn(
                            "w-full flex items-center gap-2 h-9 px-2.5 rounded-[6px] text-left transition-colors cursor-pointer",
                            on ? "bg-[var(--navy)] text-white" : "text-[var(--ink)] hover:bg-[var(--surface-soft)]",
                          )}
                        >
                          <span className="flex-1 min-w-0 truncate text-[13px] font-medium">{g.ten}</span>
                          {g.ids.length > 1 && (
                            <span className={cn("shrink-0 text-[11px] font-semibold px-1.5 py-px rounded", on ? "bg-white/20 text-white" : "bg-[var(--line-soft)] text-[var(--ink-soft)]")}>
                              {g.ids.length} đợt
                            </span>
                          )}
                          <span className={cn("shrink-0 w-[58px] text-right text-[12.5px] tabular-nums", on ? "text-white" : "text-[var(--ink-soft)]")}>
                            {g.bn} BN
                          </span>
                          <Check className={cn("w-4 h-4 shrink-0", on ? "opacity-100" : "opacity-0")} aria-hidden="true" />
                        </button>
                      );
                    })}
                    {!hienThi.length && <p className="px-2 py-4 text-center text-[12.5px] text-[var(--mute)]">Không tìm thấy “{tim.trim()}”</p>}
                  </div>
                </div>
              ) : (
                <p className="text-[12.5px] text-[var(--mute)]">Không có đợt khám nào trong {rangeText}.</p>
              )}
              <p className="mt-1.5 text-[11.5px] text-[var(--mute)]">Các đợt trong {rangeText} gộp thành một danh sách.</p>
            </div>

            {dangChon ? (
              <div className="space-y-2">
                <div className="text-[12px] text-[var(--ink-soft)] truncate">
                  {laTatCa ? (
                    <>Mỗi {tenGom} một file, nén <b className="text-[var(--ink)]">ZIP</b> · {dangChon.ids.length} đợt · {dangChon.bn} BN</>
                  ) : (
                    <>Đã chọn <b className="text-[var(--ink)]">{dangChon.label}</b> · {dangChon.ids.length} đợt · {dangChon.bn} BN</>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={xuatDanhSach}
                    disabled={!!busy}
                    className="btn-primary inline-flex items-center justify-center gap-1.5 h-9 rounded-[8px] text-[13px] font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {busy === "ds" ? <Loader2 className="w-4 h-4 animate-spin" /> : dinhDang === "excel" ? <FileSpreadsheet className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                    Danh sách FHF
                  </button>
                  <button
                    type="button"
                    onClick={xuatBaoCao}
                    disabled={!!busy}
                    className="inline-flex items-center justify-center gap-1.5 h-9 rounded-[8px] border border-[var(--navy)]/30 bg-[var(--surface)] text-[13px] font-semibold text-[var(--navy)] hover:bg-[var(--navy-50)] transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {busy === "bc" ? <Loader2 className="w-4 h-4 animate-spin" /> : <BarChart3 className="w-4 h-4" aria-hidden="true" />}
                    Báo cáo số liệu
                  </button>
                </div>
              </div>
            ) : (
              <div className="h-9 flex items-center justify-center rounded-[8px] bg-[var(--surface-soft)] border border-dashed border-[var(--line-strong)] text-[12.5px] text-[var(--mute)]">
                Chọn một {tenGom} để xuất danh sách hoặc báo cáo
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
