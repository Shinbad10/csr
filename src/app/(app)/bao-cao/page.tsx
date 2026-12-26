"use client";

import { useEffect, useState, useCallback } from "react";
import PageHeader from "@/components/layout/PageHeader";
import {
  Loader2,
  Download,
  Users,
  Calendar,
  HeartHandshake,
  Activity,
  CheckCircle2,
  FileSpreadsheet,
  ShieldCheck,
  TrendingUp,
  Stethoscope,
  MapPin,
  FileDown,
  ChevronRight,
  UserCheck,
  Eye,
  Filter,
  ShieldAlert,
  CalendarHeart,
  PhoneCall,
  Sparkles,
  RefreshCw,
  UserX,
  Building2,
  Scissors,
} from "lucide-react";
import { useToast } from "@/components/providers/ToastProvider";
import { STATUS, statusOf, fmtDate, TVV_TRONG } from "@/lib/csr";
import { Donut, BarChart, CHART_COLORS, type Slice } from "@/components/charts";
import DateRangeFilter, { resolvePreset, fmtDmy, type DateRange } from "@/components/csr/DateRangeFilter";
import dynamic from "next/dynamic";
import { cn } from "@/lib/utils";
import type { ReportModalTarget } from "@/components/csr/ReportDetailModal";
// Modal chi tiết (bảng + xuất Excel) chỉ cần khi bấm vào số liệu — tách khỏi lần tải trang
const ReportDetailModal = dynamic(() => import("@/components/csr/ReportDetailModal"), { ssr: false });
import AnimatedNumber from "@/components/csr/AnimatedNumber";

interface CaMoTheoNgayMo {
  daTai: boolean;
  phaco: number;
  mong: number;
  khac: number;
  tong: number;
  theoNgay: { ngay: string; phaco: number; mong: number; khac: number }[];
}

/* Ca mổ trong kỳ theo NGÀY MỔ — cùng cách đếm với báo cáo Excel của bệnh viện (Phaco CSR / Mộng CSR). */
function CaMoTheoNgayMoCard({ data }: { data: CaMoTheoNgayMo }) {
  const o = [
    { key: "phaco", label: "Phaco CSR", value: data.phaco, tone: "text-[var(--navy)]" },
    { key: "mong", label: "Mộng CSR", value: data.mong, tone: "text-[var(--teal-deep)]" },
    ...(data.khac > 0 ? [{ key: "khac", label: "Phẫu thuật khác", value: data.khac, tone: "text-[var(--ink-soft)]" }] : []),
    { key: "tong", label: "Tổng ca mổ", value: data.tong, tone: "text-[var(--ink)]" },
  ];
  const coKhac = data.khac > 0;
  return (
    <div className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
        <div>
          <h2 className="font-serif text-base font-bold text-[var(--ink)]">Ca mổ trong kỳ theo ngày mổ</h2>
          <p className="text-[11.5px] text-[var(--mute)]">
            Đếm như báo cáo Excel của bệnh viện: mỗi mắt / mỗi lần mổ là 1 ca, lấy từ HIS, gồm cả bệnh nhân khám kỳ trước nhưng mổ trong kỳ này
          </p>
        </div>
        <Scissors className="w-4 h-4 text-[var(--mute)]" />
      </div>

      {!data.daTai ? (
        <div className="py-8 text-center text-[12px] text-[var(--mute)]">
          Đang lấy số liệu phòng mổ từ HIS… bấm <b>Làm mới</b> sau ít giây.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 grid grid-cols-2 gap-3 content-start">
            {o.map((x) => (
              <div
                key={x.key}
                className={cn(
                  "rounded-[10px] border border-[var(--line)] bg-[var(--surface-soft)] px-3.5 py-3",
                  x.key === "tong" && !coKhac && "col-span-2"
                )}
              >
                <div className="text-[11.5px] text-[var(--mute)]">{x.label}</div>
                <div className={cn("font-mono text-[22px] font-bold tabular-nums leading-tight mt-0.5", x.tone)}>
                  <AnimatedNumber value={x.value} />
                </div>
              </div>
            ))}
          </div>

          <div className="lg:col-span-8 min-w-0">
            {data.theoNgay.length === 0 ? (
              <div className="py-8 text-center text-[12px] text-[var(--mute)]">Không có ca mổ nào trong kỳ.</div>
            ) : (
              <div className="max-h-[280px] overflow-y-auto border border-[var(--line)] rounded-[10px]">
                <table className="w-full text-[12.5px]">
                  <thead className="sticky top-0 bg-[var(--surface-soft)] font-mono text-[11px] uppercase tracking-[0.06em] text-[var(--mute)]">
                    <tr>
                      <th className="text-left font-bold px-3 py-2">Ngày mổ</th>
                      <th className="text-right font-bold px-3 py-2">Phaco CSR</th>
                      <th className="text-right font-bold px-3 py-2">Mộng CSR</th>
                      {coKhac && <th className="text-right font-bold px-3 py-2">Khác</th>}
                      <th className="text-right font-bold px-3 py-2">Tổng</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line-soft)]">
                    {data.theoNgay.map((d) => (
                      <tr key={d.ngay} className="hover:bg-[var(--surface-hover)]">
                        <td className="px-3 py-1.5 font-mono text-[var(--ink)]">{fmtDmy(d.ngay)}</td>
                        <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[var(--navy)]">{d.phaco || "—"}</td>
                        <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[var(--teal-deep)]">{d.mong || "—"}</td>
                        {coKhac && <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[var(--ink-soft)]">{d.khac || "—"}</td>}
                        <td className="px-3 py-1.5 text-right font-mono tabular-nums font-bold text-[var(--ink)]">{d.phaco + d.mong + d.khac}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="sticky bottom-0 bg-[var(--surface-soft)] border-t border-[var(--line)] font-mono font-bold tabular-nums">
                    <tr>
                      <td className="px-3 py-2 text-[var(--ink)]">Tổng</td>
                      <td className="px-3 py-2 text-right text-[var(--navy)]">{data.phaco}</td>
                      <td className="px-3 py-2 text-right text-[var(--teal-deep)]">{data.mong}</td>
                      {coKhac && <td className="px-3 py-2 text-right text-[var(--ink-soft)]">{data.khac}</td>}
                      <td className="px-3 py-2 text-right text-[var(--ink)]">{data.tong}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface StatsData {
  tong: number;
  soBuoi: number;
  byStatus: Record<string, number>;
  nhomA: number;
  nhomB: number;
  daMo: number;
  daDen: number;
  denKhongMo: number;
  chuyenDoiMoPct: number;
  coBhytCount: number;
  bhytPct: number;
  sheetUrl: string | null;
  coSoName: string;
  /** Ca mổ theo ngày mổ (HIS) — null khi xem theo 1 đợt hoặc HIS lỗi */
  caMoTheoNgayMo: CaMoTheoNgayMo | null;
  funnel: Array<{
    key: string;
    stage: string;
    note?: string;
    count: number;
    ratios: Array<{ label: string; value: number; unit: "%" | "avg" }>;
  }>;
  diseases: Array<{ label: string; value: number; color: string }>;
  demographics: {
    age: Array<{ key?: string; label: string; value: number; color: string }>;
    gender: Array<{ label: string; value: number; color: string }>;
    bhyt: Array<{ label: string; value: number; color: string }>;
  };
  sessions: Array<{
    id: string;
    ngayKham: string;
    xa: string;
    diaDiem: string;
    bacSi: string;
    tong: number;
    nhomA: number;
    nhomB: number;
    daMo: number;
    denKhongMo: number;
    phaco2Lan: number;
  }>;
  topDoctors: Array<{ name: string; total: number; chiDinh: number; nhomA: number; daMo: number }>;
  topCounselors: Array<{ name: string; total: number; chotMo: number; daMo: number }>;
}

const STATUS_ORDER = Object.keys(STATUS);
const KHOA_BO_LOC = "csr.baoCao.khoangNgay";

// Icon từng dòng phễu "Số liệu quan trọng thống kê" (dùng cho modal chi tiết).
const FUNNEL_ICON: Record<string, typeof Users> = {
  kpi_soBuoi: MapPin,
  funnel_tiepNhan: Users,
  funnel_chiDinh: Stethoscope,
  funnel_duKien: HeartHandshake,
  funnel_daLen: Building2,
  funnel_daMo: CheckCircle2,
  funnel_mat2: Eye,
  funnel_caMo: Scissors,
};

const fmtRatio = (r: { value: number; unit: "%" | "avg" }) =>
  r.unit === "%"
    ? `${r.value.toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`
    : r.value.toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const statusColor = (key: string) => CHART_COLORS[Math.max(0, STATUS_ORDER.indexOf(key)) % CHART_COLORS.length];

export default function BaoCaoPage() {
  const { addToast } = useToast();
  const [stats, setStats] = useState<StatsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportingSessionId, setExportingSessionId] = useState<string | null>(null);

  // Mặc định lọc theo Tháng này — đổi nhanh sang Ngày / Tuần / Quý / Năm ở bộ lọc (giống Bảng điều khiển).
  const [range, setRange] = useState<DateRange>(() => resolvePreset("thisMonth"));
  /* Nhớ bộ lọc ngày trong phiên làm việc: rời trang (Back, mở hồ sơ, chuyển menu) rồi quay lại
     vẫn giữ kỳ đang xem. Lựa chọn nhanh (Tháng này…) được tính lại theo ngày hiện tại. */
  const [daKhoiPhuc, setDaKhoiPhuc] = useState(false);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(KHOA_BO_LOC);
      if (raw) {
        const r = JSON.parse(raw) as DateRange;
        if (r && typeof r.preset === "string") {
          // eslint-disable-next-line react-hooks/set-state-in-effect -- đọc sessionStorage chỉ làm được sau khi mount
          setRange(r.preset === "custom" ? { from: r.from || "", to: r.to || "", preset: "custom" } : resolvePreset(r.preset));
        }
      }
    } catch { /* dữ liệu hỏng → dùng mặc định */ }
    setDaKhoiPhuc(true);
  }, []);
  useEffect(() => {
    if (!daKhoiPhuc) return;
    try { sessionStorage.setItem(KHOA_BO_LOC, JSON.stringify(range)); } catch { /* bộ nhớ đầy / bị chặn */ }
  }, [range, daKhoiPhuc]);

  // State cho Modal chi tiết khi nhấp vào từng mục trên Dashboard
  const [detailTarget, setDetailTarget] = useState<ReportModalTarget | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const openDetail = (target: ReportModalTarget) => {
    setDetailTarget(target);
    setModalOpen(true);
  };

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      if (range.from) sp.set("from", range.from);
      if (range.to) sp.set("to", range.to);
      const qs = sp.toString();
      const res = await fetch(`/api/csr/reports${qs ? `?${qs}` : ""}`);
      if (res.ok) {
        setStats(await res.json());
      }
    } catch {
      addToast({ type: "error", message: "Lỗi tải số liệu báo cáo" });
    } finally {
      setLoading(false);
    }
  }, [range.from, range.to, addToast]);

  useEffect(() => {
    if (daKhoiPhuc) loadStats();
  }, [loadStats, daKhoiPhuc]);

  const exportExcel = async (buoiKhamId?: string, format: "khamSucKhoe" | "default" = "khamSucKhoe") => {
    if (buoiKhamId) {
      setExportingSessionId(buoiKhamId);
    } else {
      setExporting(true);
    }
    try {
      const sp = new URLSearchParams();
      if (buoiKhamId) sp.set("buoiKhamId", buoiKhamId);
      sp.set("format", format);
      if (range.from) sp.set("from", range.from);
      if (range.to) sp.set("to", range.to);
      const url = `/api/csr/export?${sp.toString()}`;
      const res = await fetch(url);
      if (!res.ok) {
        addToast({ type: "error", message: "Không thể xuất file (cần quyền HCNS/Kế toán/Quản lý)" });
        return;
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      const dateStr = new Date().toISOString().slice(0, 10);
      a.download = buoiKhamId
        ? (format === "khamSucKhoe" ? `Kham_Suc_Khoe_${buoiKhamId}_${dateStr}.xlsx` : `VISI_KhamMat_${buoiKhamId}_${dateStr}.xlsx`)
        : (format === "khamSucKhoe" ? `Kham_Suc_Khoe_TongHop_${dateStr}.xlsx` : `VISI_CSR_BaoCao_${dateStr}.xlsx`);
      a.click();
      URL.revokeObjectURL(blobUrl);
      addToast({
        type: "success",
        message: format === "khamSucKhoe"
          ? "Đã xuất file Excel mẫu Khám Sức Khỏe (101 cột) thành công."
          : "Đã xuất file Excel thành công."
      });
    } catch {
      addToast({ type: "error", message: "Mất kết nối máy chủ" });
    } finally {
      setExporting(false);
      setExportingSessionId(null);
    }
  };

function BaoCaoSkeleton() {
  return (
    <div className="space-y-6 pb-12 animate-pulse">
      {/* Tiêu đề skeleton */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-[var(--surface)] p-5 rounded-2xl border border-[var(--line)] shadow-xs">
        <div className="space-y-2">
          <div className="flex items-center gap-3">
            <div className="h-7 bg-[var(--line-strong)] rounded-lg w-64" />
            <div className="h-5 bg-[var(--line-strong)] rounded-full w-24" />
          </div>
          <div className="h-4 bg-[var(--surface-hover)] rounded w-80" />
        </div>
        <div className="h-10 bg-[var(--surface-hover)] rounded-xl w-64" />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3.5">
        {Array.from({ length: 7 }).map((_, i) => (
          <div key={i} className="card p-4 space-y-3 bg-[var(--surface)] border border-[var(--line)]">
            <div className="flex items-center justify-between">
              <div className="h-3.5 bg-[var(--line-strong)] rounded w-2/3" />
              <div className="w-8 h-8 rounded-lg bg-[var(--surface-hover)]" />
            </div>
            <div className="h-7 bg-[var(--line-strong)] rounded w-1/2" />
            <div className="h-3 bg-[var(--surface-hover)] rounded w-3/4" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="card p-5 bg-[var(--surface)] border border-[var(--line)] space-y-4 h-[340px]">
            <div className="h-5 bg-[var(--line-strong)] rounded w-1/3" />
            <div className="h-[240px] bg-[var(--surface-hover)] rounded-xl" />
          </div>
        ))}
      </div>
      <div className="card p-5 bg-[var(--surface)] border border-[var(--line)] space-y-4 h-[300px]">
        <div className="h-5 bg-[var(--line-strong)] rounded w-1/4" />
        <div className="h-[200px] bg-[var(--surface-hover)] rounded-xl" />
      </div>
    </div>
  );
}

  if (!stats && loading) {
    return <BaoCaoSkeleton />;
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Tiêu đề & Hành động — header chung */}
      <PageHeader
        icon={TrendingUp}
        title="Báo cáo"
        accent="& thống kê"
        badge={stats?.coSoName || "Đơn vị"}
        description={
          <>
            <span>Trung tâm điều hành & phân tích số liệu khám sàng lọc mắt ngoại viện</span>
            <span className="text-[var(--teal-deep)] font-semibold">· Nhấp vào từng mục để xem danh sách chi tiết</span>
          </>
        }
        actions={
        <div className="flex w-full md:w-auto flex-wrap items-center gap-2">
          {/* Bộ lọc thời gian giống bên Bảng điều khiển */}
          <DateRangeFilter value={range} onChange={setRange} className="flex-1 min-w-[220px] md:flex-none md:w-auto" />
          <button
            type="button"
            onClick={() => loadStats()}
            title="Làm mới dữ liệu"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] px-2.5 sm:px-3 text-xs font-semibold text-[var(--ink-soft)] hover:text-[var(--navy)] hover:border-[var(--navy)] transition-colors shadow-xs cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-[var(--navy)]" : ""}`} />
            <span className="hidden sm:inline">Làm mới</span>
          </button>

          {/* Nút Google Sheet */}
          {stats?.sheetUrl && (
            <a
              href={stats.sheetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 px-3 text-xs font-bold rounded-xl border border-[var(--line-strong)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-soft)] transition shadow-xs cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-[var(--green-deep)]" /> Google Sheet
            </a>
          )}

          {/* Nút Xuất Excel */}
          <button
            onClick={() => exportExcel()}
            disabled={exporting}
            className="inline-flex h-9 items-center gap-1.5 px-3.5 text-xs font-bold rounded-xl bg-[var(--navy)] hover:bg-[var(--navy-deep)] text-white shadow-xs hover:shadow transition cursor-pointer disabled:opacity-50"
          >
            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4 text-teal-300" />}
            Xuất Excel<span className="hidden sm:inline"> Tổng hợp</span>
          </button>
        </div>
        }
      />

      {stats ? (
        <>
          {/* Hàng thẻ KPI chỉ số chính - Nhấp vào từng thẻ để xem chi tiết */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3.5">
            {/* Tổng tiếp nhận */}
            <div
              onClick={() =>
                openDetail({
                  type: "kpi_tong",
                  title: "Danh sách Bệnh nhân Tiếp nhận",
                  subtitle: "Toàn bộ hồ sơ bệnh nhân tiếp nhận qua các đợt khám",
                  icon: Users,
                })
              }
              className="card p-4 hover:border-[var(--navy)] hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 transition cursor-pointer group"
              title="Nhấp để xem danh sách chi tiết"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-[var(--mute)] group-hover:text-[var(--navy)] transition-colors">
                  Tổng tiếp nhận
                </span>
                <div className="w-8 h-8 rounded-lg flex items-center justify-center bg-[var(--navy-50)] text-[var(--navy)] group-hover:scale-110 transition-transform">
                  <Users className="w-4 h-4" />
                </div>
              </div>
              <div className="font-mono text-2xl font-extrabold text-[var(--ink)] mt-2 leading-none">
                <AnimatedNumber value={stats.tong} />
              </div>
              <div className="text-[11px] text-[var(--mute)] mt-1.5 flex items-center justify-between">
                <div>
                  <span className="font-semibold text-[var(--green-deep)]">100%</span> hồ sơ
                </div>
                <span className="text-[11px] text-[var(--navy)] font-bold opacity-0 group-hover:opacity-100 transition-opacity">
                  Xem ➔
                </span>
              </div>
            </div>

            {/* Đợt khám CSR */}
            <div
              onClick={() =>
                openDetail({
                  type: "kpi_soBuoi",
                  title: "Danh sách các Đợt khám CSR",
                  subtitle: "Tổng hợp các đợt khám sàng lọc mắt ngoại viện",
                  icon: Calendar,
                })
              }
              className="card p-4 hover:border-[var(--navy)] hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 transition cursor-pointer group"
              title="Nhấp để xem danh sách chi tiết các đợt khám"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-[var(--mute)] group-hover:text-[var(--navy)] transition-colors">
                  Đợt khám CSR
                </span>
                <div className="w-8 h-8 rounded-lg flex items-center justify-center bg-[var(--navy-soft)] text-[var(--navy)] group-hover:scale-110 transition-transform">
                  <Calendar className="w-4 h-4" />
                </div>
              </div>
              <div className="font-mono text-2xl font-extrabold text-[var(--ink)] mt-2 leading-none">
                <AnimatedNumber value={stats.soBuoi} />
              </div>
              <div className="text-[11px] text-[var(--mute)] mt-1.5 flex items-center justify-between">
                <div>
                  TB{" "}
                  <span className="font-semibold text-[var(--ink)]">
                    <AnimatedNumber value={stats.soBuoi > 0 ? Math.round(stats.tong / stats.soBuoi) : 0} />
                  </span>{" "}
                  BN/đợt
                </div>
                <span className="text-[11px] text-[var(--navy)] font-bold opacity-0 group-hover:opacity-100 transition-opacity">
                  Xem ➔
                </span>
              </div>
            </div>

            {/* Nhóm A (Chỉ định mổ) */}
            <div
              onClick={() =>
                openDetail({
                  type: "kpi_nhomA",
                  title: "Danh sách Bệnh nhân Nhóm A (Đồng ý phẫu thuật)",
                  subtitle: "Có chỉ định và đã đồng ý phẫu thuật mắt",
                  icon: HeartHandshake,
                })
              }
              className="card p-4 hover:border-[var(--green)] hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 transition cursor-pointer group"
              title="Nhấp để xem danh sách bệnh nhân nhóm A"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-[var(--mute)] group-hover:text-[var(--green-deep)] transition-colors">
                  Nhóm A (Đồng ý phẫu thuật)
                </span>
                <div className="w-8 h-8 rounded-lg flex items-center justify-center bg-[var(--green-soft)] text-[var(--green-deep)] group-hover:scale-110 transition-transform">
                  <HeartHandshake className="w-4 h-4" />
                </div>
              </div>
              <div className="font-mono text-2xl font-extrabold text-[var(--green-deep)] mt-2 leading-none">
                <AnimatedNumber value={stats.nhomA} />
              </div>
              <div className="text-[11px] text-[var(--mute)] mt-1.5 flex items-center justify-between">
                <div>
                  Tỷ lệ{" "}
                  <span className="font-bold text-[var(--green-deep)]">
                    <AnimatedNumber value={stats.tong > 0 ? (stats.nhomA / stats.tong) * 100 : 0} decimals={1} suffix="%" />
                  </span>{" "}
                  <span className="text-[var(--mute)]">tiếp nhận khám</span>
                </div>
                <span className="text-[11px] text-[var(--green-deep)] font-bold opacity-0 group-hover:opacity-100 transition-opacity">
                  Xem ➔
                </span>
              </div>
            </div>

            {/* Nhóm B (Theo dõi) */}
            <div
              onClick={() =>
                openDetail({
                  type: "kpi_nhomB",
                  title: "Danh sách Bệnh nhân Nhóm B (Chỉ định mổ, chưa đồng ý)",
                  subtitle: "Có chỉ định phẫu thuật nhưng bệnh nhân chưa đồng ý mổ",
                  icon: Activity,
                })
              }
              className="card p-4 hover:border-[var(--amber)] hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 transition cursor-pointer group"
              title="Nhấp để xem danh sách bệnh nhân nhóm B"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-[var(--mute)] group-hover:text-[var(--amber-deep)] transition-colors">
                  Nhóm B (Chỉ định mổ, chưa đồng ý)
                </span>
                <div className="w-8 h-8 rounded-lg flex items-center justify-center bg-[var(--amber-soft)] text-[var(--amber-deep)] group-hover:scale-110 transition-transform">
                  <Activity className="w-4 h-4" />
                </div>
              </div>
              <div className="font-mono text-2xl font-extrabold text-[var(--amber-deep)] mt-2 leading-none">
                <AnimatedNumber value={stats.nhomB} />
              </div>
              <div className="text-[11px] text-[var(--mute)] mt-1.5 flex items-center justify-between">
                <div>
                  Tỷ lệ{" "}
                  <span className="font-bold text-[var(--amber-deep)]">
                    <AnimatedNumber value={stats.tong > 0 ? (stats.nhomB / stats.tong) * 100 : 0} decimals={1} suffix="%" />
                  </span>{" "}
                  <span className="text-[var(--mute)]">tiếp nhận khám</span>
                </div>
                <span className="text-[11px] text-[var(--amber-deep)] font-bold opacity-0 group-hover:opacity-100 transition-opacity">
                  Xem ➔
                </span>
              </div>
            </div>

            {/* Đã mổ (HIS) */}
            <div
              onClick={() =>
                openDetail({
                  type: "kpi_daMo",
                  title: "Danh sách Bệnh nhân Đã phẫu thuật (HIS)",
                  subtitle: "Bệnh nhân đã phẫu thuật mắt thành công",
                  icon: CheckCircle2,
                })
              }
              className="card p-4 hover:border-[var(--teal)] hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 transition bg-gradient-to-br from-white to-[var(--teal-soft)]/20 cursor-pointer group"
              title="Nhấp để xem danh sách bệnh nhân đã mổ"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-[var(--teal-deep)] group-hover:text-[var(--teal-deep)] transition-colors">
                  Đã mổ (HIS)
                </span>
                <div className="w-8 h-8 rounded-lg flex items-center justify-center bg-[var(--teal-soft)] text-[var(--teal-deep)] group-hover:scale-110 transition-transform">
                  <CheckCircle2 className="w-4 h-4" />
                </div>
              </div>
              <div className="font-mono text-2xl font-extrabold text-[var(--teal-deep)] mt-2 leading-none">
                <AnimatedNumber value={stats.daMo} />
              </div>
              <div className="text-[11px] text-[var(--mute)] mt-1.5 flex items-center justify-between">
                <div>
                  Chuyển đổi{" "}
                  <span className="font-bold text-[var(--teal-deep)]">
                    <AnimatedNumber value={stats.chuyenDoiMoPct} suffix="%" />
                  </span>
                </div>
                <span className="text-[11px] text-[var(--teal-deep)] font-bold opacity-0 group-hover:opacity-100 transition-opacity">
                  Xem ➔
                </span>
              </div>
            </div>

            {/* Đến viện không mổ */}
            <div
              onClick={() =>
                openDetail({
                  type: "kpi_denKhongMo",
                  title: "Danh sách Bệnh nhân Có đến nhưng không mổ",
                  subtitle: "Bệnh nhân đã đón hoặc đến bệnh viện nhưng chưa/không thực hiện phẫu thuật",
                  icon: UserX,
                })
              }
              className="card p-4 hover:border-[var(--amber)] hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 transition bg-gradient-to-br from-white to-amber-50/30 cursor-pointer group"
              title="Nhấp để xem danh sách bệnh nhân có đến nhưng không mổ"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-[var(--amber-deep)] group-hover:text-[var(--amber-deep)] transition-colors">
                  Đến viện không mổ
                </span>
                <div className="w-8 h-8 rounded-lg flex items-center justify-center bg-[var(--amber)]/15 text-[var(--amber-deep)] group-hover:scale-110 transition-transform">
                  <UserX className="w-4 h-4" />
                </div>
              </div>
              <div className="font-mono text-2xl font-extrabold text-[var(--amber-deep)] mt-2 leading-none">
                <AnimatedNumber value={stats.denKhongMo} />
              </div>
              <div className="text-[11px] text-[var(--mute)] mt-1.5 flex items-center justify-between">
                <div>
                  Tỷ lệ{" "}
                  <span className="font-bold text-[var(--amber-deep)]">
                    <AnimatedNumber
                      value={stats.daDen > 0 ? (stats.denKhongMo / stats.daDen) * 100 : 0}
                      decimals={1}
                      suffix="%"
                    />
                  </span>{" "}
                  ca đến
                </div>
                <span className="text-[11px] text-[var(--amber-deep)] font-bold opacity-0 group-hover:opacity-100 transition-opacity">
                  Xem ➔
                </span>
              </div>
            </div>

            {/* Có BHYT */}
            <div
              onClick={() =>
                openDetail({
                  type: "kpi_bhyt",
                  title: "Danh sách Bệnh nhân có thẻ BHYT",
                  subtitle: "Bệnh nhân tham gia bảo hiểm y tế",
                  icon: ShieldCheck,
                })
              }
              className="card p-4 hover:border-[var(--navy-100)] hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 transition cursor-pointer group"
              title="Nhấp để xem danh sách bệnh nhân có BHYT"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-[var(--mute)] group-hover:text-[var(--navy)] transition-colors">
                  Bao phủ BHYT
                </span>
                <div className="w-8 h-8 rounded-lg flex items-center justify-center bg-[var(--navy-50)] text-[var(--navy)] group-hover:scale-110 transition-transform">
                  <ShieldCheck className="w-4 h-4" />
                </div>
              </div>
              <div className="font-mono text-2xl font-extrabold text-[var(--navy)] mt-2 leading-none">
                <AnimatedNumber value={stats.bhytPct} suffix="%" />
              </div>
              <div className="text-[11px] text-[var(--mute)] mt-1.5 flex items-center justify-between">
                <div>
                  <span className="font-bold text-[var(--navy)]">
                    <AnimatedNumber value={stats.coBhytCount} />
                  </span>{" "}
                  BN có thẻ
                </div>
                <span className="text-[11px] text-[var(--navy)] font-bold opacity-0 group-hover:opacity-100 transition-opacity">
                  Xem ➔
                </span>
              </div>
            </div>
          </div>

          {/* Hàng 2: Phễu chuyển đổi CSR & Cơ cấu Bệnh lý */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Phễu chuyển đổi CSR — Số liệu quan trọng thống kê */}
            <div className="card lg:col-span-7 p-5">
              <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
                <div>
                  <h2 className="font-serif text-base font-bold text-[var(--ink)]">
                    Phễu chuyển đổi Khám ➔ Phẫu thuật
                  </h2>
                  <p className="text-[11.5px] text-[var(--mute)]">
                    Số liệu quan trọng thống kê trong kỳ lọc (Bấm vào từng dòng để xem danh sách)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    openDetail({
                      type: "kpi_denKhongMo",
                      title: "Danh sách Bệnh nhân Có đến nhưng không mổ",
                      subtitle: "Bệnh nhân đã đón hoặc đến bệnh viện nhưng chưa/không thực hiện phẫu thuật",
                      icon: UserX,
                    })
                  }
                  className="text-xs font-bold text-[var(--amber-deep)] bg-[var(--amber-soft)] hover:bg-[var(--amber)]/15 px-2.5 py-1 rounded-[6px] border border-[var(--amber)]/30 transition cursor-pointer flex items-center gap-1 shadow-2xs"
                  title="Nhấp để xem danh sách chi tiết bệnh nhân có đến nhưng không mổ"
                >
                  <UserX className="w-3.5 h-3.5 text-[var(--amber-deep)]" />
                  Đến không mổ: <AnimatedNumber value={stats.denKhongMo} />
                </button>
              </div>

              <div className="hidden sm:grid grid-cols-[minmax(150px,1.2fr)_64px_minmax(90px,1fr)_minmax(200px,1.3fr)] gap-x-4 px-2 pb-1.5 border-b border-[var(--line)] font-mono text-[11px] uppercase tracking-[0.06em] font-bold text-[var(--mute)]">
                <span>Chỉ số</span>
                <span className="text-right">Số lượng</span>
                <span>So với tổng khám</span>
                <span className="text-right">Tỷ lệ</span>
              </div>

              <div className="divide-y divide-[var(--line-soft)]">
                {stats.funnel.map((item, idx) => {
                  const Icon = FUNNEL_ICON[item.key] || Users;
                  // Điểm khám không phải số người nên không vẽ thanh.
                  const showBar = item.key !== "kpi_soBuoi";
                  const barPct = stats.tong > 0 ? Math.min(100, (item.count / stats.tong) * 100) : 0;

                  return (
                    <div
                      key={item.key}
                      onClick={() =>
                        openDetail({
                          type: item.key,
                          title: item.key === "kpi_soBuoi" ? "Danh sách Điểm khám CSR" : `Phễu CSR: ${item.stage}`,
                          subtitle: item.note
                            ? `${item.stage} — ${item.note}`
                            : `Danh sách bệnh nhân ở bước ${item.stage}`,
                          icon: Icon,
                        })
                      }
                      className="grid grid-cols-[minmax(0,1fr)_64px] sm:grid-cols-[minmax(150px,1.2fr)_64px_minmax(90px,1fr)_minmax(200px,1.3fr)] items-center gap-x-4 gap-y-1 px-2 py-2 rounded-lg hover:bg-[var(--surface-hover)] cursor-pointer transition-colors group"
                      title={`Xem danh sách: ${item.stage}`}
                    >
                      <div className="flex items-baseline gap-2 min-w-0">
                        <span className="font-mono text-[11px] text-[var(--mute)] w-3 shrink-0 text-right">{idx + 1}</span>
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-semibold text-[var(--ink)] group-hover:text-[var(--navy)] truncate transition-colors">
                            {item.stage}
                          </div>
                          {item.note && <div className="text-[11px] text-[var(--mute)] truncate">{item.note}</div>}
                        </div>
                      </div>

                      <div className="text-right font-mono text-[13px] font-bold tabular-nums text-[var(--ink)] group-hover:text-[var(--navy)]">
                        <AnimatedNumber value={item.count} />
                      </div>

                      <div className="hidden sm:block">
                        {showBar && (
                          <div className="h-1.5 w-full rounded-full bg-[var(--surface-soft)] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[var(--navy)] transition-all duration-500"
                              style={{ width: `${barPct}%` }}
                            />
                          </div>
                        )}
                      </div>

                      <div className="col-span-2 sm:col-span-1 flex flex-wrap justify-start sm:justify-end gap-1.5 pl-5 sm:pl-0">
                        {item.ratios.map((r) => (
                          <span
                            key={r.label}
                            className="inline-flex items-baseline gap-1 rounded-md bg-[var(--surface-soft)] border border-[var(--line-soft)] px-1.5 py-0.5 text-[11px] text-[var(--mute)] whitespace-nowrap"
                          >
                            <b className="font-mono text-[11px] tabular-nums text-[var(--ink)]">{fmtRatio(r)}</b>
                            {r.unit === "%" ? `/ ${r.label}` : r.label}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Cơ cấu Bệnh lý Nhãn khoa */}
            <div className="card lg:col-span-5 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="font-serif text-base font-bold text-[var(--ink)]">Cơ cấu Bệnh lý Phát hiện</h2>
                  <p className="text-[11.5px] text-[var(--mute)]">
                    Phân loại bệnh lý mắt (Nhấp vào bệnh lý để xem danh sách bệnh nhân)
                  </p>
                </div>
                <Eye className="w-4 h-4 text-[var(--mute)]" />
              </div>

              {stats.diseases.length > 0 ? (
                <div className="py-2">
                  <Donut
                    data={stats.diseases}
                    size={180}
                    centerLabel="Ca bệnh"
                    onSliceClick={(slice) =>
                      openDetail({
                        type: "disease",
                        val: slice.label,
                        title: `Bệnh lý: ${slice.label}`,
                        subtitle: `Danh sách bệnh nhân phát hiện bệnh lý ${slice.label}`,
                        icon: Eye,
                      })
                    }
                  />
                </div>
              ) : (
                <div className="py-12 text-center text-xs text-[var(--mute)]">Chưa có dữ liệu chẩn đoán bệnh lý.</div>
              )}
            </div>
          </div>

          {/* Ca mổ theo ngày mổ (HIS) — khớp cách đếm báo cáo Excel của bệnh viện */}
          {stats.caMoTheoNgayMo && <CaMoTheoNgayMoCard data={stats.caMoTheoNgayMo} />}

          {/* Hàng 3: Nhân khẩu học & BHYT */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {/* Phân bố độ tuổi */}
            <div className="card p-5">
              <h3 className="font-serif text-sm font-bold text-[var(--ink)] mb-1">Nhóm tuổi</h3>
              <p className="text-[11px] text-[var(--mute)] mb-3">
                Phân bố theo các nhóm tuổi tiếp nhận khám (Bấm để xem danh sách)
              </p>
              <div className="space-y-1.5">
                {stats.demographics.age.map((a, idx) => {
                  const ageKeys = ["u6", "6to18", "18to55", "55to60", "over60"];
                  const ageKey = a.key || ageKeys[idx] || "all";
                  const pct = stats.tong > 0 ? Math.round((a.value / stats.tong) * 100) : 0;
                  return (
                    <div
                      key={a.label}
                      onClick={() =>
                        openDetail({
                          type: "age",
                          val: ageKey,
                          title: `Độ tuổi: ${a.label}`,
                          subtitle: `Danh sách bệnh nhân tiếp nhận khám nhóm tuổi ${a.label}`,
                          icon: Users,
                        })
                      }
                      className="p-1.5 rounded-xl hover:bg-[var(--surface-hover)] cursor-pointer transition space-y-1 group"
                      title={`Xem danh sách: ${a.label}`}
                    >
                      <div className="flex justify-between text-xs">
                        <span className="text-[var(--ink-soft)] font-medium group-hover:text-[var(--navy)] transition-colors">
                          {a.label}
                        </span>
                        <span className="font-mono font-bold text-[var(--ink)] group-hover:text-[var(--navy)]">
                          <AnimatedNumber value={a.value} /> người khám (<AnimatedNumber value={pct} suffix="%" />)
                        </span>
                      </div>
                      <div className="w-full h-2 bg-[var(--surface-soft)] rounded-full overflow-hidden">
                        <div className="h-full rounded-full group-hover:brightness-110" style={{ width: `${pct}%`, background: a.color }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Phân bố Giới tính */}
            <div className="card p-5 flex flex-col justify-between">
              <div>
                <h3 className="font-serif text-sm font-bold text-[var(--ink)] mb-1">Giới tính</h3>
                <p className="text-[11px] text-[var(--mute)] mb-4">
                  Tỷ lệ Nam / Nữ tiếp nhận khám (Bấm để xem danh sách bệnh nhân)
                </p>
              </div>
              <div className="flex items-center justify-around py-3">
                {stats.demographics.gender.map((g, idx) => {
                  const genderVal = idx === 0 ? "nam" : "nu";
                  const pct = stats.tong > 0 ? Math.round((g.value / stats.tong) * 100) : 0;
                  return (
                    <div
                      key={g.label}
                      onClick={() =>
                        openDetail({
                          type: "gender",
                          val: genderVal,
                          title: `Giới tính: ${g.label}`,
                          subtitle: `Danh sách bệnh nhân tiếp nhận khám giới tính ${g.label}`,
                          icon: Users,
                        })
                      }
                      className="text-center cursor-pointer p-3 rounded-2xl hover:bg-[var(--surface-hover)] hover:scale-105 transition group"
                      title={`Xem danh sách bệnh nhân ${g.label}`}
                    >
                      <div
                        className="w-16 h-16 rounded-full flex items-center justify-center font-mono font-bold text-base text-white mx-auto shadow-xs group-hover:shadow-md transition-shadow"
                        style={{ background: g.color }}
                      >
                        <AnimatedNumber value={pct} suffix="%" />
                      </div>
                      <div className="text-xs font-bold text-[var(--ink)] mt-2 group-hover:text-[var(--navy)]">
                        {g.label}
                      </div>
                      <div className="font-mono text-[11px] text-[var(--mute)]">
                        <AnimatedNumber value={g.value} /> BN
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Mức hưởng BHYT */}
            <div className="card p-5">
              <h3 className="font-serif text-sm font-bold text-[var(--ink)] mb-1">Mức hưởng BHYT</h3>
              <p className="text-[11px] text-[var(--mute)] mb-3">
                Hỗ trợ chi trả BHYT cho người tiếp nhận khám (Bấm để xem danh sách)
              </p>
              <div className="space-y-1.5">
                {stats.demographics.bhyt.map((b, idx) => {
                  const bhytKeys = ["100", "95", "80", "none"];
                  const pct = stats.tong > 0 ? Math.round((b.value / stats.tong) * 100) : 0;
                  return (
                    <div
                      key={b.label}
                      onClick={() =>
                        openDetail({
                          type: "bhyt_tier",
                          val: bhytKeys[idx] || "all",
                          title: `Mức hưởng BHYT: ${b.label}`,
                          subtitle: `Danh sách bệnh nhân theo mức hưởng ${b.label}`,
                          icon: b.label.includes("Không") ? ShieldAlert : ShieldCheck,
                        })
                      }
                      className="p-1.5 rounded-xl hover:bg-[var(--surface-hover)] cursor-pointer transition space-y-1 group"
                      title={`Xem danh sách: ${b.label}`}
                    >
                      <div className="flex justify-between text-xs">
                        <span className="text-[var(--ink-soft)] font-medium group-hover:text-[var(--navy)] transition-colors">
                          {b.label}
                        </span>
                        <span className="font-mono font-bold text-[var(--ink)] group-hover:text-[var(--navy)]">
                          <AnimatedNumber value={b.value} /> (<AnimatedNumber value={pct} suffix="%" />)
                        </span>
                      </div>
                      <div className="w-full h-2 bg-[var(--surface-soft)] rounded-full overflow-hidden">
                        <div className="h-full rounded-full group-hover:brightness-110" style={{ width: `${pct}%`, background: b.color }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Hàng 4: Bảng Báo cáo Chi tiết theo từng Đợt Khám */}
          <div className="card p-0 overflow-hidden">
            <div className="p-5 border-b border-[var(--line)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[var(--surface-soft)]/50">
              <div>
                <h2 className="font-serif text-base font-bold text-[var(--ink)]">
                  Báo cáo Hiệu quả từng Đợt Khám CSR
                </h2>
                <p className="text-xs text-[var(--mute)]">
                  Tổng hợp số liệu tiếp nhận, chỉ định và phẫu thuật theo từng địa bàn (Bấm vào dòng để xem danh sách bệnh nhân)
                </p>
              </div>
              <span className="text-xs font-bold text-[var(--mute)] bg-[var(--surface)] px-3 py-1 rounded-lg border border-[var(--line)]">
                {stats.sessions.length} đợt khám
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[1130px] table-fixed">
                <colgroup>
                  <col className="w-24" />
                  <col className="w-36" />
                  <col className="w-44" />
                  <col className="w-36" />
                  <col className="w-20" />
                  <col className="w-20" />
                  <col className="w-20" />
                  <col className="w-24" />
                  <col className="w-20" />
                  <col className="w-20" />
                  <col className="w-20" />
                  <col className="w-24" />
                </colgroup>
                <thead className="sticky top-0 bg-[var(--surface-soft)] border-b border-[var(--line-strong)] text-[var(--ink-soft)] font-mono text-[11px] uppercase font-bold tracking-[0.06em]">
                  <tr>
                    <th className="py-3 px-4">Ngày khám</th>
                    <th className="py-3 px-4">Địa bàn / Xã</th>
                    <th className="py-3 px-4">Điểm khám</th>
                    <th className="py-3 px-4">Bác sĩ phụ trách</th>
                    <th className="py-3 px-3 text-right">Tiếp nhận</th>
                    <th className="py-3 px-3 text-right text-[var(--green-deep)]">Nhóm A</th>
                    <th className="py-3 px-3 text-right text-[var(--amber-deep)]">Nhóm B</th>
                    <th className="py-3 px-3 text-right text-[var(--amber-deep)]">Đến chưa mổ</th>
                    <th className="py-3 px-3 text-right text-[var(--teal-deep)]">Đã mổ</th>
                    <th className="py-3 px-3 text-right text-[var(--violet)]">Mắt 2</th>
                    <th className="py-3 px-3 text-right">Tỷ lệ mổ</th>
                    <th className="py-3 px-4 text-center">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line-soft)]">
                  {stats.sessions.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="py-10 text-center text-xs text-[var(--mute)]">
                        Không có dữ liệu đợt khám.
                      </td>
                    </tr>
                  ) : (
                    stats.sessions.map((s) => {
                      const tyLeMo = s.nhomA > 0 ? Math.round((s.daMo / s.nhomA) * 100) : 0;
                      return (
                        <tr
                          key={s.id}
                          onClick={() =>
                            openDetail({
                              type: "session",
                              val: s.id,
                              title: `Đợt khám: ${s.xa || s.diaDiem}`,
                              subtitle: `Ngày khám: ${s.ngayKham ? fmtDate(s.ngayKham) : "—"} | Bác sĩ: ${s.bacSi || "—"} | Điểm khám: ${s.diaDiem || "—"}`,
                              icon: CalendarHeart,
                            })
                          }
                          className="hover:bg-[var(--teal-softer)] even:bg-[var(--surface-soft)]/50 transition-colors cursor-pointer group"
                        >
                          <td className="py-3 px-4 font-mono font-bold text-[var(--ink)] group-hover:text-[var(--navy)]">
                            {s.ngayKham ? new Date(s.ngayKham).toLocaleDateString("vi-VN") : "—"}
                          </td>
                          <td className="py-3 px-4 font-semibold text-[var(--ink)] group-hover:text-[var(--navy)]">
                            {s.xa || "—"}
                          </td>
                          <td className="py-3 px-4 text-[var(--ink-soft)] truncate max-w-[200px]" title={s.diaDiem}>
                            {s.diaDiem || "—"}
                          </td>
                          <td className="py-3 px-4 text-[var(--ink-soft)] font-medium">{s.bacSi || "—"}</td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-[var(--ink)]">
                            {s.tong.toLocaleString("vi-VN")}
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-[var(--green-deep)]">
                            {s.nhomA.toLocaleString("vi-VN")}
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-[var(--amber-deep)]">
                            {s.nhomB.toLocaleString("vi-VN")}
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-[var(--amber-deep)]">
                            {s.denKhongMo > 0 ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openDetail({
                                    type: "session_denKhongMo",
                                    val: s.id,
                                    title: `Đợt khám: ${s.xa || s.diaDiem} — Đến chưa mổ`,
                                    subtitle: `Bệnh nhân đã đến viện nhưng chưa/không mổ (${s.denKhongMo} ca)`,
                                    icon: UserX,
                                  });
                                }}
                                title="Bấm để xem danh sách bệnh nhân có đến nhưng không mổ"
                                className="underline decoration-dotted underline-offset-2 hover:text-[var(--amber-deep)] transition-colors cursor-pointer font-bold"
                              >
                                {s.denKhongMo.toLocaleString("vi-VN")}
                              </button>
                            ) : (
                              <span className="text-[var(--mute-soft)] font-normal">—</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-extrabold text-[var(--teal-deep)]">
                            {s.daMo.toLocaleString("vi-VN")}
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-[var(--violet)]">
                            {s.phaco2Lan > 0 ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openDetail({
                                    type: "session_phaco2",
                                    val: s.id,
                                    title: `Đợt khám: ${s.xa || s.diaDiem} — Mắt 2`,
                                    subtitle: `Ca đã mổ của đợt có Phaco 2 lần theo HIS (${s.phaco2Lan} ca)`,
                                    icon: Eye,
                                  });
                                }}
                                title="Bấm để xem danh sách bệnh nhân đã mổ mắt 2"
                                className="underline decoration-dotted underline-offset-2 hover:opacity-80 transition-colors cursor-pointer font-bold"
                              >
                                {s.phaco2Lan.toLocaleString("vi-VN")}
                              </button>
                            ) : (
                              <span className="text-[var(--mute-soft)] font-normal">—</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono">
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                                tyLeMo >= 50
                                  ? "bg-[var(--green-soft)] text-[var(--green-deep)]"
                                  : tyLeMo > 0
                                  ? "bg-[var(--amber-soft)] text-[var(--amber-deep)]"
                                  : "text-[var(--mute)]"
                              }`}
                            >
                              {tyLeMo}%
                            </span>
                          </td>
                          <td className="py-3 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                            <button
                              onClick={() => exportExcel(s.id)}
                              disabled={exportingSessionId === s.id}
                              title="Xuất Excel theo mẫu 101 cột Khám sức khỏe"
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-lg border border-[var(--line-strong)] bg-[var(--surface)] hover:bg-[var(--surface-soft)] text-[var(--navy)] transition cursor-pointer disabled:opacity-50"
                            >
                              {exportingSessionId === s.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <FileDown className="w-3 h-3 text-[var(--teal-deep)]" />
                              )}
                              Xuất Excel
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {stats.sessions.length > 0 && (() => {
                  const tong = stats.sessions.reduce(
                    (t, s) => ({
                      tong: t.tong + s.tong,
                      nhomA: t.nhomA + s.nhomA,
                      nhomB: t.nhomB + s.nhomB,
                      denKhongMo: t.denKhongMo + s.denKhongMo,
                      daMo: t.daMo + s.daMo,
                      phaco2Lan: t.phaco2Lan + s.phaco2Lan,
                    }),
                    { tong: 0, nhomA: 0, nhomB: 0, denKhongMo: 0, daMo: 0, phaco2Lan: 0 },
                  );
                  // Tỷ lệ của cả kỳ tính trên tổng số ca, không phải trung bình tỷ lệ các đợt.
                  const tyLeMo = tong.nhomA > 0 ? Math.round((tong.daMo / tong.nhomA) * 100) : 0;
                  return (
                    <tfoot className="border-t-2 border-[var(--line-strong)] bg-[var(--surface-soft)]">
                      <tr>
                        <td colSpan={4} className="py-3 px-4 font-mono text-[11px] uppercase font-bold tracking-[0.06em] text-[var(--ink-soft)]">
                          Tổng cộng ({stats.sessions.length} đợt khám)
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-extrabold text-[var(--ink)]">{tong.tong.toLocaleString("vi-VN")}</td>
                        <td className="py-3 px-3 text-right font-mono font-extrabold text-[var(--green-deep)]">{tong.nhomA.toLocaleString("vi-VN")}</td>
                        <td className="py-3 px-3 text-right font-mono font-extrabold text-[var(--amber-deep)]">{tong.nhomB.toLocaleString("vi-VN")}</td>
                        <td className="py-3 px-3 text-right font-mono font-extrabold text-[var(--amber-deep)]">{tong.denKhongMo.toLocaleString("vi-VN")}</td>
                        <td className="py-3 px-3 text-right font-mono font-extrabold text-[var(--teal-deep)]">{tong.daMo.toLocaleString("vi-VN")}</td>
                        <td className="py-3 px-3 text-right font-mono font-extrabold text-[var(--violet)]">{tong.phaco2Lan.toLocaleString("vi-VN")}</td>
                        <td className="py-3 px-3 text-right font-mono">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                              tyLeMo >= 50
                                ? "bg-[var(--green-soft)] text-[var(--green-deep)]"
                                : tyLeMo > 0
                                ? "bg-[var(--amber-soft)] text-[var(--amber-deep)]"
                                : "text-[var(--mute)]"
                            }`}
                          >
                            {tyLeMo}%
                          </span>
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  );
                })()}
              </table>
            </div>
          </div>

          {/* Hàng 5: Xếp hạng Bác sĩ & Tư vấn viên */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Top Bác sĩ */}
            <div className="card p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-serif text-sm font-bold text-[var(--ink)]">
                    Top Bác sĩ Chỉ định & Khám Sàng Lọc
                  </h3>
                  <p className="text-[11px] text-[var(--mute)]">
                    Theo số ca khám và tỷ lệ chỉ định (Bấm để xem danh sách bệnh nhân của bác sĩ)
                  </p>
                </div>
                <Stethoscope className="w-4 h-4 text-[var(--navy)]" />
              </div>
              <div className="space-y-2.5">
                {stats.topDoctors.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[var(--mute)]">Chưa có dữ liệu bác sĩ.</div>
                ) : (
                  stats.topDoctors.map((doc, i) => (
                    <div
                      key={doc.name}
                      onClick={() =>
                        openDetail({
                          type: "doctor",
                          val: doc.name,
                          title: `Bác sĩ: ${doc.name}`,
                          subtitle: `Danh sách bệnh nhân được khám và chỉ định bởi Bác sĩ ${doc.name}`,
                          icon: Stethoscope,
                        })
                      }
                      className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--surface-soft)] hover:bg-[var(--surface-hover)] border border-[var(--line-soft)] hover:border-[var(--navy)]/30 text-xs cursor-pointer transition group"
                      title={`Xem danh sách bệnh nhân của ${doc.name}`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-5 h-5 rounded-full bg-[var(--surface)] border border-[var(--line)] flex items-center justify-center font-bold text-[11px] text-[var(--navy)] shrink-0 group-hover:bg-[var(--navy)] group-hover:text-white transition-colors">
                          {i + 1}
                        </span>
                        <span className="font-bold text-[var(--ink)] group-hover:text-[var(--navy)] truncate transition-colors">
                          {doc.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-4 font-mono shrink-0">
                        <span className="text-[var(--mute)]">
                          Khám: <b className="text-[var(--ink)]"><AnimatedNumber value={doc.total} /></b>
                        </span>
                        <span className="text-[var(--ink-soft)] font-bold" title="Bác sĩ chỉ định phẫu thuật">
                          Chỉ định: <AnimatedNumber value={doc.chiDinh} />
                        </span>
                        <span className="text-[var(--green-deep)] font-bold" title="Đồng ý lên BV mổ (Nhóm A)">
                          Nhóm A: <AnimatedNumber value={doc.nhomA} />
                        </span>
                        <span className="text-[var(--teal-deep)] font-extrabold">Đã mổ: <AnimatedNumber value={doc.daMo} /></span>
                        <ChevronRight className="w-3.5 h-3.5 text-[var(--mute-soft)] group-hover:text-[var(--navy)] group-hover:translate-x-0.5 transition" />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Top Tư vấn viên */}
            <div className="card p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-serif text-sm font-bold text-[var(--ink)]">Top Tư Vấn Viên Chốt Ca Mổ</h3>
                  <p className="text-[11px] text-[var(--mute)]">
                    Theo số ca tư vấn và đã phẫu thuật (Bấm để xem danh sách bệnh nhân) · Tổng chốt mổ{" "}
                    <b className="font-mono text-[var(--ink-soft)]">
                      {stats.topCounselors.reduce((sum, c) => sum + c.chotMo, 0).toLocaleString("vi-VN")}
                    </b>
                    /{stats.nhomA.toLocaleString("vi-VN")} Nhóm A
                  </p>
                </div>
                <UserCheck className="w-4 h-4 text-[var(--green-deep)]" />
              </div>
              <div className="space-y-2.5">
                {stats.topCounselors.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[var(--mute)]">Chưa có dữ liệu tư vấn viên.</div>
                ) : (
                  stats.topCounselors.map((c, i) => {
                    const chuaGhiNhan = c.name === TVV_TRONG;
                    const label = chuaGhiNhan ? "Chưa ghi nhận tư vấn viên" : c.name;
                    return (
                    <div
                      key={c.name}
                      onClick={() =>
                        openDetail({
                          type: "counselor",
                          val: c.name,
                          title: chuaGhiNhan ? "Ca chốt mổ chưa ghi nhận tư vấn viên" : `Tư vấn viên: ${c.name}`,
                          subtitle: chuaGhiNhan
                            ? "Nhóm A chưa nhập Nhân viên tư vấn trên phiếu khám và chưa được phân nhóm ở màn Tư vấn"
                            : `Danh sách bệnh nhân được tư vấn và chốt ca bởi ${c.name}`,
                          icon: UserCheck,
                        })
                      }
                      className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--surface-soft)] hover:bg-[var(--surface-hover)] border border-[var(--line-soft)] hover:border-[var(--green)]/40 text-xs cursor-pointer transition group"
                      title={`Xem danh sách bệnh nhân của ${label}`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-5 h-5 rounded-full bg-[var(--surface)] border border-[var(--line)] flex items-center justify-center font-bold text-[11px] text-[var(--green-deep)] shrink-0 group-hover:bg-[var(--green)] group-hover:text-white transition-colors">
                          {chuaGhiNhan ? "?" : i + 1}
                        </span>
                        <span
                          className={`font-bold truncate transition-colors ${
                            chuaGhiNhan ? "italic text-[var(--amber-deep)]" : "text-[var(--ink)] group-hover:text-[var(--green-deep)]"
                          }`}
                        >
                          {label}
                        </span>
                      </div>
                      <div className="flex items-center gap-4 font-mono shrink-0">
                        <span className="text-[var(--mute)]">
                          Tổng ca: <b className="text-[var(--ink)]"><AnimatedNumber value={c.total} /></b>
                        </span>
                        <span className="text-[var(--green-deep)] font-bold">Chốt mổ: <AnimatedNumber value={c.chotMo} /></span>
                        <span className="text-[var(--teal-deep)] font-extrabold">Đã mổ: <AnimatedNumber value={c.daMo} /></span>
                        <ChevronRight className="w-3.5 h-3.5 text-[var(--mute-soft)] group-hover:text-[var(--green-deep)] group-hover:translate-x-0.5 transition" />
                      </div>
                    </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </>
      ) : null}

      {/* Modal Chi tiết khi click vào bất kỳ mục nào trên Dashboard */}
      {modalOpen && detailTarget && (
        <ReportDetailModal
          open={modalOpen}
          onClose={() => {
            setModalOpen(false);
            setDetailTarget(null);
          }}
          target={detailTarget}
          dateFilter="all"
          from={range.from}
          to={range.to}
          coSoName={stats?.coSoName}
          sessions={stats?.sessions}
          onExportSessionExcel={(sessionId) => exportExcel(sessionId)}
        />
      )}
    </div>
  );
}
