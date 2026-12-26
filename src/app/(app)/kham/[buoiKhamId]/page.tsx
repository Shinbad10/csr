"use client";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useSession, signOut } from "next-auth/react";
import {
  Loader2, Search, UserPlus, SlidersHorizontal, RefreshCw, Check, Printer,
  LogOut, X, ScanLine, Save, ClipboardList, Pencil, Users, Plus,
  MapPin, Shield, ShieldCheck, Camera, AlertTriangle, ArrowUpDown, ChevronRight, ChevronLeft, ChevronDown, CheckCircle2, Clock, Sparkles, UserCheck,
  Copy, ArrowRightLeft, Trash2, Eye, ArrowRight, ArrowLeft, Zap, CheckCheck,
} from "lucide-react";
import { useToast } from "@/components/providers/ToastProvider";
import { useConfirm } from "@/components/providers/ConfirmProvider";
import { useRealtimeEvent } from "@/lib/useRealtime";
import { can, roleLabel } from "@/lib/permissions";
import { dotBiKhoa, duocSuaSauNgayKham } from "@/lib/khoaSua";
import {
  CHAN_DOAN, TIEN_SU_PT, tienSuPTGiaTri, tachDoKinh, ghepDoKinh, chuanDiop, KHUYEN_NGHI, THI_LUC, parseDiag, ageOf, fmtBuoiKhamName, bhytLevel, isCardNumber, statusOf, type HoSo,
  fmtSinhTuoi, mucHuongHienThi, fmtKhoangNgayKham, bacSiDon
} from "@/lib/csr";
import {
  BENH_SU_OPTIONS, BENH_LY_OPTIONS, LOAI_BENH_LY_OPTIONS, HUONG_XU_TRI, MUC_HUONG_OPTS, MUC_HUONG_LABELS,
  huongXuTriToKhuyenNghi, parseFieldConfig, isFieldOn, type FieldConfig,
} from "@/lib/formFields";
import { type ThongTinTheBHYT, parseQRData } from "@/lib/bhxh-types";
import { readJson, loiTuResponse } from "@/lib/http";
import { BhytResultCard } from "@/components/csr/BhytResultCard";
import { Field, Select, InputGoiY, ChoiceRow, PillGroup, MultiSelect, SectionHeader, DateField, StatusBadge, labelCls } from "@/components/csr/fields";
import { DoctorAutocomplete, parseDoctorList } from "@/components/csr/DoctorAutocomplete";
import PageHeader from "@/components/layout/PageHeader";
import Modal from "@/components/layout/Modal";
import dynamic from "next/dynamic";
// Máy quét QR (html5-qrcode + jsqr) chỉ cần khi mở camera — tách khỏi lần tải trang
const CameraScannerModal = dynamic(() => import("@/components/csr/CameraScannerModal").then((m) => m.CameraScannerModal), { ssr: false });
import { BarcodeScannerInput } from "@/components/csr/BarcodeScannerInput";
import { Skeleton3Column, SkeletonList, SkeletonForm } from "@/components/layout/Skeleton";

interface BuoiKham { id: string; coSoId: string; coSo?: { id: string; ten: string; cauHinhTruong?: string | null }; ngayKham: string; ngayKetThuc?: string | null; xa: string; diaDiem: string; bacSiKham?: string | null; ghiChu?: string | null; trangThai?: string | null }

const CO_KHONG = ["Có", "Không"];
/** Boolean? ⇄ "Có" / "Không" / "" cho ChoiceRow */
/** Ý kiến cụ thể khi BN chưa đồng ý (thuộc Nhóm B) — chọn ở mục Ý kiến điều trị, lưu vào lyDoKhongDieuTri */
const LY_DO_NHANH = ["Hỏi ý kiến gia đình", "Bận việc", "Hẹn hôm khác", "Không muốn chữa"];
const boolToChoice = (v?: boolean | null) => (v == null ? "" : v ? "Có" : "Không");
const choiceToBool = (v: string) => (v === "" ? null : v === "Có");
const mucHuongFromThe = (bhyt?: string | null) => {
  const n = parseInt(bhytLevel(bhyt), 10);
  return Number.isFinite(n) ? String(n) : "";
};

const EMPTY = {
  thiLucMP: "", thiLucMT: "", thiLucCoKinhMP: "", thiLucCoKinhMT: "", kcdt: "", matKham: "",
  // Khúc xạ từng mắt — lưu gộp vào doKinhMP/MT dạng "-2.50 / -0.75 x 180 Add +2.00"
  cauMP: "", truMP: "", trucMP: "", addMP: "", cauMT: "", truMT: "", trucMT: "", addMT: "",
  tienSuPhauThuat: [] as string[],
  chanDoanMP: [] as string[], chanDoanKhacMP: "",
  chanDoanMT: [] as string[], chanDoanKhacMT: "",
  chanDoan: [] as string[], chanDoanKhac: "",
  khuyenNghi: "", sdt: "", nhom: "",
  // Phiếu khám sàng lọc nhãn khoa
  benhSu: "Không", loaiBenhSu: [] as string[], loaiBenhSuKhac: "",
  chieuCao: "", canNang: "",
  benhLy: "", loaiBenhLy: [] as string[], loaiBenhLyKhac: "",
  huongXuTri: "", huongXuTriKhac: "",
  // Bác sỹ chỉ định & Điểm khám lấy từ đợt khám hoặc chọn qua autocomplete
  bacSiChiDinh: "",
  nhanVienTuVan: "",
  xacNhanDieuTri: "", lyDoKhongDieuTri: "",
  ngayDieuTri: "",
  ghiChuTuVan: "",
};

function applyBhxhDataToForm(
  the: ThongTinTheBHYT,
  setHoTen: (v: string) => void,
  setNgaySinh: (v: string) => void,
  setGioiTinh: (v: string) => void,
  setDiaChi: (v: string) => void,
  setCccd?: (v: string) => void,
  setMucHuong?: (v: string) => void
) {
  if (the.hoTen) setHoTen(the.hoTen.trim().toUpperCase());
  if (the.ngaySinh) {
    const s = the.ngaySinh.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) setNgaySinh(s);
    else if (/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.test(s)) {
      const [, d, m, y] = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)!;
      setNgaySinh(`${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`);
    } else if (/^\d{8}$/.test(s)) {
      setNgaySinh(`${s.slice(4)}-${s.slice(2, 4)}-${s.slice(0, 2)}`);
    }
  }
  if (the.gioiTinh) {
    const gt = the.gioiTinh.trim();
    if (/n[ữu]/i.test(gt) || gt === "2" || gt === "0") setGioiTinh("Nữ");
    else if (/nam/i.test(gt) || gt === "1") setGioiTinh("Nam");
    else setGioiTinh(gt);
  }
  if (the.diaChi) setDiaChi(the.diaChi);
  // Chỉ điền khi cổng BHXH thực sự trả CCCD; caller tự quyết định có ghi đè số đang có không
  if (the.cccd && setCccd) setCccd(the.cccd);

  // Tự động điền Mức hưởng BHYT (%) từ kết quả Cổng BHXH hoặc mã thẻ
  if (setMucHuong) {
    let mh = "";
    if (the.mucHuong) {
      const n = parseInt(String(the.mucHuong), 10);
      if (Number.isFinite(n)) mh = String(n);
    }
    if (!mh && the.maThe) {
      const level = bhytLevel(the.maThe);
      const n = parseInt(level, 10);
      if (Number.isFinite(n)) mh = String(n);
    }
    if (mh) setMucHuong(mh);
  }
}

// ── Modal tiếp nhận: quét thẻ BHYT / CCCD / VNeID ──────────────────────────
function RegisterModal({ buoiKham, cfg, onClose, onCreated }: { buoiKham: BuoiKham; cfg: FieldConfig; onClose: () => void; onCreated: (p: HoSo) => void }) {
  const [hoTen, setHoTen] = useState("");
  const [bhyt, setBhyt] = useState("");
  const [gioiTinh, setGioiTinh] = useState("");
  const [cccd, setCccd] = useState("");
  const [ngaySinh, setNgaySinh] = useState("");
  const [sdt, setSdt] = useState("");
  const [diaChi, setDiaChi] = useState("");
  const [khuPho, setKhuPho] = useState("");
  const [xaPhuong, setXaPhuong] = useState("");
  const [mucHuong, setMucHuong] = useState("");
  /** Tra cứu vừa báo thẻ hết hạn → giữ mức hưởng "Thẻ hết hạn", không để mã thẻ ghi đè lại 100% */
  const theHetHanRef = useRef(false);
  const [scan, setScan] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [dupWarning, setDupWarning] = useState<string | null>(null);
  const [lookup, setLookup] = useState<"idle" | "loading" | "ok" | "fail">("idle");
  const [lookupMsg, setLookupMsg] = useState("");
  const [theBhyt, setTheBhyt] = useState<ThongTinTheBHYT | null>(null);
  // Huỷ lượt tra cứu cũ khi quét thẻ mới — tránh kết quả về trễ ghi đè lên thẻ vừa quét
  const lookupAbortRef = useRef<AbortController | null>(null);

  useEffect(() => () => lookupAbortRef.current?.abort(), []);

  // Tra cứu mã thẻ BHYT qua cổng BHXH theo CCCD + họ tên + ngày sinh (tự động refresh token).
  const lookupBhxh = async (ma: string, ten: string, dob: string, forceRefresh = false) => {
    if (!ma.trim() || !ten.trim()) { setLookup("fail"); setLookupMsg("Cần CCCD/mã thẻ + họ tên để tra cứu"); return; }
    lookupAbortRef.current?.abort();
    const ac = new AbortController();
    lookupAbortRef.current = ac;
    setLookup("loading"); setLookupMsg("Đang tra cứu BHYT…");
    try {
      const res = await fetch("/api/bhxh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ac.signal,
        body: JSON.stringify({
          maThe: ma.trim(),
          cccd: ma.trim(),
          hoTen: ten.trim(),
          ngaySinh: dob,
          coSoId: buoiKham.coSoId,
          forceRefresh,
        }),
      });
      const r = await readJson(res);
      if (ac.signal.aborted) return;
      if (r.the && (r.the.maThe || r.maThe)) {
        const ma = String(r.the.maThe || r.maThe).toUpperCase();
        setBhyt(ma);
        setTheBhyt(r.the);
        setLookup(r.success ? "ok" : "fail");
        setLookupMsg(r.notification || r.the.ghiChu || (r.success ? `Tìm thấy thẻ: ${ma}` : `Thẻ hết hạn (${r.the.gtTheDen || "Đã hết hạn"}). Đã tự động điền thông tin thẻ.`));
        applyBhxhDataToForm(r.the, setHoTen, setNgaySinh, setGioiTinh, setDiaChi, (v) => setCccd((prev) => prev.trim() || v), setMucHuong);
        // Thẻ hết hạn: GIỮ mã thẻ nhưng mức hưởng = "Thẻ hết hạn" (0) — tránh tư vấn nhầm là được BHYT chi trả
        theHetHanRef.current = !r.success;
        if (!r.success) setMucHuong("0");
      } else if (r.success && r.maThe) {
        setBhyt(String(r.maThe).toUpperCase());
        setLookup("ok");
        setLookupMsg(r.notification || `Tìm thấy mã thẻ: ${r.maThe}`);
      } else {
        setTheBhyt(r.the || null);
        setLookup("fail");
        setLookupMsg(r.error || r.notification || loiTuResponse(res, r, "Không tìm thấy thẻ BHYT"));
      }
    } catch (e: any) {
      if (e?.name === "AbortError") return;
      setTheBhyt(null);
      setLookup("fail");
      setLookupMsg("Mất kết nối cổng BHXH");
    }
  };

  // Decode QR CCCD/BHYT thông minh chuẩn hóa
  const applyScan = useCallback((rawStr?: string) => {
    const target = (rawStr !== undefined ? rawStr : scan).trim();
    if (!target) return;
    const parsed = parseQRData(target);

    if (parsed.type === "CCCD") {
      if (parsed.cccd) setCccd(parsed.cccd);
      if (parsed.hoTen) setHoTen(parsed.hoTen.trim().toUpperCase());
      if (parsed.ngaySinhIso) setNgaySinh(parsed.ngaySinhIso);
      if (parsed.gioiTinh) setGioiTinh(parsed.gioiTinh);
      if (parsed.diaChi) setDiaChi(parsed.diaChi);
      setScan("");
      if (parsed.cccd && parsed.hoTen) {
        lookupBhxh(parsed.cccd, parsed.hoTen, parsed.ngaySinhIso || "");
      }
    } else if (parsed.type === "BHYT") {
      if (parsed.maThe) setBhyt(parsed.maThe.toUpperCase());
      if (parsed.hoTen) setHoTen(parsed.hoTen.trim().toUpperCase());
      if (parsed.ngaySinhIso) setNgaySinh(parsed.ngaySinhIso);
      if (parsed.gioiTinh) setGioiTinh(parsed.gioiTinh);
      if (parsed.diaChi) setDiaChi(parsed.diaChi);
      setScan("");
      if (parsed.maThe && parsed.hoTen) {
        lookupBhxh(parsed.maThe, parsed.hoTen, parsed.ngaySinhIso || "");
      }
    } else if (parsed.type === "CARD_ONLY") {
      if (parsed.maThe) {
        setBhyt(parsed.maThe.toUpperCase());
        setScan("");
        if (hoTen || cccd) lookupBhxh(parsed.maThe, hoTen || cccd, ngaySinh);
      }
    } else if (parsed.type === "CCCD_ONLY") {
      if (parsed.cccd) {
        setCccd(parsed.cccd);
        setScan("");
        if (hoTen) lookupBhxh(parsed.cccd, hoTen, ngaySinh);
      }
    } else {
      setScan("");
    }
  }, [scan, hoTen, cccd, ngaySinh]);

  const handleCccdChange = (val: string) => {
    if (val.includes("|")) { applyScan(val); return; }
    setCccd(val.replace(/\D/g, "").slice(0, 12));
  };
  const handleHoTenChange = (val: string) => {
    if (val.includes("|")) { applyScan(val); return; }
    setHoTen(val.toUpperCase());
  };
  const handleBhytChange = (val: string) => {
    if (val.includes("|")) { applyScan(val); return; }
    theHetHanRef.current = false; // gõ tay mã thẻ → suy lại mức hưởng bình thường
    setBhyt(val.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 15));
    setLookup("idle"); setTheBhyt(null);
  };
  const handleSdtChange = (val: string) => {
    if (val.includes("|")) { applyScan(val); return; }
    setSdt(val.replace(/[^0-9\s.+]/g, "").slice(0, 15));
  };
  const handleDiaChiChange = (val: string) => {
    if (val.includes("|")) { applyScan(val); return; }
    setDiaChi(val);
  };

  const handleResetForm = () => {
    theHetHanRef.current = false;
    setHoTen("");
    setBhyt("");
    setGioiTinh("Nam");
    setCccd("");
    setNgaySinh("");
    setSdt("");
    setDiaChi("");
    setKhuPho("");
    setXaPhuong("");
    setMucHuong("");
    setScan("");
    setTheBhyt(null);
    setLookup("idle");
    setLookupMsg("");
    setErr("");
    setDupWarning(null);
  };

  // Mức hưởng suy tự động từ mã thẻ mỗi khi thẻ đổi
  // (Bỏ qua khi tra cứu vừa báo thẻ hết hạn — nếu không mã thẻ sẽ ghi đè lại 100%)
  useEffect(() => { if (theHetHanRef.current) return; const m = mucHuongFromThe(bhyt); if (m) setMucHuong(m); }, [bhyt]);

  const submit = async (e?: React.FormEvent, forceCreate = false) => {
    if (e) e.preventDefault();
    setErr("");
    if (!forceCreate) setDupWarning(null);
    if (!ngaySinh) { setErr("Vui lòng chọn ngày sinh"); return; }
    if (!gioiTinh) { setErr("Vui lòng chọn giới tính"); return; }
    setSaving(true);
    try {
      const res = await fetch("/api/csr/hoso", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          buoiKhamId: buoiKham.id, hoTen, gioiTinh, ngaySinh, cccd, bhyt, sdt, diaChi,
          mucHuongBHYT: mucHuong || undefined,
          khuPho: isFieldOn(cfg, "khuPho") ? khuPho : undefined,
          xaPhuong: isFieldOn(cfg, "xaPhuong") ? xaPhuong : undefined,
          sdtNguoiNha: sdt ? undefined : "Chưa cung cấp",
          forceCreate,
          boQuaTrung: forceCreate,
        }),
      });
      const data = await readJson(res);
      if (!res.ok) {
        if (res.status === 409 || data.isDuplicate || (data.error && data.error.includes("Bệnh nhân đã có trong buổi khám"))) {
          setDupWarning(data.error || "Bệnh nhân này đã có trong danh sách buổi khám hôm nay.");
          return;
        }
        setErr(loiTuResponse(res, data, "Không thể lưu hồ sơ"));
        return;
      }
      onCreated(data);
    } catch { setErr("Mất kết nối máy chủ"); }
    finally { setSaving(false); }
  };

  return (
    <Modal
      open={true}
      onClose={onClose}
      closeOnOutsideClick={false}
      title={buoiKham.coSo?.ten || "Tiếp nhận bệnh nhân mới"}
      subtitle={<span className="font-mono flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 text-[var(--teal-deep)] inline" /> {fmtBuoiKhamName(buoiKham)}</span>}
      icon={UserPlus}
      maxWidth="max-w-[760px]"
      noPadding
    >
      <form onSubmit={submit} className="p-3.5 sm:px-5 sm:py-3 space-y-2.5 bg-[var(--surface-bg)]">
        {/* QR Scanner Card (Đã cách ly re-render và chống nhảy tab Tiếng Việt) */}
        <BarcodeScannerInput
          onScan={(text) => applyScan(text)}
          onOpenCamera={() => setCameraOpen(true)}
          lookupStatus={lookup}
          lookupMsg={lookupMsg}
          onRetryLookup={() => lookupBhxh(cccd || bhyt, hoTen, ngaySinh, true)}
          theBhytMa={theBhyt?.maThe}
          autoFocus={true}
          onClear={handleResetForm}
        />

        {err && (
          <div className="p-4 bg-[var(--rose-soft)] border border-[var(--rose)]/30 rounded-2xl text-[13.5px] font-semibold text-[var(--rose)] flex items-center gap-3.5 shadow-sm animate-shake">
            <div className="w-8 h-8 rounded-full bg-[var(--rose)] text-white flex items-center justify-center shrink-0 shadow-xs"><X className="w-4 h-4 stroke-[3]" /></div>
            <div><div className="font-bold">Không thể tiếp nhận</div><div className="text-[12.5px] font-normal opacity-90 mt-0.5">{err}</div></div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-x-4 gap-y-2.5">
          {/* Row 1: Họ và tên * (6) | CCCD (6) */}
          <div className="sm:col-span-6">
            <Field label="Họ và tên" required>
              <input value={hoTen} onChange={(e) => handleHoTenChange(e.target.value)} required className="input-field font-semibold text-[15px]" placeholder="VD: NGUYỄN VĂN A" />
            </Field>
          </div>
          <div className="sm:col-span-6">
            <Field label="CCCD">
              <input value={cccd} onChange={(e) => handleCccdChange(e.target.value)} className="input-field font-mono font-bold tracking-wider text-[14.5px]" placeholder="000000000000" maxLength={12} />
            </Field>
          </div>

          {/* Row 2: Giới tính * (6) | Mã thẻ BH (6) */}
          <div className="sm:col-span-6">
            <Field label="Giới tính" required>
              <div className="flex items-center gap-5 h-10 px-1">
                {["Nam", "Nữ", "Khác"].map((g) => (
                  <label key={g} className="flex items-center gap-2 cursor-pointer select-none">
                    <input type="radio" name="gioiTinh" checked={gioiTinh === g} onChange={() => setGioiTinh(g)} className="w-4.5 h-4.5 accent-[var(--teal-deep)] cursor-pointer" />
                    <span className="text-[14px] font-medium text-[var(--ink)]">{g}</span>
                  </label>
                ))}
              </div>
            </Field>
          </div>
          <div className="sm:col-span-6">
            <Field label="Mã thẻ BH">
              <div className="flex gap-2">
                <div className="relative flex-1 min-w-0">
                  <input
                    value={bhyt}
                    onChange={(e) => handleBhytChange(e.target.value)}
                    className="input-field font-mono uppercase font-bold text-[var(--navy-deep)] pr-8 tracking-wider text-[14.5px]"
                    placeholder="VD: DN4838321436964"
                    maxLength={15}
                  />
                  {bhyt && (
                    <button
                      type="button"
                      onClick={() => { setBhyt(""); setTheBhyt(null); setLookup("idle"); }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--mute)] hover:text-[var(--ink)] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => lookupBhxh(bhyt || cccd, hoTen, ngaySinh, true)}
                  disabled={(!bhyt.trim() && !cccd.trim()) || lookup === "loading"}
                  className="btn btn-secondary px-3.5 h-10 font-bold shrink-0 border-[var(--teal)]/40 hover:border-[var(--teal-deep)] bg-[var(--surface)] hover:bg-[var(--teal-soft)]/50 text-[var(--teal-deep)] text-[13px] flex items-center gap-1.5 transition shadow-2xs cursor-pointer"
                  title="Bấm để tra cứu thông tin thẻ BHYT trên cổng BHXH"
                >
                  {lookup === "loading" ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-[var(--teal-deep)]" />
                      <span>Đang tra...</span>
                    </>
                  ) : (
                    <>
                      <Search className="w-4 h-4 text-[var(--teal-deep)]" />
                      <span>Tra cứu BHYT</span>
                    </>
                  )}
                </button>
              </div>
            </Field>
          </div>

          {/* Row 3: Ngày sinh * (6) | Điện thoại (6) */}
          <div className="sm:col-span-6">
            <Field label="Ngày sinh" required>
              <DateField value={ngaySinh} onChange={setNgaySinh} placeholder="dd/mm/yyyy" birth />
            </Field>
          </div>
          <div className="sm:col-span-6">
            <Field label="Điện thoại">
              <input value={sdt} onChange={(e) => handleSdtChange(e.target.value)} className="input-field font-mono font-semibold text-[14.5px]" placeholder="0900 000 000" />
            </Field>
          </div>

          {/* Row 4: Địa chỉ (12) */}
          {isFieldOn(cfg, "diaChi") && (
            <div className="sm:col-span-12">
              <Field label="Địa chỉ">
                <input value={diaChi} onChange={(e) => handleDiaChiChange(e.target.value)} className="input-field" placeholder="Số nhà, đường, thôn/ấp..." />
              </Field>
            </div>
          )}

          {/* Nếu có BHYT / lỗi tra cứu / có dữ liệu thẻ -> Hiển thị Mức hưởng BHYT (%) để nhân viên chọn */}
          {(bhyt.trim().length > 0 || theBhyt || lookup === "fail") && (
            <div className="sm:col-span-6">
              <Select label="Mức hưởng BHYT (%)" value={mucHuong} onChange={setMucHuong} opts={MUC_HUONG_OPTS} labels={MUC_HUONG_LABELS} placeholder="Chọn mức hưởng…" />
            </div>
          )}

          {/* Thông báo lỗi tra cứu BHYT kèm hướng dẫn trấn an không ảnh hưởng tiếp nhận */}
          {lookup === "fail" && (
            <div className="sm:col-span-12 p-3.5 rounded-xl bg-[var(--amber-soft)]/90 border border-[var(--amber)]/30 text-[12.5px] text-[var(--amber-deep)] flex items-start justify-between gap-3 animate-fade-in shadow-2xs">
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 text-[var(--amber-deep)] shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-[var(--amber-deep)]">
                    {lookupMsg || "Chưa kết nối được cổng BHXH"}
                  </div>
                  <div className="text-[12px] text-[var(--amber-deep)] mt-0.5 leading-relaxed">
                    Lỗi tra cứu không ảnh hưởng đến tiếp nhận. Bạn vẫn có thể nhập Mã thẻ BH hoặc chọn <b>Mức hưởng BHYT (%)</b> để tiếp nhận bình thường.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => lookupBhxh(bhyt || cccd, hoTen, ngaySinh, true)}
                className="px-3 py-1.5 text-xs font-bold bg-[var(--surface)] text-[var(--amber-deep)] border border-[var(--amber)]/40 rounded-lg hover:bg-[var(--amber)]/15 shrink-0 flex items-center gap-1.5 cursor-pointer transition shadow-2xs"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Thử lại
              </button>
            </div>
          )}

          {theBhyt && (
            <div className="sm:col-span-12">
              <BhytResultCard the={theBhyt} notification={lookupMsg} />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 pt-1">
          <button
            type="button"
            onClick={handleResetForm}
            className="btn btn-secondary px-4 py-2.5 font-bold h-11 rounded-xl text-[var(--mute)] hover:text-[var(--rose)] border border-dashed hover:border-[var(--rose)]/40 flex items-center gap-1.5 cursor-pointer transition text-[13px]"
            title="Xóa trắng toàn bộ form để nhập lại từ đầu"
          >
            <RefreshCw className="w-4 h-4" /> Làm mới form
          </button>
          <div className="flex items-center gap-3">
            <button type="button" onClick={onClose} className="btn btn-secondary px-6 py-2.5 font-bold h-11 rounded-xl">Hủy bỏ</button>
            <button type="submit" disabled={saving} className="btn btn-primary px-8 py-2.5 font-bold h-11 rounded-xl shadow-lg shadow-[var(--navy)]/20 min-w-[160px] justify-center">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Check className="w-4 h-4 stroke-[3] text-[var(--teal-ink)]" /> Tiếp nhận mới</>}
            </button>
          </div>
        </div>
      </form>
      <CameraScannerModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onScan={(text) => {
          setCameraOpen(false);
          applyScan(text);
        }}
      />

      {/* Modal Confirm Cảnh Báo Trùng Lặp Bệnh Nhân */}
      {dupWarning && (
        <Modal
          open={true}
          onClose={() => setDupWarning(null)}
          title="Cảnh báo trùng lặp bệnh nhân"
          icon={AlertTriangle}
          maxWidth="max-w-[500px]"
          className="!z-[1100]"
          footer={
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 w-full">
              <button
                type="button"
                onClick={handleResetForm}
                className="btn btn-secondary h-10 px-4 text-[13px] font-bold border-[var(--rose)]/30 text-[var(--rose)] hover:bg-[var(--rose-soft)] hover:border-[var(--rose)]/50 cursor-pointer"
              >
                Không lưu & Reset form
              </button>
              <button
                type="button"
                onClick={() => submit(undefined, true)}
                disabled={saving}
                className="btn h-10 px-5 text-[13px] font-bold text-white cursor-pointer bg-[var(--amber-deep)] hover:bg-[var(--amber-ink)] shadow-[var(--shadow-sm)] active:scale-[0.98]"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4 stroke-[3]" />}
                Tiếp tục lưu
              </button>
            </div>
          }
        >
          <div className="space-y-4 text-[14px]">
            <div className="flex items-start gap-3.5 p-4 rounded-[var(--r-lg)] bg-[var(--amber-soft)] border border-[var(--amber)]/25 border-l-[3px] border-l-[var(--amber)] shadow-[var(--shadow-xs)]">
              <AlertTriangle className="w-5 h-5 text-[var(--amber-deep)] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="font-bold text-[14.5px] text-[var(--amber-ink)]">Phát hiện hồ sơ đã tồn tại</div>
                <div className="mt-1 text-[13px] leading-relaxed text-[var(--ink-soft)] break-words">{dupWarning}</div>
              </div>
            </div>

            <p className="text-[var(--ink)] leading-relaxed font-medium">
              Anh/chị có chắc chắn muốn tiếp tục lưu hồ sơ mới này vào danh sách khám không?
            </p>
          </div>
        </Modal>
      )}
    </Modal>
  );
}

/** Giá trị chỉ-đọc suy từ đợt khám / tài khoản — hiển thị gọn, không giả dạng ô nhập. */
function Meta({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline gap-1.5 min-w-0">
      <dt className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--mute)] shrink-0">{k}</dt>
      <dd className={`text-[13px] font-semibold text-[var(--ink)] truncate ${mono ? "font-mono" : ""}`}>{v}</dd>
    </div>
  );
}

function Row({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="flex gap-1">
      <dt className="w-[64px] shrink-0 text-[var(--mute)]">{k}:</dt>
      <dd className={`flex-1 min-w-0 ${mono ? "font-mono text-[11px]" : ""}`}>{v}</dd>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════════════════
// Sửa thông tin tiếp nhận của bệnh nhân (mở từ nút bút chì)
function EditInfoModal({ patient, cfg, coSoId, onClose, onSaved }: { patient: HoSo; cfg: FieldConfig; coSoId?: string; onClose: () => void; onSaved: () => void }) {
  const [hoTen, setHoTen] = useState(patient.hoTen);
  const [gioiTinh, setGioiTinh] = useState(patient.gioiTinh || "Nam");
  const [ngaySinh, setNgaySinh] = useState(patient.ngaySinh ? new Date(patient.ngaySinh).toISOString().slice(0, 10) : "");
  const [cccd, setCccd] = useState(patient.cccd || "");
  const [bhyt, setBhyt] = useState(patient.bhyt || "");
  const [sdt, setSdt] = useState(patient.sdt || "");
  const [diaChi, setDiaChi] = useState(patient.diaChi || "");
  const [khuPho, setKhuPho] = useState(patient.khuPho || "");
  const [xaPhuong, setXaPhuong] = useState(patient.xaPhuong || "");
  const [mucHuong, setMucHuong] = useState(patient.mucHuongBHYT != null ? String(patient.mucHuongBHYT) : mucHuongFromThe(patient.bhyt));
  const [scan, setScan] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [lookup, setLookup] = useState<"idle" | "loading" | "ok" | "fail">("idle");
  const [lookupMsg, setLookupMsg] = useState("");
  const [theBhyt, setTheBhyt] = useState<ThongTinTheBHYT | null>(null);
  // Huỷ lượt tra cứu cũ khi quét thẻ mới — tránh kết quả về trễ ghi đè lên thẻ vừa quét
  const lookupAbortRef = useRef<AbortController | null>(null);

  useEffect(() => () => lookupAbortRef.current?.abort(), []);
  // Mã thẻ đổi → suy lại mức hưởng; bỏ qua khi tra cứu vừa báo thẻ hết hạn, hoặc hồ sơ đang ghi thẻ hết hạn
  const theHetHanRef = useRef(patient.mucHuongBHYT === 0);
  useEffect(() => {
    if (theHetHanRef.current) return;
    const m = mucHuongFromThe(bhyt);
    if (m) setMucHuong(m);
  }, [bhyt]);

  const lookupBhxh = async (ma: string, ten: string, dob: string, forceRefresh = false) => {
    if (!ma.trim() || !ten.trim()) { setLookup("fail"); setLookupMsg("Cần CCCD/mã thẻ + họ tên để tra cứu"); return; }
    lookupAbortRef.current?.abort();
    const ac = new AbortController();
    lookupAbortRef.current = ac;
    setLookup("loading"); setLookupMsg("Đang tra cứu BHYT…");
    try {
      const res = await fetch("/api/bhxh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ac.signal,
        body: JSON.stringify({
          maThe: ma.trim(),
          cccd: ma.trim(),
          hoTen: ten.trim(),
          ngaySinh: dob,
          coSoId: coSoId || undefined,
          forceRefresh,
        }),
      });
      const r = await readJson(res);
      if (ac.signal.aborted) return;
      if (r.the && (r.the.maThe || r.maThe)) {
        const ma = String(r.the.maThe || r.maThe).toUpperCase();
        setBhyt(ma);
        setTheBhyt(r.the);
        setLookup(r.success ? "ok" : "fail");
        setLookupMsg(r.notification || r.the.ghiChu || (r.success ? `Tìm thấy thẻ: ${ma}` : `Thẻ hết hạn (${r.the.gtTheDen || "Đã hết hạn"}). Đã tự động điền thông tin thẻ.`));
        applyBhxhDataToForm(r.the, setHoTen, setNgaySinh, setGioiTinh, setDiaChi, (v) => setCccd((prev) => prev.trim() || v), setMucHuong);
        // Thẻ hết hạn: GIỮ mã thẻ nhưng mức hưởng = "Thẻ hết hạn" (0) — tránh tư vấn nhầm là được BHYT chi trả
        theHetHanRef.current = !r.success;
        if (!r.success) setMucHuong("0");
      } else if (r.success && r.maThe) {
        setBhyt(String(r.maThe).toUpperCase());
        setLookup("ok");
        setLookupMsg(r.notification || `Tìm thấy mã thẻ: ${r.maThe}`);
      } else {
        setTheBhyt(r.the || null);
        setLookup("fail");
        setLookupMsg(r.error || r.notification || loiTuResponse(res, r, "Không tìm thấy thẻ BHYT"));
      }
    } catch (e: any) {
      if (e?.name === "AbortError") return;
      setTheBhyt(null);
      setLookup("fail");
      setLookupMsg("Mất kết nối cổng BHXH");
    }
  };

  const applyScan = useCallback((rawStr?: string) => {
    const target = (rawStr !== undefined ? rawStr : scan).trim();
    if (!target) return;
    const parsed = parseQRData(target);

    if (parsed.type === "CCCD") {
      if (parsed.cccd) setCccd(parsed.cccd);
      if (parsed.hoTen) setHoTen(parsed.hoTen.trim().toUpperCase());
      if (parsed.ngaySinhIso) setNgaySinh(parsed.ngaySinhIso);
      if (parsed.gioiTinh) setGioiTinh(parsed.gioiTinh);
      if (parsed.diaChi) setDiaChi(parsed.diaChi);
      setScan("");
      if (parsed.cccd && parsed.hoTen) {
        lookupBhxh(parsed.cccd, parsed.hoTen, parsed.ngaySinhIso || "");
      }
    } else if (parsed.type === "BHYT") {
      if (parsed.maThe) setBhyt(parsed.maThe.toUpperCase());
      if (parsed.hoTen) setHoTen(parsed.hoTen.trim().toUpperCase());
      if (parsed.ngaySinhIso) setNgaySinh(parsed.ngaySinhIso);
      if (parsed.gioiTinh) setGioiTinh(parsed.gioiTinh);
      if (parsed.diaChi) setDiaChi(parsed.diaChi);
      setScan("");
      if (parsed.maThe && parsed.hoTen) {
        lookupBhxh(parsed.maThe, parsed.hoTen, parsed.ngaySinhIso || "");
      }
    } else if (parsed.type === "CARD_ONLY") {
      if (parsed.maThe) {
        setBhyt(parsed.maThe.toUpperCase());
        setScan("");
        if (hoTen || cccd) lookupBhxh(parsed.maThe, hoTen || cccd, ngaySinh);
      }
    } else if (parsed.type === "CCCD_ONLY") {
      if (parsed.cccd) {
        setCccd(parsed.cccd);
        setScan("");
        if (hoTen) lookupBhxh(parsed.cccd, hoTen, ngaySinh);
      }
    } else {
      setScan("");
    }
  }, [scan, hoTen, cccd, ngaySinh]);

  const handleCccdChange = (val: string) => {
    if (val.includes("|")) { applyScan(val); return; }
    setCccd(val.replace(/\D/g, "").slice(0, 12));
  };
  const handleHoTenChange = (val: string) => {
    if (val.includes("|")) { applyScan(val); return; }
    setHoTen(val.toUpperCase());
  };
  const handleBhytChange = (val: string) => {
    if (val.includes("|")) { applyScan(val); return; }
    theHetHanRef.current = false; // gõ tay mã thẻ → suy lại mức hưởng bình thường
    const clean = val.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 15);
    setBhyt(clean);
  };
  const handleDiaChiChange = (val: string) => {
    if (val.includes("|")) { applyScan(val); return; }
    setDiaChi(val);
  };
  const handleSdtChange = (val: string) => {
    if (val.includes("|")) { applyScan(val); return; }
    setSdt(val.replace(/\D/g, "").slice(0, 10));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hoTen.trim()) { setErr("Họ tên không được để trống"); return; }
    if (cccd && !/^\d{9,12}$/.test(cccd)) { setErr("Số CCCD phải gồm 9 hoặc 12 chữ số"); return; }
    if (bhyt && bhyt.length < 10) { setErr("Mã BHYT không hợp lệ (ít nhất 10 ký tự)"); return; }
    setSaving(true);
    setErr("");
    try {
      const res = await fetch(`/api/csr/hoso/${patient.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hoTen: hoTen.trim(),
          gioiTinh,
          ngaySinh: ngaySinh || null,
          cccd: cccd.trim() || null,
          bhyt: bhyt.trim() || null,
          sdt: sdt.trim() || null,
          diaChi: diaChi.trim() || null,
          khuPho: khuPho.trim() || null,
          xaPhuong: xaPhuong.trim() || null,
          mucHuongBHYT: mucHuong ? Number(mucHuong) : null,
        }),
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(loiTuResponse(res, data, "Không thể cập nhật hồ sơ"));
      onSaved();
      onClose();
    } catch (e: any) {
      setErr(e?.message || "Mất kết nối máy chủ, chưa lưu được thông tin");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={true}
      onClose={onClose}
      closeOnOutsideClick={false}
      title="Sửa thông tin bệnh nhân"
      icon={Pencil}
      maxWidth="max-w-[650px]"
      noPadding
    >
      <form onSubmit={submit} className="px-6 py-3.5 space-y-3 bg-[var(--surface)]">
        {err && <div className="p-3 bg-[var(--rose-soft)] border border-[var(--rose)] rounded-[var(--r-md)] text-[12px] font-semibold text-[var(--rose)]">{err}</div>}

        {/* Quét mã vạch (Tối ưu cách ly re-render và khóa phím tắt Tiếng Việt) */}
        <BarcodeScannerInput
          onScan={(text) => applyScan(text)}
          onOpenCamera={() => setCameraOpen(true)}
          compact={true}
          autoFocus={false}
        />

        <Field label="Họ và tên" required><input value={hoTen} onChange={(e) => handleHoTenChange(e.target.value)} required className="input-field" /></Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-4">
          <Field label="Giới tính" required>
            <div className="flex items-center gap-5 h-[42px]">{["Nam", "Nữ", "Khác"].map((g) => <label key={g} className="flex items-center gap-1.5 cursor-pointer text-[14px]"><input type="radio" name="egt" checked={gioiTinh === g} onChange={() => setGioiTinh(g)} className="accent-[var(--navy)] w-4 h-4" />{g}</label>)}</div>
          </Field>
          <Field label="Ngày sinh"><DateField value={ngaySinh} onChange={setNgaySinh} birth /></Field>
          <Field label="CCCD"><input value={cccd} onChange={(e) => handleCccdChange(e.target.value)} className="input-field font-mono" /></Field>
          <Field label="Điện thoại"><input value={sdt} onChange={(e) => handleSdtChange(e.target.value)} className="input-field font-mono" /></Field>
        </div>

        <Field label="Mã thẻ BHYT (Tự động tra cứu quyền lợi BHXH)">
          <div className="flex gap-2.5">
            <div className="relative flex-1">
              <input
                value={bhyt}
                onChange={(e) => handleBhytChange(e.target.value)}
                className="input-field h-10 font-mono uppercase font-bold text-[var(--navy-deep)] pr-9 text-[14.5px]"
                placeholder="VD: DN4838321436964"
              />
              {bhyt && <button type="button" onClick={() => { setBhyt(""); setTheBhyt(null); setLookup("idle"); }} className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--mute)] hover:text-[var(--ink)]"><X className="w-4 h-4" /></button>}
            </div>
            <button
              type="button"
              onClick={() => lookupBhxh(bhyt || cccd, hoTen, ngaySinh, true)}
              disabled={(!bhyt.trim() && !cccd.trim()) || lookup === "loading"}
              className="btn btn-secondary px-4 h-10 font-bold shrink-0 border-[var(--teal)]/40 hover:border-[var(--teal-deep)] bg-[var(--surface)] hover:bg-[var(--teal-soft)]/50 text-[var(--teal-deep)] text-[13px] flex items-center gap-1.5 transition shadow-2xs cursor-pointer"
              title="Bấm để tra cứu thông tin thẻ BHYT trên cổng BHXH"
            >
              {lookup === "loading" ? <Loader2 className="w-4 h-4 animate-spin text-[var(--teal-deep)]" /> : <Search className="w-4 h-4 text-[var(--teal-deep)]" />} Tra cứu BHYT
            </button>
          </div>
          {lookup === "fail" && (
            <div className="mt-2.5 p-3 rounded-xl bg-[var(--amber-soft)]/90 border border-[var(--amber)]/30 text-[12px] text-[var(--amber-deep)] flex items-start justify-between gap-2.5 animate-fade-in shadow-2xs">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-[var(--amber-deep)] shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-[var(--amber-deep)]">{lookupMsg || "Chưa kết nối được cổng BHXH"}</div>
                  <div className="text-[11.5px] text-[var(--amber-deep)] mt-0.5">Không ảnh hưởng đến lưu hồ sơ. Bạn có thể tự chỉnh sửa thông tin hoặc bấm Thử lại.</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => lookupBhxh(bhyt || cccd, hoTen, ngaySinh, true)}
                className="px-2.5 py-1 text-xs font-bold bg-[var(--surface)] text-[var(--amber-deep)] border border-[var(--amber)]/40 rounded-lg hover:bg-[var(--amber)]/15 shrink-0 flex items-center gap-1 cursor-pointer transition shadow-2xs"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Thử lại
              </button>
            </div>
          )}
          {lookup === "ok" && !theBhyt && (
            <div className="mt-2 text-[12.5px] font-semibold text-[var(--teal-deep)] flex items-center justify-between gap-2 min-w-0">
              <span className="flex items-center gap-1.5 min-w-0 flex-1">
                <Check className="w-4 h-4 stroke-[3] shrink-0" />
                <span className="truncate flex-1 min-w-0">Thẻ BHYT hợp lệ</span>
              </span>
              <span className="font-mono bg-[var(--teal)] text-white px-3 py-0.5 rounded-[4px] text-[12px] font-bold shadow-sm shrink-0">
                Mức hưởng: {bhytLevel(bhyt)}
              </span>
            </div>
          )}
          {theBhyt && (
            <div className="mt-2.5">
              <BhytResultCard the={theBhyt} notification={lookupMsg} />
            </div>
          )}
          {lookup === "loading" && (
            <div className="mt-2.5 p-3 rounded-xl bg-[var(--navy-50)] border border-[var(--navy)]/20 space-y-2.5 animate-fade-in">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--navy)]">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" /> {lookupMsg}
              </div>
              <SkeletonForm fields={2} cols={2} />
            </div>
          )}
          {lookup === "fail" && (
            <div className="mt-2.5 p-2.5 rounded-xl bg-[var(--rose-soft)] border border-[var(--rose)]/30 flex items-center gap-2 text-[13px] font-semibold text-[var(--rose)] animate-fade-in">
              <X className="w-4 h-4 shrink-0" /> {lookupMsg}
            </div>
          )}
          {lookup === "idle" && bhyt.trim() && (
            <div className="mt-2 text-[12.5px] font-semibold text-[var(--teal-deep)] flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--teal)]" />
              <span>Mức hưởng dự kiến: {bhytLevel(bhyt)}</span>
            </div>
          )}
        </Field>

        <Select label="Mức hưởng BHYT (%)" value={mucHuong} onChange={setMucHuong} opts={MUC_HUONG_OPTS} labels={MUC_HUONG_LABELS} placeholder="Chọn mức hưởng…" />

        {isFieldOn(cfg, "diaChi") && (
          <Field label="Địa chỉ"><input value={diaChi} onChange={(e) => setDiaChi(e.target.value)} className="input-field" placeholder="Số nhà, đường, thôn/ấp..." /></Field>
        )}
        <div className="flex justify-end gap-3 pt-1"><button type="button" onClick={onClose} className="btn btn-secondary px-5 py-2.5 font-bold">Hủy</button><button type="submit" disabled={saving} className="btn btn-primary px-8 py-2.5 font-bold">{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4 text-[var(--teal-ink)]" />} Lưu</button></div>
      </form>
      <CameraScannerModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onScan={(text) => {
          setCameraOpen(false);
          applyScan(text);
        }}
      />
    </Modal>
  );
}

export default function ExamPage() {
  const { buoiKhamId } = useParams<{ buoiKhamId: string }>();
  const { data: session } = useSession();
  const { addToast } = useToast();
  const confirm = useConfirm();

  const [buoiKham, setBuoiKham] = useState<BuoiKham | null>(null);
  const [patients, setPatients] = useState<HoSo[]>([]);
  const [selId, setSelId] = useState<string | null>(null);
  const [showList, setShowList] = useState(false);
  const [showMobileDetail, setShowMobileDetail] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showReg, setShowReg] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [showCompletePending, setShowCompletePending] = useState(false);
  const [completingPending, setCompletingPending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState("");
  const [sortBy, setSortBy] = useState<"queue" | "stt_asc" | "stt_desc" | "latest">("queue");
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [newPatientAnimation, setNewPatientAnimation] = useState(false);

  const [f, setF] = useState(EMPTY);
  const [baseline, setBaseline] = useState(() => JSON.stringify(EMPTY));
  const dirty = JSON.stringify(f) !== baseline;

  /* In phiếu khám: nạp trang phiếu vào khung ẩn rồi mở thẳng hộp thoại in (không mở tab mới). */
  const [dangInPhieu, setDangInPhieu] = useState(false);
  const inPhieuKham = (hoSoId: string) => {
    document.getElementById("khung-in-phieu")?.remove();
    setDangInPhieu(true);
    const khung = document.createElement("iframe");
    khung.id = "khung-in-phieu";
    khung.title = "Phiếu khám";
    khung.setAttribute("aria-hidden", "true");
    khung.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
    const don = () => {
      window.removeEventListener("message", nhan);
      setTimeout(() => khung.remove(), 500);
    };
    const nhan = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== khung.contentWindow || e.data?.nguon !== "phieu-kham") return;
      setDangInPhieu(false);
      if (e.data.loai === "loi") {
        addToast({ type: "error", message: `Không in được phiếu khám: ${e.data.loi}` });
        don();
      } else {
        khung.contentWindow?.addEventListener("afterprint", don, { once: true });
      }
    };
    window.addEventListener("message", nhan);
    // phòng khi trình duyệt không báo afterprint: tự dọn sau 5 phút
    setTimeout(() => { setDangInPhieu(false); don(); }, 5 * 60 * 1000);
    khung.src = `/in/phieu-kham/${encodeURIComponent(hoSoId)}?nhung=1`;
    document.body.appendChild(khung);
  };

  // Cấu hình bật/tắt trường phiếu khám của cơ sở
  const [cfg, setCfg] = useState<FieldConfig>({});

  // Lời gọi nạp danh sách bệnh nhân đang bay — dùng để gộp các lần trùng nhau
  const inflightListRef = useRef<{ url: string; p: Promise<HoSo[] | null> } | null>(null);

  const selected = useMemo(() => patients.find((p) => p.id === selId) || null, [patients, selId]);
  const isDone = selected && selected.trangThai !== "TiepNhan";
  const userRole = session?.user?.role;
  const canCreateHoSo = can(userRole, "hoso.create");
  const canClinical = can(userRole, "hoso.clinical");
  // Đợt đã qua ngày: chỉ Quản trị viên được sửa phiếu khám (server cũng chặn — xem lib/khoaSua)
  // (Quản trị viên mở khoá đợt → trangThai "moKhoa" → sửa lại được như chưa qua ngày)
  const khoaQuaNgay = dotBiKhoa(buoiKham) && !duocSuaSauNgayKham(userRole);
  const readOnly = (!canCreateHoSo && !canClinical) || khoaQuaNgay;
  /* NV tư vấn mặc định = người đang đăng nhập. Phiên đăng nhập thường tải xong SAU khi hồ sơ được nạp,
     nên không điền vào state lúc nạp mà dùng làm giá trị dự phòng khi hiển thị và khi lưu. */
  const tenDangNhap = readOnly ? "" : session?.user?.name || "";

  /* Gợi ý ô "Nhân viên tư vấn": tư vấn viên của cơ sở + tên đã từng nhập trên hồ sơ của cơ sở */
  const coSoDot = buoiKham?.coSoId;
  const [dsTuVan, setDsTuVan] = useState<string[]>([]);
  // Đang gõ ô NV tư vấn của hồ sơ này: cho phép xoá trắng để gõ lại (không bật về tên đăng nhập)
  const [goTuVanId, setGoTuVanId] = useState<string | null>(null);
  useEffect(() => {
    if (!coSoDot) return;
    let huy = false;
    fetch(`/api/csr/tuvanvien?coSoId=${encodeURIComponent(coSoDot)}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d: unknown) => { if (!huy && Array.isArray(d)) setDsTuVan(d.filter((x): x is string => typeof x === "string")); })
      .catch(() => {});
    return () => { huy = true; };
  }, [coSoDot]);
  const goiYTuVan = useMemo(() => {
    const ten = session?.user?.name;
    return ten && !dsTuVan.includes(ten) ? [ten, ...dsTuVan] : dsTuVan;
  }, [dsTuVan, session?.user?.name]);

  /** Khuyến nghị hiệu lực: nếu bật "Hướng xử trí" thì suy từ đó, không thì dùng trường cũ. */
  const effKhuyenNghi = isFieldOn(cfg, "huongXuTri") ? huongXuTriToKhuyenNghi(f.huongXuTri) : f.khuyenNghi;

  const loadForm = useCallback((p: HoSo) => {
    // Parse chẩn đoán theo MP và MT nếu có
    const cdMP = parseDiag(p.chanDoanMP ?? null);
    const cdMT = parseDiag(p.chanDoanMT ?? null);
    let cdKhacMP = p.chanDoanKhacMP || "";
    let cdKhacMT = p.chanDoanKhacMT || "";

    // Fallback nếu dữ liệu cũ chưa tách riêng MP/MT
    if (cdMP.length === 0 && cdMT.length === 0) {
      const allDiag = parseDiag(p.chanDoan);
      allDiag.forEach((d) => {
        if (d.includes("(MP)") || d.startsWith("MP:")) {
          cdMP.push(d.replace(" (MP)", "").replace(/^MP:\s*/, "").trim());
        } else if (d.includes("(MT)") || d.startsWith("MT:")) {
          cdMT.push(d.replace(" (MT)", "").replace(/^MT:\s*/, "").trim());
        } else if (p.matKham === "Mắt phải") {
          cdMP.push(d);
        } else if (p.matKham === "Mắt trái") {
          cdMT.push(d);
        } else {
          cdMP.push(d);
        }
      });
      if (p.chanDoanKhac) {
        if (p.matKham === "Mắt trái") cdKhacMT = p.chanDoanKhac;
        else cdKhacMP = p.chanDoanKhac;
      }
    }

    const next = {
      thiLucMP: p.thiLucMP || "", thiLucMT: p.thiLucMT || "",
      ...(() => {
        const a = tachDoKinh(p.doKinhMP), b = tachDoKinh(p.doKinhMT);
        return { cauMP: a.cau, truMP: a.tru, trucMP: a.truc, addMP: a.add, cauMT: b.cau, truMT: b.tru, trucMT: b.truc, addMT: b.add };
      })(),
      thiLucCoKinhMP: p.thiLucCoKinhMP || "", thiLucCoKinhMT: p.thiLucCoKinhMT || "", kcdt: p.kcdt || "",
      tienSuPhauThuat: parseDiag(p.tienSuPhauThuat ?? "[]"),
      matKham: p.matKham || "",
      chanDoanMP: cdMP, chanDoanKhacMP: cdKhacMP,
      chanDoanMT: cdMT, chanDoanKhacMT: cdKhacMT,
      chanDoan: parseDiag(p.chanDoan), chanDoanKhac: p.chanDoanKhac || "", khuyenNghi: p.khuyenNghi || "",
      sdt: p.sdt || "", nhom: p.nhom || "",
      // Chưa ghi bệnh sử → mặc định "Không" (đa số BN không có), chọn "Có" khi cần
      benhSu: p.benhSu == null ? "Không" : boolToChoice(p.benhSu), loaiBenhSu: parseDiag(p.loaiBenhSu ?? "[]"), loaiBenhSuKhac: p.loaiBenhSuKhac || "",
      chieuCao: p.chieuCao || "", canNang: p.canNang || "",
      benhLy: p.benhLy || "", loaiBenhLy: parseDiag(p.loaiBenhLy ?? "[]"), loaiBenhLyKhac: p.loaiBenhLyKhac || "",
      huongXuTri: p.huongXuTri || "", huongXuTriKhac: p.huongXuTriKhac || "",
      // Hồ sơ cũ lưu cả chuỗi đoàn "BS A, BS B" → coi như chưa chọn, bắt chọn đúng 1 người.
      bacSiChiDinh: bacSiDon(p.bacSiChiDinh) || (parseDoctorList(buoiKham?.bacSiKham).length === 1 ? parseDoctorList(buoiKham?.bacSiKham)[0] : ""),
      // Chưa có ai tư vấn → mặc định người đang đăng nhập
      nhanVienTuVan: p.nhanVienTuVan || p.tuVanVien?.hoTen || "",
      xacNhanDieuTri: boolToChoice(p.xacNhanDieuTri), lyDoKhongDieuTri: p.lyDoKhongDieuTri || "",
      ngayDieuTri: p.ngayDieuTri ? new Date(p.ngayDieuTri).toISOString().slice(0, 10) : "",
      ghiChuTuVan: p.ghiChuTuVan || "",
    };
    setF(next); setBaseline(JSON.stringify(next));
  }, [buoiKham?.bacSiKham]);

  const fetchPatients = useCallback(async (keepSel?: string, forceForm = false) => {
    const targetId = decodeURIComponent(buoiKhamId || "").normalize("NFC");
    const url = `/api/csr/hoso?buoiKhamId=${encodeURIComponent(targetId)}&search=${encodeURIComponent(search)}`;

    // Sau khi lưu, danh sách bị nạp lại 2 lần: một lần từ onSaved và một lần từ sự kiện SSE hoso_change.
    // Gộp các lời gọi trùng URL đang bay lại làm một để khỏi tốn thêm một vòng ~1.5s.
    let entry = inflightListRef.current;
    if (!entry || entry.url !== url) {
      const req = (async (): Promise<HoSo[] | null> => {
        try {
          const res = await fetch(url);
          return res.ok ? await readJson<HoSo[]>(res) : null;
        } catch {
          return null; // lỗi mạng: giữ nguyên danh sách đang hiển thị, không xoá trắng
        }
      })();
      entry = { url, p: req };
      inflightListRef.current = entry;
      const done = entry;
      void req.then(() => {
        if (inflightListRef.current === done) inflightListRef.current = null;
      });
    }

    const fetched = await entry.p;
    if (!fetched) return [];
    const data: HoSo[] = fetched;
    setPatients(data);

    // Tự động chọn bệnh nhân:
    // 1. keepSel chỉ định rõ
    // 2. selId hiện tại nếu còn tồn tại
    // 3. Ca đầu tiên đang chờ khám (TiepNhan)
    // 4. Ca đầu tiên bất kỳ trong đợt
    const next = (keepSel ? data.find((p) => p.id === keepSel) : null)
      || (selId ? data.find((p) => p.id === selId) : null)
      || data.find((p) => p.trangThai === "TiepNhan")
      || data[0]
      || null;

    if (next) {
      if (forceForm || next.id !== selId) loadForm(next);
      setSelId(next.id);
    } else {
      setSelId(null);
    }
    return data;
  }, [buoiKhamId, search, selId, loadForm]);

  // Đảm bảo luôn tự động chọn bệnh nhân đầu tiên khi có danh sách bệnh nhân
  useEffect(() => {
    if (patients.length > 0 && !selId) {
      const firstPatient = patients.find((p) => p.trangThai === "TiepNhan") || patients[0];
      if (firstPatient) {
        setSelId(firstPatient.id);
        loadForm(firstPatient);
      }
    }
  }, [patients, selId, loadForm]);

  useEffect(() => {
    (async () => {
      const targetId = decodeURIComponent(buoiKhamId || "").normalize("NFC");
      let cur: BuoiKham | null = null;
      try {
        const res = await fetch(`/api/csr/buoikham/${encodeURIComponent(targetId)}`);
        if (res.ok) cur = await res.json();
      } catch { }

      if (!cur) {
        const bk = await fetch("/api/csr/buoikham").then((r) => (r.ok ? r.json() : []));
        cur = (bk as BuoiKham[]).find((b) =>
          b.id.normalize("NFC") === targetId || decodeURIComponent(b.id || "").normalize("NFC") === targetId
        ) || null;
      }
      setBuoiKham(cur);

      // Cấu hình trường của cơ sở tổ chức đợt khám này
      if (cur?.coSo?.cauHinhTruong) {
        setCfg(parseFieldConfig(cur.coSo.cauHinhTruong));
      } else if (cur?.coSoId) {
        const cosos = await fetch("/api/csr/coso?all=1").then((r) => (r.ok ? r.json() : []));
        const coSo = (cosos as { id: string; cauHinhTruong?: string | null }[]).find((c) => c.id === cur?.coSoId);
        setCfg(parseFieldConfig(coSo?.cauHinhTruong));
      }

      await fetchPatients();
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buoiKhamId]);

  useEffect(() => {
    if (loading) return;
    const t = setTimeout(() => { setSearching(true); fetchPatients(selId ?? undefined).finally(() => setSearching(false)); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  // Lắng nghe sự kiện SSE thời gian thực khi có bệnh nhân mới tiếp nhận hoặc cập nhật kết quả khám từ máy khác
  useRealtimeEvent("hoso_change", (evt) => {
    const targetId = decodeURIComponent(buoiKhamId || "").normalize("NFC");
    if (evt.buoiKhamId && decodeURIComponent(evt.buoiKhamId).normalize("NFC") !== targetId) {
      return;
    }

    if (evt.action === "create") {
      // Có bệnh nhân mới vừa được tiếp nhận từ máy khác -> tự động nạp danh sách và kích hoạt hiệu ứng +1 tại nút DS
      fetchPatients(selId ?? undefined, false);
      setNewPatientAnimation(true);
      setTimeout(() => setNewPatientAnimation(false), 3000);
    } else if (evt.action === "update") {
      // Có cập nhật thông tin khám / trạng thái từ máy khác
      setPatients((prev) => {
        if (evt.data && evt.data.id) {
          return prev.map((p) => (p.id === evt.data.id ? { ...p, ...evt.data } : p));
        }
        return prev;
      });

      // Nếu bệnh nhân được cập nhật là người đang mở trên màn hình
      if (evt.hoSoId && evt.hoSoId === selId) {
        // Chỉ nạp lại form nếu bác sĩ trên máy này CHƯA gõ thay đổi dở dang (tránh mất draft)
        if (!dirty && evt.data) {
          loadForm(evt.data);
        }
      }
      // Đồng bộ ngầm lại toàn bộ danh sách để đảm bảo nhất quán
      fetchPatients(selId ?? undefined, false);
    }
  }, [buoiKhamId, selId, dirty, fetchPatients, loadForm, addToast]);

  const pick = async (p: HoSo) => {
    if (p.id === selId) return;
    if (dirty && !(await confirm({
      title: "Bỏ thay đổi chưa lưu?",
      message: `Phiếu khám của ${selected?.hoTen || "bệnh nhân hiện tại"} đang có thay đổi chưa lưu.\nChuyển sang ${p.hoTen} sẽ mất các thay đổi này.`,
      confirmLabel: "Chuyển & bỏ thay đổi",
      cancelLabel: "Ở lại",
    }))) return;
    setIsEditing(false);
    setSelId(p.id); loadForm(p);
  };

  const save = useCallback(async () => {
    if (!selected) return;
    const on = (k: string) => isFieldOn(cfg, k);

    if (on("benhSu") && on("loaiBenhSu") && f.benhSu === "Có" && f.loaiBenhSu.length === 0) { addToast({ type: "error", message: "Có bệnh sử: chọn ít nhất một Loại bệnh sử." }); return; }
    if (on("loaiBenhSu") && f.loaiBenhSu.includes("Khác") && !f.loaiBenhSuKhac.trim()) { addToast({ type: "error", message: "Vui lòng nhập Loại bệnh sử khác." }); return; }
    if (on("chanDoan") && f.chanDoanMP.includes("Khác") && !f.chanDoanKhacMP.trim()) { addToast({ type: "error", message: "Vui lòng nhập Chẩn đoán khác cho Mắt phải." }); return; }
    if (on("chanDoan") && f.chanDoanMT.includes("Khác") && !f.chanDoanKhacMT.trim()) { addToast({ type: "error", message: "Vui lòng nhập Chẩn đoán khác cho Mắt trái." }); return; }
    if (!on("chanDoan") && on("benhLy") && on("loaiBenhLy") && f.benhLy === "Nghi ngờ bệnh lý" && f.loaiBenhLy.length === 0) { addToast({ type: "error", message: "Nghi ngờ bệnh lý: chọn ít nhất một Loại bệnh lý." }); return; }
    if (!on("chanDoan") && on("loaiBenhLy") && f.loaiBenhLy.includes("Khác") && !f.loaiBenhLyKhac.trim()) { addToast({ type: "error", message: "Vui lòng ghi rõ Loại bệnh lý khác." }); return; }
    if (on("huongXuTri") && f.huongXuTri === "Điều trị khác" && !f.huongXuTriKhac.trim()) { addToast({ type: "error", message: "Vui lòng ghi rõ nội dung Điều trị khác." }); return; }
    if (f.nhom === "A" && !f.sdt.trim()) { addToast({ type: "error", message: "Vui lòng nhập số điện thoại khi chọn Đồng ý điều trị." }); return; }
    // Bác sĩ khám bắt buộc: thiếu thì báo cáo thống kê theo bác sĩ bị trống
    { const ds = parseDoctorList(buoiKham?.bacSiKham); if (on("bacSiChiDinh") && !(f.bacSiChiDinh.trim() || (ds.length === 1 ? ds[0] : "") || bacSiDon(selected.bacSiChiDinh))) { addToast({ type: "error", message: "Vui lòng chọn Bác sĩ khám / cho chỉ định." }); return; } }

    if (on("thiLuc")) {
      for (const [mat, tru, truc] of [["Mắt phải", f.truMP, f.trucMP], ["Mắt trái", f.truMT, f.trucMT]] as const) {
        if (truc.trim() && !tru.trim()) { addToast({ type: "error", message: `${mat}: nhập Trụ trước khi nhập Trục.` }); return; }
        if (truc.trim() && Number(truc) > 180) { addToast({ type: "error", message: `${mat}: Trục phải từ 0 đến 180°.` }); return; }
      }
    }

    // Chỉ gửi các trường đang BẬT để không ghi đè dữ liệu của trường đã tắt
    const payload: Record<string, unknown> = { sdt: f.sdt || undefined, nhom: f.nhom || null };
    if (on("thiLuc")) {
      payload.thiLucMP = f.thiLucMP; payload.thiLucMT = f.thiLucMT;
      payload.doKinhMP = ghepDoKinh({ cau: f.cauMP, tru: f.truMP, truc: f.trucMP, add: f.addMP }) || null;
      payload.doKinhMT = ghepDoKinh({ cau: f.cauMT, tru: f.truMT, truc: f.trucMT, add: f.addMT }) || null;
      payload.thiLucCoKinhMP = f.thiLucCoKinhMP || null; payload.thiLucCoKinhMT = f.thiLucCoKinhMT || null;
      payload.kcdt = f.kcdt.trim() || null;
    }
    if (on("chanDoan")) {
      const unified: string[] = [];
      f.chanDoanMP.forEach((d) => unified.push(d === "Khác" && f.chanDoanKhacMP ? `MP: ${f.chanDoanKhacMP}` : `${d} (MP)`));
      f.chanDoanMT.forEach((d) => unified.push(d === "Khác" && f.chanDoanKhacMT ? `MT: ${f.chanDoanKhacMT}` : `${d} (MT)`));

      let effMat = "";
      if (f.chanDoanMP.length > 0 && f.chanDoanMT.length > 0) effMat = "Hai mắt";
      else if (f.chanDoanMP.length > 0) effMat = "Mắt phải";
      else if (f.chanDoanMT.length > 0) effMat = "Mắt trái";

      payload.chanDoanMP = f.chanDoanMP;
      payload.chanDoanKhacMP = f.chanDoanKhacMP || null;
      payload.chanDoanMT = f.chanDoanMT;
      payload.chanDoanKhacMT = f.chanDoanKhacMT || null;
      payload.chanDoan = unified.length > 0 ? unified : f.chanDoan;
      payload.chanDoanKhac = [f.chanDoanKhacMP, f.chanDoanKhacMT].filter(Boolean).join("; ") || f.chanDoanKhac || null;
      payload.matKham = effMat || f.matKham || null;
      payload.benhLy = (f.chanDoanMP.length > 0 || f.chanDoanMT.length > 0) ? "Nghi ngờ bệnh lý" : "Chưa phát hiện bất thường";
    } else {
      if (on("benhLy")) payload.benhLy = f.benhLy || null;
      if (on("loaiBenhLy")) { payload.loaiBenhLy = f.loaiBenhLy; payload.loaiBenhLyKhac = f.loaiBenhLyKhac; }
    }
    if (on("huongXuTri")) { payload.huongXuTri = f.huongXuTri || null; payload.huongXuTriKhac = f.huongXuTriKhac; }
    else if (on("khuyenNghi")) payload.khuyenNghi = f.khuyenNghi;
    if (on("benhSu")) payload.benhSu = choiceToBool(f.benhSu);
    if (on("tienSuPhauThuat")) payload.tienSuPhauThuat = f.tienSuPhauThuat;
    if (on("loaiBenhSu")) { payload.loaiBenhSu = f.loaiBenhSu; payload.loaiBenhSuKhac = f.loaiBenhSuKhac; }
    if (on("chieuCao")) payload.chieuCao = f.chieuCao;
    if (on("canNang")) payload.canNang = f.canNang;
    const teamDocs = parseDoctorList(buoiKham?.bacSiKham);
    const defaultDoc = teamDocs.length === 1 ? teamDocs[0] : null;
    payload.bacSiChiDinh = f.bacSiChiDinh || defaultDoc || bacSiDon(selected.bacSiChiDinh) || null;
    if (on("diemKham")) payload.diemKham = buoiKham?.diaDiem || null;
    if (on("nhanVienTuVan")) payload.nhanVienTuVan = f.nhanVienTuVan || tenDangNhap || null;
    if (on("xacNhanDieuTri")) { payload.xacNhanDieuTri = choiceToBool(f.xacNhanDieuTri); payload.lyDoKhongDieuTri = f.lyDoKhongDieuTri; }
    // Lý do chưa đồng ý chọn ở mục Ý kiến điều trị — đồng ý điều trị thì xoá lý do cũ
    else payload.lyDoKhongDieuTri = f.nhom === "A" ? null : f.lyDoKhongDieuTri || null;
    if (on("ngayDieuTri")) payload.ngayDieuTri = f.ngayDieuTri || null;
    payload.ghiChuTuVan = f.ghiChuTuVan || null;

    setSaving(true);
    try {
      const res = await fetch(`/api/csr/hoso/${selected.id}`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await readJson(res);
      if (!res.ok) { addToast({ type: "error", message: loiTuResponse(res, data, "Không thể lưu") }); return; }
      addToast({ type: "success", message: `Đã lưu kết quả khám: ${selected.hoTen}` });
      setBaseline(JSON.stringify(f));
      // PUT đã trả về hồ sơ mới nhất → cập nhật ngay tại chỗ. Nạp lại cả danh sách chạy ngầm,
      // không bắt người dùng nhìn nút "Đang lưu…" thêm ~1.5s nữa.
      if (data?.id) setPatients((prev) => prev.map((p) => (p.id === data.id ? { ...p, ...data } : p)));
      void fetchPatients(selected.id, false);
    } catch { addToast({ type: "error", message: "Mất kết nối máy chủ" }); }
    finally { setSaving(false); }
  }, [selected, f, cfg, buoiKham, addToast, fetchPatients]);

  const handleQuickNormal = useCallback(async () => {
    if (!selected) return;
    const teamDocs = parseDoctorList(buoiKham?.bacSiKham);
    const defaultDoc = teamDocs.length === 1 ? teamDocs[0] : null;

    if (isFieldOn(cfg, "bacSiChiDinh") && !(f.bacSiChiDinh.trim() || defaultDoc || bacSiDon(selected.bacSiChiDinh))) {
      addToast({ type: "error", message: "Vui lòng chọn Bác sĩ khám / cho chỉ định trước khi lưu KQ ổn." });
      return;
    }
    const normalPayload: Record<string, unknown> = {
      thiLucMP: "20/20",
      thiLucMT: "20/20",
      chanDoanMP: "[]",
      chanDoanKhacMP: null,
      chanDoanMT: "[]",
      chanDoanKhacMT: null,
      chanDoan: "[]",
      chanDoanKhac: null,
      matKham: null,
      benhLy: "Chưa phát hiện bất thường",
      loaiBenhLy: "[]",
      loaiBenhLyKhac: null,
      huongXuTri: "Theo dõi",
      huongXuTriKhac: null,
      khuyenNghi: "Theo dõi",
      benhSu: false,
      loaiBenhSu: "[]",
      loaiBenhSuKhac: null,
      nhom: null,
      sdt: f.sdt || undefined,
      bacSiChiDinh: f.bacSiChiDinh || defaultDoc || bacSiDon(selected.bacSiChiDinh) || null,
      diemKham: buoiKham?.diaDiem || null,
      nhanVienTuVan: f.nhanVienTuVan || selected.nhanVienTuVan || tenDangNhap || null,
    };

    setSaving(true);
    try {
      const res = await fetch(`/api/csr/hoso/${selected.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(normalPayload),
      });
      const data = await res.json();
      if (!res.ok) {
        addToast({ type: "error", message: data.error || "Không thể lưu" });
        return;
      }
      addToast({
        type: "success",
        message: `⚡ Đã lưu khám bình thường: ${selected.hoTen}`,
      });
      setIsEditing(false);
      // Dùng danh sách VỪA nạp: biến `patients` trong closure vẫn là bản cũ nên trước đây
      // ca vừa chốt vẫn bị coi là "TiepNhan" khi tìm ca kế tiếp.
      const list = await fetchPatients(selected.id, true);
      const nextWait = list.find((p) => p.trangThai === "TiepNhan" && p.id !== selected.id);
      if (nextWait) {
        pick(nextWait);
      }
    } catch {
      addToast({ type: "error", message: "Mất kết nối máy chủ" });
    } finally {
      setSaving(false);
    }
  }, [selected, buoiKham, f, cfg, session, patients, addToast, fetchPatients, pick]);

  const handleBatchCompletePending = useCallback(async () => {
    if (!buoiKham) return;
    setCompletingPending(true);
    try {
      const res = await fetch(`/api/csr/buoikham/${buoiKham.id}/complete-pending`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        addToast({ type: "error", message: data.error || "Không thể xử lý ca chờ" });
        return;
      }
      addToast({
        type: "success",
        message: `Đã chốt xong ${data.updatedCount ?? 0} ca chờ.`,
      });
      setShowCompletePending(false);
      await fetchPatients(selected?.id, true);
    } catch {
      addToast({ type: "error", message: "Mất kết nối máy chủ" });
    } finally {
      setCompletingPending(false);
    }
  }, [buoiKham, selected, addToast, fetchPatients]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); if (selected && dirty && !saving) save(); } };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [selected, dirty, saving, save]);

  /** Bật/tắt 1 giá trị trong trường đa chọn (chanDoan / loaiBenhSu / loaiBenhLy). */
  const toggleMulti = (key: "chanDoan" | "loaiBenhSu" | "loaiBenhLy") => (v: string) =>
    setF((s) => ({ ...s, [key]: s[key].includes(v) ? s[key].filter((x) => x !== v) : [...s[key], v] }));
  /* Tiền sử phẫu thuật: mắt đã mổ đục TTT thì không còn chẩn đoán "Đục thủy tinh thể" ở mắt đó (và ngược lại). */
  const boTienSuDTT = (ds: string[], mat: "MP" | "MT") => ds.filter((x) => x !== tienSuPTGiaTri("Đục TTT", mat));
  const toggleTienSuPT = (loai: string, mat: "MP" | "MT") =>
    setF((s) => {
      const v = tienSuPTGiaTri(loai, mat);
      const co = s.tienSuPhauThuat.includes(v);
      const next = co ? s.tienSuPhauThuat.filter((x) => x !== v) : [...s.tienSuPhauThuat, v];
      if (co || loai !== "Đục TTT") return { ...s, tienSuPhauThuat: next };
      return mat === "MP"
        ? { ...s, tienSuPhauThuat: next, chanDoanMP: s.chanDoanMP.filter((x) => x !== "Đục thủy tinh thể") }
        : { ...s, tienSuPhauThuat: next, chanDoanMT: s.chanDoanMT.filter((x) => x !== "Đục thủy tinh thể") };
    });

  const toggleChanDoanMP = (v: string) =>
    setF((s) => {
      const nextMP = s.chanDoanMP.includes(v) ? s.chanDoanMP.filter((x) => x !== v) : [...s.chanDoanMP, v];
      let nextHuong = s.huongXuTri;
      let nextNhom = s.nhom;
      if (!s.chanDoanMP.includes(v) && (v === "Đục thủy tinh thể" || v === "Mộng")) {
        if (!nextHuong) nextHuong = "Phẫu thuật";
        if (!nextNhom) nextNhom = "A";
      }
      const tienSu = v === "Đục thủy tinh thể" && !s.chanDoanMP.includes(v) ? boTienSuDTT(s.tienSuPhauThuat, "MP") : s.tienSuPhauThuat;
      return { ...s, chanDoanMP: nextMP, huongXuTri: nextHuong, nhom: nextNhom, tienSuPhauThuat: tienSu };
    });

  const toggleChanDoanMT = (v: string) =>
    setF((s) => {
      const nextMT = s.chanDoanMT.includes(v) ? s.chanDoanMT.filter((x) => x !== v) : [...s.chanDoanMT, v];
      let nextHuong = s.huongXuTri;
      let nextNhom = s.nhom;
      if (!s.chanDoanMT.includes(v) && (v === "Đục thủy tinh thể" || v === "Mộng")) {
        if (!nextHuong) nextHuong = "Phẫu thuật";
        if (!nextNhom) nextNhom = "A";
      }
      const tienSu = v === "Đục thủy tinh thể" && !s.chanDoanMT.includes(v) ? boTienSuDTT(s.tienSuPhauThuat, "MT") : s.tienSuPhauThuat;
      return { ...s, chanDoanMT: nextMT, huongXuTri: nextHuong, nhom: nextNhom, tienSuPhauThuat: tienSu };
    });

  const copyMPtoMT = () => {
    if (readOnly) return;
    setF((s) => ({
      ...s,
      chanDoanMT: [...s.chanDoanMP],
      chanDoanKhacMT: s.chanDoanKhacMP,
    }));
  };

  const copyMTtoMP = () => {
    if (readOnly) return;
    setF((s) => ({
      ...s,
      chanDoanMP: [...s.chanDoanMT],
      chanDoanKhacMP: s.chanDoanKhacMT,
    }));
  };

  const setBothEyes = (diag: string) => {
    if (readOnly) return;
    setF((s) => {
      const isBoth = s.chanDoanMP.includes(diag) && s.chanDoanMT.includes(diag);
      const nextMP = isBoth ? s.chanDoanMP.filter((x) => x !== diag) : (s.chanDoanMP.includes(diag) ? s.chanDoanMP : [...s.chanDoanMP, diag]);
      const nextMT = isBoth ? s.chanDoanMT.filter((x) => x !== diag) : (s.chanDoanMT.includes(diag) ? s.chanDoanMT : [...s.chanDoanMT, diag]);
      let nextHuong = s.huongXuTri;
      let nextNhom = s.nhom;
      if (!isBoth && (diag === "Đục thủy tinh thể" || diag === "Mộng")) {
        if (!nextHuong) nextHuong = "Phẫu thuật";
        if (!nextNhom) nextNhom = "A";
      }
      const tienSu = !isBoth && diag === "Đục thủy tinh thể" ? boTienSuDTT(boTienSuDTT(s.tienSuPhauThuat, "MP"), "MT") : s.tienSuPhauThuat;
      return { ...s, chanDoanMP: nextMP, chanDoanMT: nextMT, huongXuTri: nextHuong, nhom: nextNhom, tienSuPhauThuat: tienSu };
    });
  };

  const clearBothEyes = () => {
    if (readOnly) return;
    setF((s) => ({ ...s, chanDoanMP: [], chanDoanKhacMP: "", chanDoanMT: [], chanDoanKhacMT: "" }));
  };

  // ── Tra cứu BHYT tự động hàng loạt cho các ca chưa có thông tin BHYT ────
  const missingBhytPatients = useMemo(() => {
    return patients.filter((p) => {
      const hasValidBhyt = p.mucHuongBHYT !== 0 && Boolean((p.bhyt && isCardNumber(p.bhyt)) || (p.mucHuongBHYT != null && p.mucHuongBHYT > 0));
      const hasSearchableInfo = Boolean((p.bhyt && p.bhyt.trim()) || (p.cccd && p.cccd.trim()) || (p.hoTen && p.hoTen.trim()));
      return !hasValidBhyt && hasSearchableInfo;
    });
  }, [patients]);

  const [batchBhytProgress, setBatchBhytProgress] = useState<{
    running: boolean;
    total: number;
    current: number;
    foundCount: number;
    currentName: string;
  } | null>(null);
  const batchCancelRef = useRef<boolean>(false);

  const startBatchBhytCheck = useCallback(async () => {
    if (missingBhytPatients.length === 0) {
      addToast({ type: "info", message: "Tất cả bệnh nhân trong đợt khám đã có thông tin BHYT!" });
      return;
    }

    batchCancelRef.current = false;
    const total = missingBhytPatients.length;
    setBatchBhytProgress({ running: true, total, current: 0, foundCount: 0, currentName: missingBhytPatients[0]?.hoTen || "" });

    let found = 0;
    for (let i = 0; i < total; i++) {
      if (batchCancelRef.current) break;
      const p = missingBhytPatients[i];
      setBatchBhytProgress({ running: true, total, current: i + 1, foundCount: found, currentName: p.hoTen });

      let dob = "";
      if (p.ngaySinh) dob = new Date(p.ngaySinh).toISOString().slice(0, 10);
      else if (p.namSinh) dob = `${p.namSinh}-01-01`;

      const searchKey = (p.bhyt || p.cccd || "").trim();
      if (!searchKey && !p.hoTen) continue;

      try {
        const res = await fetch("/api/bhxh", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            maThe: searchKey,
            cccd: (p.cccd || p.bhyt || "").trim(),
            hoTen: p.hoTen.trim(),
            ngaySinh: dob,
            coSoId: buoiKham?.coSoId,
          }),
        });
        const r = await readJson(res);
        if (r.success && (r.the?.maThe || r.maThe)) {
          const maThe = String(r.the?.maThe || r.maThe).toUpperCase();
          const mhRaw = r.the?.mucHuong ? parseInt(String(r.the.mucHuong), 10) : parseInt(bhytLevel(maThe), 10);
          const mucHuongBHYT = Number.isFinite(mhRaw) ? mhRaw : null;
          const diaChi = r.the?.diaChi || undefined;
          const cccd = r.the?.cccd || undefined;

          // Lưu thông tin BHYT vừa tìm thấy vào DB
          const patchRes = await fetch(`/api/csr/hoso/${p.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              bhyt: maThe,
              mucHuongBHYT,
              diaChi,
              cccd,
            }),
          });
          const updated = await readJson(patchRes);

          if (patchRes.ok && updated?.id) {
            found++;
            setPatients((prev) => prev.map((item) => (item.id === p.id ? { ...item, ...updated } : item)));
          }
        }
      } catch (e) {
        console.error("[batch-bhyt] Lỗi tra cứu cho ca:", p.hoTen, e);
      }
    }

    const isCancelled = batchCancelRef.current;
    setBatchBhytProgress((prev) => (prev ? { ...prev, running: false } : null));

    if (isCancelled) {
      addToast({ type: "info", message: `Đã dừng tra cứu. Đã tìm thấy BHYT mới cho ${found}/${total} bệnh nhân.` });
    } else {
      addToast({
        type: found > 0 ? "success" : "info",
        message: `Hoàn tất tra cứu: Tìm thấy thông tin BHYT mới cho ${found}/${total} bệnh nhân!`,
      });
    }
  }, [missingBhytPatients, buoiKham, addToast]);

  const SORT_OPTS = [
    { key: "queue", label: "Ưu tiên ca chờ khám", desc: "Ca chưa khám lên đầu (xếp theo STT)" },
    { key: "stt_asc", label: "Theo số STT (1 → N)", desc: "Số thứ tự tăng dần từ 001" },
    { key: "stt_desc", label: "Theo số STT (N → 1)", desc: "Số thứ tự giảm dần" },
    { key: "latest", label: "Mới tiếp nhận lên đầu", desc: "Người vừa đăng ký lên trước" },
  ] as const;

  const counts = useMemo(() => {
    const total = patients.length;
    const waiting = patients.filter((p) => p.trangThai === "TiepNhan").length;
    const done = patients.filter((p) => p.trangThai !== "TiepNhan").length;
    const surgery = patients.filter((p) => p.khuyenNghi === "Phẫu thuật" || p.nhom === "A").length;
    return { total, waiting, done, surgery };
  }, [patients]);

  const nextWaitingPatient = useMemo(() => {
    return patients.find((p) => p.trangThai === "TiepNhan" && p.id !== selId) || patients.find((p) => p.trangThai === "TiepNhan") || null;
  }, [patients, selId]);

  const sortedPatients = useMemo(() => {
    const arr = [...patients];
    if (sortBy === "queue") {
      return arr.sort((a, b) => {
        const isWaitingA = a.trangThai === "TiepNhan";
        const isWaitingB = b.trangThai === "TiepNhan";
        if (isWaitingA && !isWaitingB) return -1;
        if (!isWaitingA && isWaitingB) return 1;
        return (a.stt ?? 0) - (b.stt ?? 0);
      });
    }
    if (sortBy === "stt_asc") {
      return arr.sort((a, b) => (a.stt ?? 0) - (b.stt ?? 0));
    }
    if (sortBy === "stt_desc") {
      return arr.sort((a, b) => (b.stt ?? 0) - (a.stt ?? 0));
    }
    if (sortBy === "latest") {
      return arr.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    }
    return arr;
  }, [patients, sortBy]);

  const curPatientIndex = useMemo(() => {
    return sortedPatients.findIndex((p) => p.id === selId);
  }, [sortedPatients, selId]);

  const prevPatient = useMemo(() => {
    if (curPatientIndex > 0) return sortedPatients[curPatientIndex - 1];
    return null;
  }, [sortedPatients, curPatientIndex]);

  const nextPatient = useMemo(() => {
    if (curPatientIndex >= 0 && curPatientIndex < sortedPatients.length - 1) {
      return sortedPatients[curPatientIndex + 1];
    }
    return null;
  }, [sortedPatients, curPatientIndex]);

  const visible = useMemo(() => {
    return sortedPatients.filter((p) => {
      // 1. Lọc theo Tab
      if (filter === "TiepNhan" && p.trangThai !== "TiepNhan") return false;
      if (filter === "DaKham" && p.trangThai === "TiepNhan") return false;
      if (filter === "PhauThuat" && p.khuyenNghi !== "Phẫu thuật" && p.nhom !== "A") return false;

      // 2. Lọc theo ô tìm kiếm thông minh
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const sttStr = String(p.stt ?? "");
        const sttPad = sttStr.padStart(3, "0");
        const matchStt = sttStr === q || sttPad === q || (p.maBN && p.maBN.toLowerCase().includes(q));
        const matchName = (p.hoTen || "").toLowerCase().includes(q);
        const matchCccd = (p.cccd || "").includes(q);
        const matchBhyt = (p.bhyt || "").toLowerCase().includes(q);
        const matchSdt = (p.sdt || "").includes(q);
        return matchStt || matchName || matchCccd || matchBhyt || matchSdt;
      }
      return true;
    });
  }, [sortedPatients, filter, search]);

  const steps = useMemo(() => [
    {
      label: "1. Tiếp nhận hồ sơ",
      done: !!selected,
      desc: selected ? `Mã BN: ${selected.maBN}` : "Chưa chọn bệnh nhân"
    },
    {
      label: "2. Đo thị lực",
      done: !!(selected?.thiLucMP || selected?.thiLucMT),
      desc: selected?.thiLucMP && selected?.thiLucMT ? `MP: ${selected.thiLucMP} · MT: ${selected.thiLucMT}` : "Chưa đo thị lực"
    },
    {
      label: "3. Khám lâm sàng",
      done: !!(selected && (parseDiag(selected.chanDoan).length || selected.benhLy || selected.khuyenNghi)),
      desc: selected?.khuyenNghi ? `Khuyến nghị: ${selected.khuyenNghi}` : selected?.benhLy ? selected.benhLy : selected?.chanDoan ? "Đã khám mắt" : "Chưa khám lâm sàng"
    },
    {
      label: "4. Tư vấn & Phân nhóm",
      done: !!(selected?.nhom || (selected?.khuyenNghi && selected?.khuyenNghi !== "Phẫu thuật")),
      desc: selected?.nhom ? `Đã xếp Nhóm ${selected.nhom}` : selected?.khuyenNghi && selected?.khuyenNghi !== "Phẫu thuật" ? `Hoàn tất (${selected.khuyenNghi})` : "Chưa phân nhóm"
    },
  ], [selected]);
  const doneCount = steps.filter((s) => s.done).length;

  // Khối nào thực sự hiển thị (theo cấu hình trường của cơ sở) — dùng để đánh số mục
  const showBenhSu = isFieldOn(cfg, "benhSu") || isFieldOn(cfg, "loaiBenhSu");
  const showDauHieu = isFieldOn(cfg, "chieuCao") || isFieldOn(cfg, "canNang");
  const showThiLuc = isFieldOn(cfg, "thiLuc");
  const showChiSo = showDauHieu || showThiLuc; // gộp "Dấu hiệu" + "Đo thị lực" vào 1 thẻ
  // Danh mục ICD giờ là select box nên không còn phình chiều cao -> lưới 2 cột cố định
  const showIcd = isFieldOn(cfg, "loaiBenhLy") && (!isFieldOn(cfg, "benhLy") || f.benhLy === "Nghi ngờ bệnh lý");
  // Loại bệnh sử: luôn hiện, khoá khi chưa chọn "Có"; bắt buộc chọn ≥1 khi đã chọn "Có"
  const lockLoaiBenhSu = isFieldOn(cfg, "benhSu") && f.benhSu !== "Có";
  const needLoaiBenhSu = isFieldOn(cfg, "benhSu") && f.benhSu === "Có";
  // Tư vấn & phân nhóm: luôn mở để bác sĩ/tư vấn viên có thể phân nhóm và ghi nhận thông tin bất cứ lúc nào
  const lockTuVan = false;

  // Số thứ tự mục tính theo khối đang hiện, tránh nhảy số khi cơ sở tắt bớt trường
  const secNo = useMemo(() => {
    let i = 0;
    const m = { benhSu: 0, chiSo: 0, ketLuan: 0, tuVan: 0 };
    if (showBenhSu) m.benhSu = ++i;
    if (showChiSo) m.chiSo = ++i;
    m.ketLuan = ++i;
    m.tuVan = ++i;
    return m;
  }, [showBenhSu, showChiSo]);

  if (loading) {
    return (
      <div className="flex-1 flex flex-col bg-[var(--surface-bg)] overflow-hidden" suppressHydrationWarning>
        <PageHeader
          title="Đợt khám · Đang tải..."
          description="Đang truy xuất dữ liệu đợt khám và danh sách bệnh nhân..."
          guide={[]}
        />
        <Skeleton3Column />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col bg-[var(--surface-bg)] overflow-hidden" suppressHydrationWarning>
      <div className="hidden sm:block">
        <PageHeader
          title={buoiKham ? `Đợt khám · ${fmtBuoiKhamName(buoiKham)}` : "Đợt khám"}
          description={buoiKham ? `${buoiKham.coSo?.ten || ""} · ${buoiKham.diaDiem}` : "—"}
        />
      </div>

      {readOnly && (
        <div className="px-4 py-2 bg-[var(--amber-soft)] dark:bg-amber-950/40 border-y border-[var(--amber)]/30 dark:border-amber-800/60 text-[var(--amber-deep)] dark:text-amber-200 text-[12px] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 font-medium">
            <Eye className="w-4 h-4 text-[var(--amber-deep)] dark:text-amber-400 shrink-0" />
            {khoaQuaNgay ? (
              <span>
                <strong>Đợt khám đã qua ngày và đang khoá</strong> — phiếu khám chỉ xem. Cần sửa thì nhờ <strong>Quản trị viên</strong> mở khoá đợt ở trang Đợt khám; tư vấn, xếp xe, theo dõi vẫn làm bình thường ở trang Tư vấn / Theo dõi.
              </span>
            ) : (
              <span>Chế độ xem danh sách tầm soát — Bạn đang đăng nhập vai trò <strong>{roleLabel(session?.user?.role)}</strong> (Chỉ xem dữ liệu, không chỉnh sửa kết quả y khoa).</span>
            )}
          </div>
          <Link
            href="/buoi-kham"
            className="text-[11.5px] font-bold text-[var(--navy)] hover:underline shrink-0"
          >
            ← Về danh sách đợt khám
          </Link>
        </div>
      )}

      <div className="flex-1 flex flex-col xl:flex-row min-h-0 border-t border-[var(--line)] overflow-y-auto xl:overflow-hidden relative">
        {/* Backdrop for Mobile Patient Drawer */}
        {showList && <div className="fixed inset-0 bg-black/30 z-40 backdrop-blur-[2px] transition-opacity xl:hidden" onClick={() => setShowList(false)} />}

        {/* COL 1 — danh sách (Drawer on mobile, Static on desktop) */}
        <aside className={`fixed inset-y-0 right-0 z-50 w-full sm:w-[360px] bg-[var(--surface)] shadow-2xl flex flex-col transition-transform duration-300 ${showList ? "translate-x-0" : "translate-x-full"} xl:static xl:translate-x-0 xl:w-[320px] xl:shrink-0 xl:border-r xl:border-[var(--line)] xl:shadow-none xl:z-0`}>
          {/* Header */}
          <div className="px-3.5 py-2.5 flex items-center justify-between border-b border-[var(--line)] bg-[var(--surface)]">
            <div className="flex items-center gap-1.5">
              <Users className="w-4 h-4 text-[var(--navy)]" />
              <span className="text-[11.5px] font-extrabold uppercase tracking-wider text-[var(--navy)]">Bệnh nhân</span>
              <span className="font-mono text-[11px] font-bold bg-[var(--surface-soft)] text-[var(--ink-soft)] px-1.5 py-0.2 rounded-[4px]">
                {counts.total}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {!readOnly && (
                <button
                  data-tour="kh-reg"
                  onClick={() => setShowReg(true)}
                  title="Tiếp nhận bệnh nhân mới"
                  className="h-7 px-2 rounded-md bg-[var(--teal)] text-white hover:bg-[var(--teal-deep)] flex items-center gap-1 text-[11px] font-bold transition shadow-xs cursor-pointer active:scale-95"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Tiếp nhận</span>
                </button>
              )}
              <button onClick={() => setShowList(false)} className="p-1 rounded-md hover:bg-[var(--surface-soft)] text-[var(--mute)] xl:hidden">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Ô tìm kiếm gọn gàng */}
          <div className="px-3 pt-2 pb-1.5">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--mute)]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="STT, Tên, BHYT, CCCD…"
                className="w-full h-8 rounded-lg border border-[var(--line)] bg-[var(--surface-bg)]/80 pl-8 pr-7 text-[12px] outline-none focus:border-[var(--navy)] focus:bg-[var(--surface)] focus:ring-1 focus:ring-[var(--navy-100)] transition"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--mute)] hover:text-[var(--ink)] cursor-pointer p-0.5"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
              {searching && <Loader2 className="absolute right-2 top-1/2 -translate-y-1/2 w-3 h-3 animate-spin text-[var(--navy)]" />}
            </div>
          </div>

          {/* Dải Tab Lọc Nhanh (Segmented Control 4 ô đều nhau 100% width) */}
          <div className="px-3 py-1">
            <div className="p-0.5 bg-[var(--surface-soft)] rounded-lg flex items-center gap-0.5 text-[11px] border border-[var(--line-soft)]">
              <button
                type="button"
                onClick={() => setFilter("")}
                className={`flex-1 py-1 rounded-md font-semibold text-center transition cursor-pointer truncate ${!filter
                  ? "bg-[var(--surface)] text-[var(--navy)] shadow-2xs font-bold"
                  : "text-[var(--mute)] hover:text-[var(--ink)]"
                  }`}
              >
                Tất cả <span className="font-mono text-[11px] opacity-75">{counts.total}</span>
              </button>
              <button
                type="button"
                onClick={() => setFilter("TiepNhan")}
                className={`flex-1 py-1 rounded-md font-semibold text-center transition cursor-pointer truncate ${filter === "TiepNhan"
                  ? "bg-[var(--surface)] text-[var(--teal-deep)] shadow-2xs font-bold"
                  : "text-[var(--mute)] hover:text-[var(--ink)]"
                  }`}
              >
                Chờ <span className="font-mono text-[11px] opacity-75">{counts.waiting}</span>
              </button>
              <button
                type="button"
                onClick={() => setFilter("DaKham")}
                className={`flex-1 py-1 rounded-md font-semibold text-center transition cursor-pointer truncate ${filter === "DaKham"
                  ? "bg-[var(--surface)] text-[var(--navy)] shadow-2xs font-bold"
                  : "text-[var(--mute)] hover:text-[var(--ink)]"
                  }`}
              >
                Đã khám <span className="font-mono text-[11px] opacity-75">{counts.done}</span>
              </button>
              <button
                type="button"
                onClick={() => setFilter("PhauThuat")}
                className={`flex-1 py-1 rounded-md font-semibold text-center transition cursor-pointer truncate ${filter === "PhauThuat"
                  ? "bg-[var(--surface)] text-[var(--rose)] shadow-2xs font-bold"
                  : "text-[var(--mute)] hover:text-[var(--ink)]"
                  }`}
              >
                Cần mổ <span className="font-mono text-[11px] opacity-75">{counts.surgery}</span>
              </button>
            </div>
          </div>

          {/* Thanh công cụ phụ: Sắp xếp + Các thao tác nhanh */}
          <div className="px-2 py-1.5 flex items-center justify-between gap-1 border-b border-[var(--line-soft)] bg-[var(--surface-soft)]/50 min-w-0">
            {/* Dropdown Sắp xếp gọn gàng */}
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setSortMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ink-soft)] hover:text-[var(--navy)] bg-[var(--surface)] border border-[var(--line)] px-1.5 py-1 rounded-md shadow-2xs hover:bg-[var(--surface-soft)] cursor-pointer transition whitespace-nowrap"
                title="Thay đổi cách sắp xếp danh sách"
              >
                <ArrowUpDown className="w-3 h-3 text-[var(--teal-deep)] shrink-0" />
                <span className="truncate max-w-[85px] sm:max-w-[100px]">
                  {sortBy === "queue" ? "Ưu tiên ca chờ" : sortBy === "stt_asc" ? "STT 1→N" : sortBy === "stt_desc" ? "STT N→1" : "Mới nhất"}
                </span>
                <ChevronDown className="w-2.5 h-2.5 opacity-50 shrink-0" />
              </button>

              {sortMenuOpen && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setSortMenuOpen(false)} />
                  <div className="absolute left-0 top-full mt-1 z-40 w-[210px] bg-[var(--surface)] border border-[var(--line-strong)] rounded-lg shadow-[var(--shadow-lg)] p-1 animate-dropdown">
                    {SORT_OPTS.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => {
                          setSortBy(opt.key);
                          setSortMenuOpen(false);
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded text-[11.5px] flex items-center justify-between cursor-pointer ${
                          sortBy === opt.key ? "bg-[var(--navy-50)] text-[var(--navy)] font-bold" : "text-[var(--ink-soft)] hover:bg-[var(--surface-hover)]"
                        }`}
                      >
                        <span>{opt.label}</span>
                        {sortBy === opt.key && <Check className="w-3.5 h-3.5 text-[var(--navy)]" />}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            {/* Các nút thao tác nhanh trên 1 dòng đơn duy nhất */}
            <div className="flex items-center gap-1 shrink-0 overflow-x-auto no-scrollbar whitespace-nowrap">
              {missingBhytPatients.length > 0 && (
                <button
                  type="button"
                  onClick={startBatchBhytCheck}
                  disabled={batchBhytProgress?.running}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-bold text-[var(--green-deep)] bg-[var(--green-soft)] hover:bg-[var(--green)]/15 border border-[var(--green)]/32 transition cursor-pointer shrink-0 active:scale-95 disabled:opacity-50 whitespace-nowrap shadow-2xs"
                  title={`Tự động kiểm tra nhanh BHYT cho ${missingBhytPatients.length} ca`}
                >
                  <ShieldCheck className="w-3 h-3 text-[var(--green-deep)] shrink-0" />
                  <span>Tra BH</span>
                  <span className="font-mono text-[11px] font-extrabold bg-emerald-200/70 text-[var(--green-deep)] px-1 rounded-[4px]">{missingBhytPatients.length}</span>
                </button>
              )}

              {counts.waiting > 0 && (
                <button
                  type="button"
                  onClick={() => setShowCompletePending(true)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-bold text-[var(--amber-deep)] bg-[var(--amber-soft)] hover:bg-[var(--amber)]/15 border border-[var(--amber)]/32 transition cursor-pointer shrink-0 active:scale-95 whitespace-nowrap shadow-2xs"
                  title={`Tự động kết luận Bình thường cho ${counts.waiting} ca chờ`}
                >
                  <Zap className="w-3 h-3 text-[var(--amber-deep)] fill-[var(--amber-deep)] shrink-0" />
                  <span>Chốt</span>
                  <span className="font-mono text-[11px] font-extrabold bg-[var(--amber)]/18 text-[var(--amber-deep)] px-1 rounded-[4px]">{counts.waiting}</span>
                </button>
              )}
            </div>
          </div>

          {/* Danh sách thẻ bệnh nhân */}
          <div data-tour="kh-list" className="flex-1 overflow-y-auto p-1.5 space-y-1 bg-[var(--surface-soft)]/50 dark:bg-slate-900/40">
            {searching ? (
              <SkeletonList items={5} />
            ) : patients.length === 0 ? (
              <div className="flex flex-col items-center text-center text-[var(--mute)] text-[12px] py-14 px-4 gap-1.5">
                <UserPlus className="w-6 h-6 text-[var(--mute-soft)]" />
                <span>Chưa có bệnh nhân.</span>
              </div>
            ) : visible.length === 0 ? (
              <div className="text-center text-[var(--mute)] text-[12px] py-10 px-4 bg-[var(--surface)] dark:bg-slate-800 rounded-lg border border-[var(--line)] dark:border-white/10">
                Không khớp bộ lọc.
              </div>
            ) : (
              visible.map((p, i) => {
                const active = selId === p.id;
                const isWaiting = p.trangThai === "TiepNhan";
                const st = statusOf(p.trangThai);
                const sttPadded = String(p.stt ?? 0).padStart(2, "0");
                const diags = parseDiag(p.chanDoan);
                const hasBhyt = p.mucHuongBHYT !== 0 && Boolean((p.bhyt && p.bhyt.trim().length > 0) || (p.mucHuongBHYT != null && p.mucHuongBHYT > 0));

                // Badge màu cho STT
                let sttBadgeCls = "bg-[var(--surface-hover)] dark:bg-slate-800 text-[var(--ink-soft)] dark:text-slate-300 border-[var(--line)] dark:border-slate-700";
                if (p.nhom === "A" || p.khuyenNghi === "Phẫu thuật") {
                  sttBadgeCls = "bg-[var(--rose-soft)] dark:bg-rose-950/40 text-[var(--rose-deep)] dark:text-rose-300 border-[var(--rose)]/30 dark:border-rose-800/40";
                } else if (p.nhom === "B") {
                  sttBadgeCls = "bg-[var(--amber-soft)] dark:bg-amber-950/40 text-[var(--amber-deep)] dark:text-amber-300 border-[var(--amber)]/30 dark:border-amber-800/40";
                } else if (!isWaiting) {
                  sttBadgeCls = "bg-[var(--teal-soft)] dark:bg-teal-950/40 text-[var(--teal-deep)] dark:text-teal-300 border-[var(--teal)]/35 dark:border-teal-800/40";
                }

                // Tóm tắt kết quả (nếu có)
                let diagSummary = "";
                if (!isWaiting) {
                  if (diags.length > 0) diagSummary = diags[0];
                  else if (p.benhLy) diagSummary = p.benhLy;
                  else if (p.khuyenNghi) diagSummary = p.khuyenNghi;
                }

                return (
                  <button
                    key={p.id}
                    onClick={() => {
                      pick(p);
                      setShowList(false);
                    }}
                    className={`w-full text-left rounded-lg border px-2 py-1.5 transition duration-150 relative cursor-pointer select-none ${active
                      ? "border-[var(--navy)] bg-[var(--surface)] dark:bg-slate-800 shadow-xs border-l-[3px] border-l-[var(--navy)]"
                      : isWaiting
                        ? "bg-[var(--surface)] dark:bg-slate-800 border-[var(--line)] dark:border-white/10 hover:border-[var(--line-strong)] hover:bg-[var(--surface-soft)] dark:hover:bg-slate-700"
                        : "bg-white/80 dark:bg-slate-800/80 border-[var(--line)] dark:border-white/10 hover:bg-[var(--surface)] hover:border-[var(--line-strong)] opacity-90 hover:opacity-100"
                      }`}
                  >
                    <div className="flex items-center gap-2">
                      {/* Số thứ tự STT tinh gọn */}
                      <div
                        className={`w-6 h-6 rounded-md font-mono text-[11px] font-bold flex items-center justify-center shrink-0 border ${sttBadgeCls}`}
                      >
                        {sttPadded}
                      </div>

                      {/* Thông tin chính */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1.5">
                          <h4 className={`text-[12px] font-bold truncate leading-snug ${
                            active
                              ? "text-[var(--navy)] dark:text-teal-300"
                              : hasBhyt
                                ? "text-[var(--green-deep)] dark:text-emerald-400 font-bold"
                                : "text-[var(--ink)] dark:text-slate-100"
                          }`}>
                            {p.hoTen}
                          </h4>
                          <span className={`text-[11px] font-semibold px-1.5 py-0.2 rounded shrink-0 border ${st.cls}`}>
                            {st.label}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--mute)] dark:text-slate-400 mt-0.5 truncate">
                          <span>{p.gioiTinh} · {ageOf(p)}t</span>
                          {p.mucHuongBHYT === 0 ? (
                            <span className="text-[var(--rose)] font-bold bg-[var(--rose-soft)] px-1 rounded border border-[var(--rose)]/25">
                              BH hết hạn
                            </span>
                          ) : p.mucHuongBHYT ? (
                            <span className="text-[var(--green-deep)] dark:text-emerald-300 font-bold bg-[var(--green-soft)] dark:bg-emerald-950/40 px-1 rounded border border-[var(--green)]/18 dark:border-emerald-800/40">
                              BH {p.mucHuongBHYT}%
                            </span>
                          ) : p.bhyt ? (
                            <span className="text-[var(--green-deep)] dark:text-emerald-300 font-bold bg-[var(--green-soft)] dark:bg-emerald-950/40 px-1 rounded border border-[var(--green)]/18 dark:border-emerald-800/40">
                              {bhytLevel(p.bhyt)}
                            </span>
                          ) : null}
                          {diagSummary && <span className="text-[var(--teal-deep)] dark:text-teal-300 font-medium truncate">· {diagSummary}</span>}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* COL 2 — thông tin + timeline (Hiển thị cố định trên Desktop, trên Mobile có strip thu gọn riêng) */}
        <section className="hidden xl:flex xl:w-[380px] xl:shrink-0 xl:border-r border-[var(--line)] bg-[var(--surface)] flex-col h-auto xl:min-h-0">
          {selected ? (<>
            <div className="px-4 pt-4 pb-3">
              <h2 className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-[var(--navy)] mb-2">Thực hiện</h2>
              <div className="flex items-start justify-between gap-2">
                <h3 className={`font-serif text-[19px] font-bold leading-tight uppercase ${
                  selected.mucHuongBHYT !== 0 && ((selected.bhyt && selected.bhyt.trim().length > 0) || (selected.mucHuongBHYT != null && selected.mucHuongBHYT > 0))
                    ? "text-[var(--green-deep)] font-black"
                    : "text-[var(--ink)]"
                }`}>
                  {selected.hoTen}
                </h3>
                <button onClick={() => setShowEdit(true)} title="Sửa thông tin bệnh nhân" className="p-1 rounded text-[var(--navy)] hover:bg-[var(--navy-50)] active:scale-90 transition-transform shrink-0"><Pencil className="w-4 h-4" /></button>
              </div>
              <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                <span className="font-mono text-[11.5px] font-extrabold text-[var(--teal-deep)] bg-[var(--teal-soft)] border border-[var(--teal)]/25 px-2 py-0.5 rounded">
                  STT: {String(selected.stt ?? 0).padStart(2, "0")}
                </span>
                <span className="font-mono text-[11px] font-bold text-[var(--navy)] bg-[var(--navy-50)] border border-[var(--navy)]/15 px-1.5 py-0.5 rounded">
                  ID: {selected.maBN}
                </span>
                <StatusBadge label={statusOf(selected.trangThai).label} cls={statusOf(selected.trangThai).cls} sm />
              </div>
              <dl className="mt-3 space-y-1 text-[11.5px] text-[var(--ink-soft)]">
                <Row k="Giới tính" v={selected.gioiTinh || "—"} />
                <Row k="Ngày sinh" v={fmtSinhTuoi(selected).replace(/^NS /, "") || "—"} mono />
                <Row k="BHYT" v={selected.bhyt || selected.mucHuongBHYT === 0 ? `${selected.bhyt || "—"} · ${mucHuongHienThi(selected).text === "Hết hạn" ? "THẺ HẾT HẠN" : mucHuongHienThi(selected).text}` : "—"} mono />
                <Row k="CCCD" v={selected.cccd || "—"} mono />
                <Row k="SĐT" v={selected.sdt || "—"} mono />
                <Row k="Địa chỉ" v={selected.diaChi || "—"} />
                {isFieldOn(cfg, "khuPho") && <Row k="Khu phố" v={selected.khuPho || "—"} />}
                {isFieldOn(cfg, "xaPhuong") && <Row k="Xã/Phường" v={selected.xaPhuong || "—"} />}
              </dl>

              {/* Bối cảnh đợt khám: suy tự động từ đợt khám + tài khoản đăng nhập.
                  Để ở cột hồ sơ thay vì dựng thành ô nhập trong phiếu khám. */}
              <dl className="mt-3 pt-3 border-t border-[var(--line-soft)] flex flex-wrap gap-x-5 gap-y-1.5">
                <Meta k="Ngày khám" v={fmtKhoangNgayKham(buoiKham?.ngayKham, buoiKham?.ngayKetThuc)} mono />
                {isFieldOn(cfg, "diemKham") && <Meta k="Điểm khám" v={buoiKham?.diaDiem || "—"} />}
                <Meta k="Xã khám" v={buoiKham?.xa || "—"} />
                <Meta k="Bác sĩ khám" v={f.bacSiChiDinh || buoiKham?.bacSiKham || selected.bacSiChiDinh || "—"} />
                {isFieldOn(cfg, "nhanVienTuVan") && (
                  <Meta k="NV tư vấn" v={f.nhanVienTuVan || selected.nhanVienTuVan || selected.tuVanVien?.hoTen || "—"} />
                )}
              </dl>
            </div>
            <div className="xl:flex-1 xl:overflow-y-auto px-4 py-4 border-t border-[var(--line)]">
              <div className="flex items-center justify-between mb-3">
                <span className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--ink)]"><ClipboardList className="w-4 h-4 text-[var(--navy)]" /> Các bước thực hiện</span>
                <span className="font-mono text-[11px] font-bold text-[var(--navy)] bg-[var(--navy-50)] px-2 py-0.5 rounded-[6px]">{doneCount}/{steps.length}</span>
              </div>
              <ol className="relative pl-1">
                <span className="absolute left-[9px] top-1 bottom-3 w-px bg-[var(--line)]" />
                {steps.map((s) => (
                  <li key={s.label} className="relative flex items-start gap-3 mb-4 last:mb-0">
                    <span className={`relative z-10 w-[18px] h-[18px] rounded-full flex items-center justify-center shrink-0 mt-0.5 ${s.done ? "bg-[var(--teal)] text-white shadow-2xs" : "bg-[var(--surface)] border-2 border-[var(--line-strong)]"}`}>{s.done && <Check className="w-3 h-3 stroke-[3]" />}</span>
                    <div>
                      <div className={`text-[13px] font-bold leading-tight ${s.done ? "text-[var(--ink)]" : "text-[var(--mute)]"}`}>{s.label}</div>
                      <div className="text-[11px] font-medium text-[var(--mute)] mt-0.5">{s.desc}</div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            {/* In phiếu khám mắt (mẫu giấy của bệnh viện, kèm toa thuốc mặc định của cơ sở) */}
            <div className="px-4 py-3 border-t border-[var(--line)] shrink-0">
              <button
                type="button"
                onClick={() => inPhieuKham(selected.id)}
                disabled={dangInPhieu}
                className="btn btn-primary w-full h-9 rounded-[6px] text-[13px] font-semibold disabled:opacity-60"
                title="In phiếu khám mắt kèm toa thuốc"
              >
                {dangInPhieu ? <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin" /> : <Printer aria-hidden="true" className="w-4 h-4" />}
                {dangInPhieu ? "Đang chuẩn bị…" : "In phiếu khám"}
              </button>
              <p className="mt-1.5 text-[11.5px] leading-snug text-[var(--mute)]">Phiếu khổ <b className="text-[var(--ink-soft)]">A5</b>. Máy in đang để A4 thì trong hộp thoại in chọn <i>More settings → Paper size → A5</i>.</p>
            </div>
          </>) : <div className="flex-1 flex items-center justify-center text-[var(--mute)] text-[13px] px-6 text-center">Chọn bệnh nhân để xem hồ sơ</div>}
        </section>

        {/* COL 3 — phiếu lâm sàng */}
        <main className="flex-1 min-w-0 flex flex-col bg-[var(--surface-bg)] min-h-[70vh] xl:min-h-0">
          {selected ? (<>
            {/* Thanh thông tin bệnh nhân thu gọn riêng cho Mobile - Dính cố định ở đỉnh để bác sĩ theo dõi khi cuộn */}
            <div className="xl:hidden bg-white/95 backdrop-blur-sm border-b border-[var(--line)] px-3 py-2 shrink-0 shadow-xs sticky top-0 z-20">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setShowList(true)}
                    className="h-8 px-2 rounded-lg bg-[var(--teal-soft)] text-[var(--teal-deep)] border border-[var(--teal)]/25 font-mono font-extrabold text-xs flex items-center gap-1 shrink-0 active:scale-95 transition-transform cursor-pointer"
                    title="Mở danh sách bệnh nhân"
                  >
                    <span className="text-[11px] font-sans font-bold opacity-70">STT</span>
                    <span>{String(selected.stt ?? 0).padStart(2, "0")}</span>
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h3 className="font-bold text-[13px] sm:text-[13.5px] text-[var(--ink)] truncate leading-tight uppercase">{selected.hoTen}</h3>
                      <StatusBadge label={statusOf(selected.trangThai).label} cls={statusOf(selected.trangThai).cls} sm />
                    </div>
                    <div className="text-[11px] sm:text-[11px] text-[var(--mute)] truncate font-medium mt-0.5">
                      <span>{selected.gioiTinh} · {ageOf(selected)}t</span>
                      {selected.mucHuongBHYT === 0 ? <span className="text-[var(--rose)] font-semibold"> · BH hết hạn</span> : selected.mucHuongBHYT ? <span> · BH {selected.mucHuongBHYT}%</span> : selected.bhyt ? <span> · {bhytLevel(selected.bhyt)}</span> : null}
                      {selected.sdt && <span> · {selected.sdt}</span>}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowEdit(true)}
                    title="Sửa thông tin"
                    className="p-1.5 rounded-md hover:bg-[var(--surface-soft)] text-[var(--navy)] border border-[var(--line)] cursor-pointer active:scale-90 transition-transform"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowMobileDetail((v) => !v)}
                    className={`px-2 py-1 rounded-md text-[11px] sm:text-[11px] font-bold border transition-colors flex items-center gap-1 cursor-pointer ${showMobileDetail
                      ? "bg-[var(--navy)] text-white border-[var(--navy)]"
                      : "bg-[var(--surface)] text-[var(--ink-soft)] border-[var(--line)] hover:bg-[var(--surface-soft)]"
                      }`}
                  >
                    <span>Tiến độ ({doneCount}/4)</span>
                    <ChevronDown className={`w-3 h-3 transition-transform ${showMobileDetail ? "rotate-180" : ""}`} />
                  </button>
                </div>
              </div>

              {/* Accordion mở rộng chi tiết hồ sơ & các bước trên mobile */}
              {showMobileDetail && (
                <div className="pt-2.5 mt-2 border-t border-[var(--line-soft)] animate-fade-in space-y-3 pb-1">
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] text-[var(--ink-soft)] bg-[var(--surface-soft)]/50 p-2.5 rounded-lg border border-[var(--line-soft)]">
                    <Row k="CCCD" v={selected.cccd || "—"} mono />
                    <Row k="SĐT" v={selected.sdt || "—"} mono />
                    <div className="col-span-2">
                      <Row k="Địa chỉ" v={selected.diaChi || "—"} />
                    </div>
                    {isFieldOn(cfg, "khuPho") && <Row k="Khu phố" v={selected.khuPho || "—"} />}
                    {isFieldOn(cfg, "xaPhuong") && <Row k="Xã/Phường" v={selected.xaPhuong || "—"} />}
                    <Row k="Bác sĩ khám" v={buoiKham?.bacSiKham || selected.bacSiChiDinh || "—"} />
                    {isFieldOn(cfg, "nhanVienTuVan") && <Row k="NV tư vấn" v={f.nhanVienTuVan || selected.nhanVienTuVan || selected.tuVanVien?.hoTen || "—"} />}
                  </dl>

                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="inline-flex items-center gap-1 text-[11.5px] font-bold text-[var(--ink)]">
                        <ClipboardList className="w-3.5 h-3.5 text-[var(--navy)]" /> Các bước thực hiện
                      </span>
                      <span className="font-mono text-[11px] font-bold text-[var(--navy)] bg-[var(--navy-50)] px-1.5 py-0.2 rounded">
                        {doneCount}/{steps.length}
                      </span>
                    </div>
                    <ol className="relative pl-1">
                      <span className="absolute left-[8px] top-1 bottom-2 w-px bg-[var(--line)]" />
                      {steps.map((s) => (
                        <li key={s.label} className="relative flex items-start gap-2.5 mb-2 last:mb-0">
                          <span
                            className={`relative z-10 w-4 h-4 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${s.done ? "bg-[var(--teal)] text-white shadow-2xs" : "bg-[var(--surface)] border-2 border-[var(--line-strong)]"
                              }`}
                          >
                            {s.done && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </span>
                          <div>
                            <div className={`text-[12px] font-bold leading-tight ${s.done ? "text-[var(--ink)]" : "text-[var(--mute)]"}`}>
                              {s.label}
                            </div>
                            <div className="text-[11px] font-medium text-[var(--mute)]">{s.desc}</div>
                          </div>
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>
              )}
            </div>

            <div className="@container flex-1 overflow-y-auto p-2.5 sm:p-4">
              <div className="grid grid-cols-1 @3xl:grid-cols-2 gap-2.5 sm:gap-4 items-stretch">
                {showBenhSu && (
                  <div className="@container card p-0 h-full flex flex-col">
                    <SectionHeader n={secNo.benhSu} accent="Bệnh sử của bản thân" />
                    <div className="p-3 sm:p-4 flex-1 space-y-2.5">
                      {isFieldOn(cfg, "benhSu") && (
                        <div>
                          <label className={labelCls}>Có bệnh sử không?</label>
                          <ChoiceRow options={CO_KHONG} value={f.benhSu} onChange={(v) => setF((s) => ({ ...s, benhSu: v, loaiBenhSu: v === "Có" ? s.loaiBenhSu : [] }))} disabled={readOnly} />
                        </div>
                      )}
                      {/* Chưa chọn "Có" thì chỉ để một dòng gợi ý — 15 chip mờ chiếm chỗ mà không dùng được */}
                      {isFieldOn(cfg, "loaiBenhSu") && lockLoaiBenhSu && (
                        <p className="text-[13px] sm:text-[11.5px] text-[var(--mute)]">
                          {f.benhSu === "Không" ? "Không có bệnh sử." : "Chưa ghi bệnh sử."} Chọn <b className="text-[var(--ink-soft)]">Có</b> để ghi loại bệnh sử (tăng huyết áp, đái tháo đường…).
                        </p>
                      )}
                      {isFieldOn(cfg, "loaiBenhSu") && !lockLoaiBenhSu && (
                        <div>
                          <label className={labelCls}>
                            Loại bệnh sử {needLoaiBenhSu && <span className="text-[var(--rose)]">*</span>}{" "}
                            <span className="font-normal text-[var(--mute)]">
                              · {lockLoaiBenhSu ? "chọn \"Có\" ở trên để mở" : "chọn nhiều"}
                            </span>
                          </label>
                          <PillGroup options={BENH_SU_OPTIONS} selected={f.loaiBenhSu} onToggle={toggleMulti("loaiBenhSu")} disabled={readOnly || lockLoaiBenhSu} />
                          {f.loaiBenhSu.includes("Khác") && (
                            <input
                              value={f.loaiBenhSuKhac}
                              onChange={(e) => setF((s) => ({ ...s, loaiBenhSuKhac: e.target.value }))}
                              placeholder="Ghi rõ loại bệnh sử khác…"
                              className="input-field mt-2 text-xs h-8 animate-fade-in"
                              disabled={readOnly || lockLoaiBenhSu}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Dấu hiệu + Đo thị lực gộp 1 thẻ: cả hai chỉ có 2 ô, tách ra tốn 2 tiêu đề */}
                {showChiSo && (
                  <div data-tour="kh-vision" className="@container card p-0 h-full flex flex-col">
                    <SectionHeader n={secNo.chiSo} accent={showDauHieu && showThiLuc ? "Dấu hiệu & thị lực" : showThiLuc ? "Đo thị lực" : "Dấu hiệu"} />
                    <div className="p-3 sm:p-4 flex-1 space-y-3">
                      {(isFieldOn(cfg, "chieuCao") || isFieldOn(cfg, "canNang")) && (
                        <div className="grid grid-cols-2 gap-3">
                          {isFieldOn(cfg, "chieuCao") && (
                            <Field label="Chiều cao (cm)">
                              <input inputMode="numeric" value={f.chieuCao} onChange={(e) => setF((s) => ({ ...s, chieuCao: e.target.value.replace(/[^\d]/g, "") }))} className="input-field font-mono" placeholder="VD: 160" disabled={readOnly} />
                            </Field>
                          )}
                          {isFieldOn(cfg, "canNang") && (
                            <Field label="Cân nặng (kg)">
                              <input inputMode="numeric" value={f.canNang} onChange={(e) => setF((s) => ({ ...s, canNang: e.target.value.replace(/[^\d]/g, "") }))} className="input-field font-mono" placeholder="VD: 55" disabled={readOnly} />
                            </Field>
                          )}
                        </div>
                      )}
                      {/* Bảng khúc xạ như "Khúc xạ hiện tại" của HIS: mỗi hàng một mắt, cột Không kính · Có kính · Cầu · Trụ · Trục · Add;
                          KCĐT ở chân bảng. Khung hẹp (điện thoại) tự xếp lại theo từng mắt, mỗi ô có nhãn riêng. */}
                      {showThiLuc && (() => {
                        const COT = "@lg:grid-cols-[48px_minmax(0,1.3fr)_minmax(0,1.3fr)_repeat(4,minmax(0,1fr))]";
                        const nhanNho = "@lg:hidden block font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--mute)] mb-1";
                        const oNhap = "input-field !h-8 !py-0 !px-2 !text-[12.5px] font-mono tabular-nums w-full";
                        return (
                          <div className="rounded-[10px] border border-[var(--line)] bg-[var(--surface)] overflow-hidden">
                            <div className={`hidden @lg:grid ${COT} gap-1.5 px-3 py-1.5 bg-[var(--surface-soft)] border-b border-[var(--line)] font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--mute)]`}>
                              <span>Mắt</span>
                              <span>Không kính</span>
                              <span>Có kính</span>
                              <span>Cầu</span>
                              <span>Trụ</span>
                              <span>Trục</span>
                              <span>Add</span>
                            </div>
                            {([
                              { mat: "MP", ten: "Mắt phải", tl: "thiLucMP", ck: "thiLucCoKinhMP", cau: "cauMP", tru: "truMP", truc: "trucMP", add: "addMP", dot: "bg-[var(--teal)]" },
                              { mat: "MT", ten: "Mắt trái", tl: "thiLucMT", ck: "thiLucCoKinhMT", cau: "cauMT", tru: "truMT", truc: "trucMT", add: "addMT", dot: "bg-[var(--navy)]" },
                            ] as const).map((e, i) => (
                              <div key={e.mat} className={`grid grid-cols-4 ${COT} gap-x-1.5 gap-y-2 px-3 py-2.5 @lg:py-2 items-center ${i > 0 ? "border-t border-[var(--line-soft)]" : ""}`}>
                                <div className="col-span-4 @lg:col-span-1 flex items-center gap-1.5" title={e.ten}>
                                  <span className={`w-1.5 h-1.5 rounded-full ${e.dot}`} />
                                  <span className="font-mono text-[12px] font-bold text-[var(--ink)]">{e.mat}</span>
                                  <span className="@lg:hidden text-[12px] text-[var(--mute)]">· {e.ten}</span>
                                </div>
                                {([["Không kính", e.tl], ["Có kính", e.ck]] as const).map(([nhan, k]) => (
                                  <div key={k} className="col-span-2 @lg:col-span-1 min-w-0">
                                    <span className={nhanNho}>{nhan}</span>
                                    <InputGoiY size="sm" mono value={f[k]} onChange={(v) => setF((s) => ({ ...s, [k]: v }))} options={THI_LUC} placeholder="20/20" ariaLabel={`Thị lực ${nhan.toLowerCase()} ${e.ten}`} disabled={readOnly} />
                                  </div>
                                ))}
                                {([
                                  { k: e.cau, nhan: "Cầu", ph: "-2.50" },
                                  { k: e.tru, nhan: "Trụ", ph: "-0.75" },
                                  { k: e.truc, nhan: "Trục", ph: "180°" },
                                  { k: e.add, nhan: "Add", ph: "+2.00" },
                                ] as const).map((o) => {
                                  const laTruc = o.k === e.truc;
                                  return (
                                    <label key={o.k} className="block min-w-0">
                                      <span className={nhanNho}>{o.nhan}</span>
                                      <input
                                        value={f[o.k]}
                                        inputMode={laTruc ? "numeric" : undefined}
                                        aria-label={`${o.nhan} ${e.ten}`}
                                        onChange={(ev) => {
                                          const v = laTruc ? ev.target.value.replace(/\D/g, "").slice(0, 3) : ev.target.value.replace(/[^\d+\-.,]/g, "");
                                          setF((s) => ({ ...s, [o.k]: v }));
                                        }}
                                        onBlur={laTruc ? undefined : () => setF((s) => ({ ...s, [o.k]: chuanDiop(s[o.k]) }))}
                                        className={oNhap}
                                        placeholder={o.ph}
                                        disabled={readOnly}
                                      />
                                    </label>
                                  );
                                })}
                              </div>
                            ))}
                            <div className="flex items-center justify-between gap-3 px-3 py-2 bg-[var(--surface-soft)] border-t border-[var(--line)]">
                              <label htmlFor="kh-kcdt" className="text-[12px] text-[var(--ink-soft)]">
                                <span className="font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--mute)]">KCĐT</span>
                                <span className="ml-1.5">Khoảng cách đồng tử</span>
                              </label>
                              <span className="relative w-24 shrink-0">
                                <input
                                  id="kh-kcdt"
                                  inputMode="decimal"
                                  value={f.kcdt}
                                  onChange={(ev) => setF((s) => ({ ...s, kcdt: ev.target.value.replace(/[^\d.,]/g, "").replace(",", ".").slice(0, 5) }))}
                                  className={`${oNhap} !pr-9`}
                                  placeholder="62"
                                  disabled={readOnly}
                                />
                                <span className="absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-[11px] text-[var(--mute)] pointer-events-none">mm</span>
                              </span>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                )}

                {/* Kết luận ban đầu */}
                <div data-tour="kh-exam" className="@container card p-0 h-full flex flex-col">
                  <SectionHeader n={secNo.ketLuan} accent="Kết luận ban đầu" />
                  <div className="p-3 sm:p-4 flex-1 space-y-2.5">
                    {/* Chỉ hiển thị bộ mã ICD nếu cơ sở TẮT trường Chẩn đoán nhãn khoa */}
                    {!isFieldOn(cfg, "chanDoan") && isFieldOn(cfg, "benhLy") && (
                      <div>
                        <label className={labelCls}>Bệnh lý</label>
                        <ChoiceRow options={BENH_LY_OPTIONS} value={f.benhLy} onChange={(v) => setF((s) => ({ ...s, benhLy: v, loaiBenhLy: v === "Nghi ngờ bệnh lý" ? s.loaiBenhLy : [], loaiBenhLyKhac: v === "Nghi ngờ bệnh lý" ? s.loaiBenhLyKhac : "" }))} disabled={readOnly} />
                      </div>
                    )}

                    {!isFieldOn(cfg, "chanDoan") && showIcd && (
                      <div>
                        <label className={labelCls}>Loại bệnh lý <span className="text-[var(--rose)]">*</span> <span className="font-normal text-[var(--mute)]">· theo mã ICD, chọn nhiều</span></label>
                        <MultiSelect
                          options={LOAI_BENH_LY_OPTIONS}
                          selected={f.loaiBenhLy}
                          onToggle={toggleMulti("loaiBenhLy")}
                          disabled={readOnly}
                          placeholder="Chọn mã ICD…"
                          searchPlaceholder="Gõ mã hoặc tên bệnh (VD: H25, glocom)…"
                        />
                        {f.loaiBenhLy.includes("Khác") && (
                          <input value={f.loaiBenhLyKhac} onChange={(e) => setF((s) => ({ ...s, loaiBenhLyKhac: e.target.value }))} placeholder="Ghi rõ loại bệnh lý khác…" className="input-field mt-3" disabled={readOnly} />
                        )}
                      </div>
                    )}

                    {/* Chẩn đoán MP / MT: hai hàng trong MỘT khung kẻ dòng; chip đang chọn nền nhạt + chữ đậm
                        (MP xanh ngọc · MT navy, cùng màu khối thị lực ở mục 02) thay cho khối màu đặc. */}
                    {isFieldOn(cfg, "chanDoan") && (
                      <div>
                        <div className="flex items-center justify-between gap-2 flex-wrap mb-1.5">
                          <span className="text-[13px] sm:text-[11.5px] font-semibold text-[var(--ink-soft)]">Chẩn đoán bệnh lý</span>
                          {!readOnly && (
                            <div className="flex items-center gap-1 flex-wrap">
                              <span className="text-[12px] sm:text-[11px] text-[var(--mute)] mr-0.5">Nhanh:</span>
                              {([
                                ["Đục thủy tinh thể", "ĐTT 2 mắt"],
                                ["Mộng", "Mộng 2 mắt"],
                                ["Đục bao sau", "Đục bao sau 2 mắt"],
                              ] as const).map(([diag, nhan]) => {
                                const on = f.chanDoanMP.includes(diag) && f.chanDoanMT.includes(diag);
                                return (
                                  <button
                                    key={diag}
                                    type="button"
                                    onClick={() => setBothEyes(diag)}
                                    title={`Chọn ${diag} cho cả 2 mắt`}
                                    className={`h-8 sm:h-7 px-2.5 rounded-[6px] border text-[12.5px] sm:text-[11px] font-semibold transition-colors cursor-pointer ${
                                      on
                                        ? "bg-[var(--navy-50)] text-[var(--navy)] border-[var(--navy)]/30"
                                        : "bg-[var(--surface)] text-[var(--ink-soft)] border-[var(--line)] hover:border-[var(--line-strong)]"
                                    }`}
                                  >
                                    {nhan}
                                  </button>
                                );
                              })}
                              <button
                                type="button"
                                onClick={copyMPtoMT}
                                title="Sao chép chẩn đoán từ Mắt phải sang Mắt trái"
                                className="h-8 sm:h-7 px-2.5 rounded-[6px] border border-[var(--line)] bg-[var(--surface)] text-[12.5px] sm:text-[11px] font-semibold text-[var(--ink-soft)] hover:border-[var(--line-strong)] cursor-pointer font-mono"
                              >
                                MP → MT
                              </button>
                              {(f.chanDoanMP.length > 0 || f.chanDoanMT.length > 0) && (
                                <button
                                  type="button"
                                  onClick={clearBothEyes}
                                  title="Xoá chẩn đoán cả 2 mắt"
                                  className="h-8 sm:h-7 px-1.5 text-[12.5px] sm:text-[11px] font-semibold text-[var(--mute)] hover:text-[var(--rose)] cursor-pointer"
                                >
                                  Xoá
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="rounded-[10px] border border-[var(--line)] divide-y divide-[var(--line-soft)] bg-[var(--surface)]">
                          {([
                            { mat: "MP", ten: "Mắt phải", ds: f.chanDoanMP, toggle: toggleChanDoanMP, khac: "chanDoanKhacMP", dot: "bg-[var(--teal)]",
                              onCls: "bg-[var(--teal-soft)] text-[var(--teal-deep)] border-[var(--teal)]/55",
                              boxOn: "bg-[var(--teal-deep)] border-[var(--teal-deep)] text-white" },
                            { mat: "MT", ten: "Mắt trái", ds: f.chanDoanMT, toggle: toggleChanDoanMT, khac: "chanDoanKhacMT", dot: "bg-[var(--navy)]",
                              onCls: "bg-[var(--navy-50)] text-[var(--navy)] border-[var(--navy)]/45",
                              boxOn: "bg-[var(--navy)] border-[var(--navy)] text-white" },
                          ] as const).map((e) => (
                            <div key={e.mat} className="px-2.5 py-2">
                              <div className="flex items-start gap-2.5">
                                <span className="w-[66px] shrink-0 h-10 sm:h-9 flex flex-col justify-center leading-tight" title={e.ten}>
                                  <span className="flex items-center gap-1.5">
                                    <span className={`w-1.5 h-1.5 rounded-full ${e.dot}`} />
                                    <span className="font-mono text-[12.5px] sm:text-[11.5px] font-bold text-[var(--ink)]">{e.mat}</span>
                                  </span>
                                  <span className="pl-3 text-[11px] sm:text-[10.5px] text-[var(--mute)]">{e.ten}</span>
                                </span>
                                <div className="flex-1 min-w-0 grid grid-cols-2 @md:grid-cols-4 gap-1.5">
                                  {CHAN_DOAN.map((o) => {
                                    const on = e.ds.includes(o);
                                    return (
                                      <button
                                        key={o}
                                        type="button"
                                        onClick={() => !readOnly && e.toggle(o)}
                                        disabled={readOnly}
                                        aria-pressed={on}
                                        aria-label={`${e.ten}: ${o}`}
                                        title={o}
                                        className={`flex items-center gap-2 h-10 sm:h-9 px-2.5 rounded-[6px] border text-left text-[13.5px] sm:text-[12.5px] transition-colors cursor-pointer disabled:cursor-default ${
                                          on
                                            ? `${e.onCls} font-semibold`
                                            : "bg-[var(--surface)] text-[var(--ink-soft)] border-[var(--line)] hover:border-[var(--line-strong)] hover:bg-[var(--surface-soft)]"
                                        }`}
                                      >
                                        <span
                                          aria-hidden="true"
                                          className={`w-4 h-4 shrink-0 rounded-[4px] border-[1.5px] grid place-items-center transition-colors ${on ? e.boxOn : "border-[var(--line-heavy)] bg-[var(--surface)]"}`}
                                        >
                                          {on && <Check className="w-3 h-3" strokeWidth={3} />}
                                        </span>
                                        <span className="truncate">{o}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                              {e.ds.includes("Khác") && (
                                <input
                                  value={f[e.khac]}
                                  onChange={(ev) => setF((s) => ({ ...s, [e.khac]: ev.target.value }))}
                                  placeholder={`Ghi rõ chẩn đoán ${e.ten}…`}
                                  className="input-field mt-1.5 ml-[58px] w-[calc(100%-58px)] h-8 text-[12px] animate-fade-in"
                                  disabled={readOnly}
                                  autoFocus
                                />
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Tiền sử phẫu thuật — mục riêng, không tính là chẩn đoán / bệnh lý */}
                    {isFieldOn(cfg, "tienSuPhauThuat") && (
                      <div>
                        <span className="block text-[13px] sm:text-[11.5px] font-semibold text-[var(--ink-soft)] mb-1.5">Tiền sử phẫu thuật</span>
                        <div className="flex flex-wrap gap-1.5">
                          {TIEN_SU_PT.flatMap((t) =>
                            (["MP", "MT"] as const).map((mat) => {
                              const on = f.tienSuPhauThuat.includes(tienSuPTGiaTri(t.loai, mat));
                              const mau = mat === "MP"
                                ? { dot: "bg-[var(--teal)]", on: "bg-[var(--teal-soft)] text-[var(--teal-deep)] border-[var(--teal)]/50" }
                                : { dot: "bg-[var(--navy)]", on: "bg-[var(--navy-50)] text-[var(--navy)] border-[var(--navy)]/30" };
                              return (
                                <button
                                  key={`${t.loai}-${mat}`}
                                  type="button"
                                  onClick={() => !readOnly && toggleTienSuPT(t.loai, mat)}
                                  disabled={readOnly}
                                  title={`${t.nhan} — ${mat === "MP" ? "mắt phải" : "mắt trái"}`}
                                  className={`inline-flex items-center gap-1.5 h-8 sm:h-7 px-3 sm:px-2.5 rounded-full border text-[13.5px] sm:text-[12px] transition-colors cursor-pointer ${
                                    on
                                      ? `${mau.on} font-semibold`
                                      : "bg-[var(--surface)] text-[var(--ink-soft)] border-[var(--line)] font-medium hover:border-[var(--line-strong)] hover:text-[var(--ink)]"
                                  }`}
                                >
                                  {on ? <Check className="w-3 h-3" strokeWidth={3} /> : <span className={`w-1.5 h-1.5 rounded-full ${mau.dot}`} />}
                                  {t.nhan}
                                  <span className="font-mono text-[11.5px] sm:text-[11px] font-bold">{mat}</span>
                                </button>
                              );
                            }),
                          )}
                        </div>
                      </div>
                    )}

                    {/* Hướng xử trí thay cho Khuyến nghị (chỉ hiện 1 trong 2) */}
                    {isFieldOn(cfg, "huongXuTri") ? (
                      <div>
                        <label className={labelCls}>Hướng xử trí <span className="text-[var(--rose)]">*</span></label>
                        <ChoiceRow options={HUONG_XU_TRI} value={f.huongXuTri} onChange={(v) => setF((s) => ({ ...s, huongXuTri: v, nhom: v === "Phẫu thuật" ? s.nhom : "", huongXuTriKhac: v === "Điều trị khác" ? s.huongXuTriKhac : "" }))} disabled={readOnly} />
                        {f.huongXuTri === "Điều trị khác" && (
                          <input value={f.huongXuTriKhac} onChange={(e) => setF((s) => ({ ...s, huongXuTriKhac: e.target.value }))} placeholder="Ghi rõ hướng điều trị khác…" className="input-field mt-2 h-8.5 text-xs animate-fade-in" disabled={readOnly} autoFocus />
                        )}
                      </div>
                    ) : isFieldOn(cfg, "khuyenNghi") && (
                      <div>
                        <label className={labelCls}>Khuyến nghị</label>
                        <ChoiceRow options={[...KHUYEN_NGHI]} value={f.khuyenNghi} onChange={(v) => setF((s) => ({ ...s, khuyenNghi: v, nhom: v === "Phẫu thuật" ? s.nhom : "" }))} disabled={readOnly} />
                      </div>
                    )}

                    {/* Bác sĩ khám / chỉ định ca này */}
                    {isFieldOn(cfg, "bacSiChiDinh") && (
                      <div className="pt-3 border-t border-[var(--line-soft)]">
                        <label className={labelCls}>
                          Bác sĩ khám / cho chỉ định <span className="text-[var(--rose)]">*</span>
                          {parseDoctorList(buoiKham?.bacSiKham).length !== 1 && !f.bacSiChiDinh && (
                            <span className="font-normal text-[var(--rose)]"> · chọn bác sĩ khám ca này</span>
                          )}
                        </label>
                        {parseDoctorList(buoiKham?.bacSiKham).length > 0 ? (
                          <div className="space-y-2 mt-1">
                            {/* Phím chọn nhanh 1 chạm cho các bác sĩ trong đoàn */}
                            <div className="flex flex-wrap gap-1.5">
                              {parseDoctorList(buoiKham?.bacSiKham).map((doc) => {
                                const active = f.bacSiChiDinh === doc;
                                return (
                                  <button
                                    key={doc}
                                    type="button"
                                    onClick={() => setF((s) => ({ ...s, bacSiChiDinh: doc }))}
                                    className={`h-9 sm:h-8 px-3 rounded-[9px] text-[13.5px] sm:text-[12px] border transition-colors flex items-center gap-1.5 cursor-pointer ${
                                      active
                                        ? "bg-[var(--navy-50)] text-[var(--navy)] border-[var(--navy)]/30 font-bold"
                                        : "bg-[var(--surface)] text-[var(--ink-soft)] border-[var(--line)] font-semibold hover:border-[var(--line-strong)] hover:bg-[var(--surface-soft)]"
                                    }`}
                                    disabled={readOnly}
                                  >
                                    <UserCheck className={`w-3.5 h-3.5 ${active ? "text-[var(--teal-deep)]" : "text-[var(--mute)]"}`} />
                                    <span>{doc}</span>
                                    {active && <Check className="w-3 h-3 text-[var(--teal-deep)]" strokeWidth={3} />}
                                  </button>
                                );
                              })}
                              {/* Đã chọn bác sĩ trong đoàn thì không lặp lại ô chọn — bấm "Bác sĩ khác" để nhập tên khác */}
                              {!readOnly && parseDoctorList(buoiKham?.bacSiKham).includes(f.bacSiChiDinh) && (
                                <button
                                  type="button"
                                  onClick={() => setF((s) => ({ ...s, bacSiChiDinh: "" }))}
                                  className="h-9 sm:h-8 px-2 text-[13px] sm:text-[12px] font-semibold text-[var(--mute)] hover:text-[var(--navy)] cursor-pointer"
                                >
                                  + Bác sĩ khác
                                </button>
                              )}
                            </div>
                            {!parseDoctorList(buoiKham?.bacSiKham).includes(f.bacSiChiDinh) && (
                              <DoctorAutocomplete
                                value={f.bacSiChiDinh}
                                onChange={(v) => setF((s) => ({ ...s, bacSiChiDinh: v }))}
                                placeholder="Hoặc chọn / nhập bác sĩ khác..."
                                disabled={readOnly}
                              />
                            )}
                          </div>
                        ) : (
                          <DoctorAutocomplete
                            value={f.bacSiChiDinh}
                            onChange={(v) => setF((s) => ({ ...s, bacSiChiDinh: v }))}
                            placeholder="Chọn hoặc nhập tên bác sĩ khám..."
                            disabled={readOnly}
                          />
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Tư vấn & phân nhóm — luôn hiện để thấy trước các bước còn lại,
                    chỉ khoá khi hướng xử trí/khuyến nghị chưa phải Phẫu thuật.
                    Gom cả Xác nhận điều trị + Ngày điều trị dự kiến vào đây: cả hai
                    chỉ có nghĩa với ca đã chốt mổ. */}
                {/* Tư vấn & phân nhóm — luôn hiện để thấy trước các bước còn lại,
                    chỉ khoá khi hướng xử trí/khuyến nghị chưa phải Phẫu thuật.
                    Gom cả Xác nhận điều trị + Ngày điều trị dự kiến vào đây: cả hai
                    chỉ có nghĩa với ca đã chốt mổ. */}
                <div className="@container card p-0 h-full flex flex-col">
                  <SectionHeader n={secNo.tuVan} accent="Tư vấn & ghi chú" />
                  <div className="p-3 sm:p-4 flex-1 flex flex-col space-y-2.5">
                    <div>
                      <div>
                        <label className={labelCls}>Ý kiến / Nguyện vọng điều trị</label>
                        {/* Ý kiến chia 2 nhóm cho dễ nhìn nhưng chỉ chọn 1. Các ý kiến "chưa đồng ý" đều thuộc Nhóm B —
                            lưu nhom = "B" + lyDoKhongDieuTri = ý kiến cụ thể (trừ "Cần suy nghĩ thêm"). */}
                        {(() => {
                          const cur = f.nhom === "B" && LY_DO_NHANH.includes(f.lyDoKhongDieuTri) ? f.lyDoKhongDieuTri : f.nhom;
                          const chon = (v: string) =>
                            setF((s) =>
                              s.nhom === v || (s.nhom === "B" && s.lyDoKhongDieuTri === v)
                                ? { ...s, nhom: "", lyDoKhongDieuTri: LY_DO_NHANH.includes(s.lyDoKhongDieuTri) ? "" : s.lyDoKhongDieuTri }
                                : LY_DO_NHANH.includes(v)
                                ? { ...s, nhom: "B", lyDoKhongDieuTri: v }
                                : { ...s, nhom: v, lyDoKhongDieuTri: LY_DO_NHANH.includes(s.lyDoKhongDieuTri) ? "" : s.lyDoKhongDieuTri }
                            );
                          const o = (v: string, nhan: string, tone: "teal" | "amber" | "slate") => {
                            const on = cur === v;
                            const onCls =
                              tone === "teal"
                                ? "border-[var(--teal)] bg-[var(--teal-softer)] text-[var(--teal-deep)]"
                                : tone === "amber"
                                ? "border-[var(--amber)] bg-[var(--amber-soft)] text-[var(--amber-deep)]"
                                : "border-[var(--navy)]/40 bg-[var(--navy-50)] text-[var(--navy)]";
                            const dot = tone === "teal" ? "border-[var(--teal-deep)]" : tone === "amber" ? "border-[var(--amber-deep)]" : "border-[var(--navy)]";
                            return (
                              <button
                                key={v}
                                type="button"
                                disabled={readOnly}
                                onClick={() => chon(v)}
                                className={`flex items-center gap-2 h-10 sm:h-9 px-3 rounded-[9px] border text-left text-[13.5px] sm:text-[12px] transition-colors cursor-pointer disabled:opacity-60 ${
                                  on ? `${onCls} font-semibold` : "border-[var(--line)] bg-[var(--surface)] text-[var(--ink-soft)] hover:border-[var(--line-strong)] hover:bg-[var(--surface-soft)]"
                                }`}
                              >
                                <span className={`w-3.5 h-3.5 shrink-0 rounded-full border-[1.5px] flex items-center justify-center ${on ? dot : "border-[var(--line-strong)]"}`}>
                                  {on && <span className="w-1.5 h-1.5 rounded-full bg-current" />}
                                </span>
                                <span className="truncate">{nhan}</span>
                              </button>
                            );
                          };
                          return (
                            <div className="grid grid-cols-2 @xl:grid-cols-3 gap-1.5">
                              {o("A", "Đồng ý điều trị tại BV", "teal")}
                              {o("TheoDoi", "Theo dõi tại nhà", "slate")}
                              {o("B", "Cần suy nghĩ thêm", "amber")}
                              {LY_DO_NHANH.map((t) => o(t, t, "amber"))}
                            </div>
                          );
                        })()}
                      </div>

                    {/* SĐT + NV tư vấn cùng một hàng */}
                    <div className="mt-2.5 grid grid-cols-1 @lg:grid-cols-2 gap-x-4 gap-y-2.5">
                      <Field label="Số điện thoại" required={f.nhom === "A"}>
                        <input
                          value={f.sdt}
                          onChange={(e) => setF((s) => ({ ...s, sdt: e.target.value }))}
                          placeholder="Nhập SĐT..."
                          className="input-field font-mono"
                          disabled={readOnly}
                        />
                      </Field>
                      {isFieldOn(cfg, "nhanVienTuVan") && (
                        <Field label="Nhân viên tư vấn">
                          <InputGoiY
                            value={goTuVanId === selected.id ? f.nhanVienTuVan : f.nhanVienTuVan || tenDangNhap}
                            onChange={(v) => { setGoTuVanId(selected.id); setF((s) => ({ ...s, nhanVienTuVan: v })); }}
                            options={goiYTuVan}
                            placeholder="Gõ hoặc chọn nhân viên tư vấn…"
                            ariaLabel="Nhân viên tư vấn"
                            minWidth={240}
                            disabled={readOnly}
                          />
                        </Field>
                      )}
                    </div>

                    </div>

                    <div className="flex-1 flex flex-col">
                      <Field label="Ghi chú tư vấn & dặn dò">
                        <textarea
                          value={f.ghiChuTuVan}
                          onChange={(e) => setF((s) => ({ ...s, ghiChuTuVan: e.target.value }))}
                          placeholder="Nhập ghi chú tư vấn hoặc dặn dò bệnh nhân…"
                          rows={3}
                          className="input-field resize-none py-2 text-[12px] flex-1 min-h-[75px]"
                          disabled={readOnly}
                        />
                      </Field>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div data-tour="kh-save" className="px-2 sm:px-4 py-1.5 sm:py-2.5 pb-[calc(env(safe-area-inset-bottom,0px)+0.375rem)] border-t border-[var(--line)] bg-white/95 backdrop-blur-sm sticky bottom-0 z-30 flex items-center justify-between gap-1.5 sm:gap-2 shadow-lg">
              <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
                {/* Nút mở danh sách bệnh nhân trên mobile chuẩn theo style Phân nhóm kèm hiệu ứng +1 */}
                <div className="relative inline-flex shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowList(true)}
                    className={`xl:hidden h-8 px-2.5 rounded-lg bg-[#002b7f] hover:bg-[var(--navy-deep)] text-white font-bold text-[12px] flex items-center gap-1.5 shrink-0 transition shadow-xs cursor-pointer active:scale-95 ${
                      newPatientAnimation ? "ring-2 ring-[var(--green)] scale-105" : ""
                    }`}
                  >
                    <Users className={`w-3.5 h-3.5 ${newPatientAnimation ? "text-emerald-300 animate-tin-moi" : "text-[#00d2d3]"}`} />
                    <span className="font-extrabold text-[12px] text-white">DS</span>
                    <span className={`min-w-[18px] h-[18px] px-1 bg-[var(--rose)] text-white font-mono text-[11px] font-bold rounded-full flex items-center justify-center shadow-xs transition-transform ${
                      newPatientAnimation ? "scale-125 bg-[var(--green)] animate-tin-moi" : ""
                    }`}>
                      {counts.total}
                    </span>
                  </button>
                  {newPatientAnimation && (
                    <span className="absolute -top-3 left-1/2 -translate-x-1/2 bg-[var(--green)] text-white font-mono font-black text-[11px] px-1.5 py-0.5 rounded-[4px] shadow-md animate-tin-moi pointer-events-none border border-white whitespace-nowrap z-40">
                      +1
                    </span>
                  )}
                </div>

                {/* Bộ phím chuyển ca Trước / Sau nhanh cho Mobile */}
                <div className="xl:hidden flex items-center gap-0.5 border border-[var(--line)] rounded-lg p-0.5 bg-[var(--surface-soft)] shrink-0">
                  <button
                    type="button"
                    onClick={() => prevPatient && pick(prevPatient)}
                    disabled={!prevPatient}
                    className="p-1 rounded text-[var(--ink-soft)] hover:bg-[var(--surface)] disabled:opacity-25 disabled:pointer-events-none cursor-pointer"
                    title="Ca trước"
                  >
                    <ChevronLeft className="w-3 h-3" />
                  </button>
                  <span className="text-[11px] sm:text-[11px] font-mono font-bold px-0.5 text-[var(--mute)]">
                    {curPatientIndex >= 0 ? `${curPatientIndex + 1}/${sortedPatients.length}` : "—"}
                  </span>
                  <button
                    type="button"
                    onClick={() => nextPatient && pick(nextPatient)}
                    disabled={!nextPatient}
                    className="p-1 rounded text-[var(--ink-soft)] hover:bg-[var(--surface)] disabled:opacity-25 disabled:pointer-events-none cursor-pointer"
                    title="Ca tiếp"
                  >
                    <ChevronRight className="w-3 h-3" />
                  </button>
                </div>

                <span className="hidden md:inline-flex text-[11px] sm:text-[12px] items-center gap-1 min-w-0 truncate">
                  {dirty ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-[var(--amber)] truncate">
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--amber)] animate-pulse shrink-0" /> Chưa lưu
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[var(--mute)] truncate">
                      <Check className="w-3.5 h-3.5 text-[var(--teal-ink)] shrink-0" /> Đã lưu
                    </span>
                  )}
                </span>
              </div>

              <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                {readOnly ? (
                  <div className="h-8 sm:h-9 px-3 rounded-lg bg-[var(--amber-soft)] dark:bg-amber-950/40 border border-[var(--amber)]/24 dark:border-amber-800/60 text-[var(--amber-deep)] dark:text-amber-300 font-semibold text-[11.5px] sm:text-[12.5px] flex items-center gap-1.5 shadow-2xs">
                    <Eye className="w-4 h-4 text-[var(--amber-deep)] dark:text-amber-400 shrink-0" />
                    <span>Chế độ chỉ xem</span>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleQuickNormal}
                      disabled={saving || !!isDone}
                      className="h-8 sm:h-9 px-3 sm:px-4 font-semibold text-[12px] sm:text-[13px] shrink-0 cursor-pointer rounded-[6px] border border-[var(--green-deep)]/40 bg-[var(--green)] hover:bg-[var(--green-deep)] text-white transition-colors flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed disabled:pointer-events-none"
                      title={isDone ? "Ca này đã hoàn tất khám" : "Lưu nhanh kết quả ổn (Thị lực 20/20, Theo dõi) và tự động chuyển ca kế tiếp"}
                    >
                      <CheckCheck aria-hidden="true" className="w-4 h-4 shrink-0" />
                      <span>KQ ổn</span>
                    </button>
                    <button
                      type="button"
                      onClick={save}
                      disabled={saving || !dirty}
                      title="Lưu kết quả (Ctrl+S)"
                      className="btn btn-primary h-8 sm:h-9 px-3 sm:px-4 rounded-[6px] font-semibold text-[12px] sm:text-[13px] shrink-0 cursor-pointer flex items-center gap-1.5 disabled:cursor-not-allowed disabled:pointer-events-none disabled:bg-none disabled:!bg-[var(--surface-soft)] disabled:!text-[var(--mute)] disabled:!border disabled:!border-[var(--line)] disabled:!shadow-none"
                    >
                      {saving ? <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin" /> : <Save aria-hidden="true" className="w-4 h-4" />}
                      <span>Lưu<span className="hidden sm:inline"> kết quả</span></span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </>) : (
            <div className="flex-1 flex flex-col justify-between min-h-0">
              <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-16 gap-3.5">
                <div className="w-13 h-13 rounded-2xl bg-[var(--surface)] border border-[var(--line)] shadow-sm flex items-center justify-center text-[var(--navy)]">
                  <UserPlus className="w-6 h-6 text-[var(--teal-deep)]" />
                </div>
                <div className="max-w-[320px]">
                  <h3 className="font-bold text-[15px] text-[var(--ink)]">
                    {counts.total > 0 ? "Chưa chọn bệnh nhân" : "Chưa có bệnh nhân tiếp nhận"}
                  </h3>
                  <p className="text-[12px] text-[var(--mute)] mt-1">
                    {counts.total > 0
                      ? `Đợt khám có ${counts.total} bệnh nhân. Mở danh sách để chọn ca khám.`
                      : "Đăng ký tiếp nhận bệnh nhân đầu tiên để bắt đầu quá trình khám mắt."}
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap justify-center">
                  {counts.total > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowList(true)}
                      className="btn btn-secondary px-4 py-2 text-[12.5px] font-bold cursor-pointer inline-flex items-center gap-1.5 shadow-sm active:scale-95"
                    >
                      <Users className="w-4 h-4 text-[var(--navy)]" />
                      <span>Danh sách ({counts.total})</span>
                    </button>
                  )}
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => setShowReg(true)}
                      className="btn btn-primary px-4 py-2 text-[12.5px] font-bold cursor-pointer inline-flex items-center gap-1.5 shadow-md active:scale-95"
                    >
                      <Plus className="w-4 h-4" />
                      <span>+ Tiếp nhận</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Mobile Fallback Bottom Bar */}
              <div className="xl:hidden px-3 py-2 pb-[calc(env(safe-area-inset-bottom,0px)+0.375rem)] border-t border-[var(--line)] bg-white/95 backdrop-blur-sm sticky bottom-0 z-30 flex items-center justify-between shadow-lg shrink-0">
                <button
                  type="button"
                  onClick={() => setShowList(true)}
                  className="h-8 px-2.5 rounded-lg bg-[#002b7f] hover:bg-[var(--navy-deep)] text-white font-bold text-[12px] flex items-center gap-1.5 shadow-xs cursor-pointer active:scale-95"
                >
                  <Users className="w-3.5 h-3.5 text-[#00d2d3]" />
                  <span className="font-extrabold text-[12px] text-white">DS</span>
                  <span className="min-w-[18px] h-[18px] px-1 bg-[var(--rose)] text-white font-mono text-[11px] font-bold rounded-[4px] flex items-center justify-center shadow-xs">
                    {counts.total}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowReg(true)}
                  className="btn btn-primary h-8 px-3 text-[12px] font-bold rounded-lg flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Tiếp nhận
                </button>
              </div>
            </div>
          )}
        </main>
      </div>

      {showReg && buoiKham && <RegisterModal buoiKham={buoiKham} cfg={cfg} onClose={() => setShowReg(false)} onCreated={(p) => { setShowReg(false); fetchPatients(p.id, true); }} />}
      {showEdit && selected && <EditInfoModal patient={selected} cfg={cfg} coSoId={buoiKham?.coSoId} onClose={() => setShowEdit(false)} onSaved={() => { setShowEdit(false); fetchPatients(selected.id, true); }} />}

      {/* Modal tiến trình tra cứu BHYT hàng loạt */}
      {batchBhytProgress && (
        <Modal
          open={true}
          onClose={() => {
            batchCancelRef.current = true;
            setBatchBhytProgress(null);
          }}
          closeOnOutsideClick={false}
          title="Tra cứu BHYT tự động hàng loạt"
          icon={ShieldCheck}
          maxWidth="max-w-[500px]"
        >
          <div className="space-y-4 p-1">
            <div className="flex items-center justify-between text-[13px] font-semibold">
              <span className="text-[var(--ink-soft)] flex items-center gap-2">
                {batchBhytProgress.running && <Loader2 className="w-4 h-4 text-[var(--green-deep)] animate-spin" />}
                {batchBhytProgress.running ? "Đang truy xuất Cổng tiếp nhận BHXH..." : "Đã hoàn tất tra cứu!"}
              </span>
              <span className="font-mono text-[var(--green-deep)] font-bold text-[13px]">
                {batchBhytProgress.current} / {batchBhytProgress.total} ca
              </span>
            </div>

            {/* Thanh tiến trình */}
            <div className="w-full h-3 bg-[var(--surface-hover)] rounded-full overflow-hidden border border-[var(--line)]">
              <div
                className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-300 rounded-full"
                style={{
                  width: `${batchBhytProgress.total > 0 ? (batchBhytProgress.current / batchBhytProgress.total) * 100 : 0}%`,
                }}
              />
            </div>

            <div className="p-3.5 bg-[var(--green-soft)]/80 border border-[var(--green)]/24 rounded-xl space-y-2 text-[12.5px]">
              <div className="flex items-center justify-between">
                <span className="text-[var(--ink-soft)] font-medium">Bệnh nhân đang tra cứu:</span>
                <span className="font-bold text-[var(--ink)] truncate max-w-[240px]">
                  {batchBhytProgress.currentName || "—"}
                </span>
              </div>
              <div className="flex items-center justify-between pt-1.5 border-t border-[var(--green)]/18">
                <span className="text-[var(--ink-soft)] font-medium">Thẻ BHYT mới tìm thấy:</span>
                <span className="font-mono font-black text-[var(--green-deep)] text-[14px]">
                  {batchBhytProgress.foundCount} thẻ
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              {batchBhytProgress.running ? (
                <button
                  type="button"
                  onClick={() => {
                    batchCancelRef.current = true;
                  }}
                  className="px-4 py-2 text-xs font-bold text-[var(--rose-deep)] bg-[var(--rose-soft)] hover:bg-[var(--rose)]/12 border border-[var(--rose)]/40 rounded-xl transition cursor-pointer shadow-2xs active:scale-95"
                >
                  Dừng tra cứu
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setBatchBhytProgress(null)}
                  className="px-5 py-2 text-xs font-bold text-white bg-[var(--green)] hover:bg-[var(--green-deep)] rounded-xl transition cursor-pointer shadow-xs active:scale-95"
                >
                  Đóng
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}

      {/* Modal xác nhận chốt nhanh các ca còn chờ để kết thúc đợt khám */}
      {showCompletePending && (
        <Modal
          open={showCompletePending}
          title="Chốt nhanh ca chờ · Kết thúc đợt khám"
          onClose={() => !completingPending && setShowCompletePending(false)}
        >
          <div className="space-y-4 p-1">
            <div className="p-3.5 bg-[var(--amber-soft)]/80 border border-[var(--amber)]/30 rounded-xl space-y-2">
              <div className="flex items-center gap-2 text-[var(--amber-deep)] font-bold text-[13.5px]">
                <Zap className="w-4 h-4 text-[var(--amber-deep)] fill-[var(--amber-deep)]" />
                <span>Tự động hoàn tất các ca chưa có kết luận</span>
              </div>
              <p className="text-[12px] text-[var(--amber-deep)]/90 leading-relaxed">
                Đợt khám hiện có <b className="font-bold text-[var(--amber-deep)]">{counts.total} bệnh nhân</b>. Trong đó còn{" "}
                <b className="font-bold text-[var(--amber-deep)]">{counts.waiting} bệnh nhân</b> đang ở trạng thái <i>Tiếp nhận (chưa khám)</i>.
              </p>
            </div>

            <div className="space-y-2 text-[12.5px] text-[var(--ink-soft)] bg-[var(--surface-soft)]/60 p-3 rounded-xl border border-[var(--line-soft)]">
              <div className="font-bold text-[var(--ink)] flex items-center gap-1.5">
                <CheckCheck className="w-4 h-4 text-[var(--green-deep)]" />
                <span>Quy trình tự động thực hiện:</span>
              </div>
              <ul className="list-disc list-inside space-y-1 text-[12px] text-[var(--mute)] pl-1">
                <li>Chuyển trạng thái <b className="text-[var(--ink)]">{counts.waiting} ca</b> sang <b>ĐÃ KHÁM</b></li>
                <li>Gán kết quả <b>Bình thường (Chưa phát hiện bất thường)</b></li>
                <li>Thị lực mặc định <b>20/20 hai mắt</b>, hướng xử trí <b>Theo dõi</b></li>
                <li>Gán bác sĩ chỉ định theo đợt khám để hồ sơ đầy đủ pháp lý</li>
              </ul>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--line)]">
              <button
                type="button"
                onClick={() => setShowCompletePending(false)}
                disabled={completingPending}
                className="btn btn-secondary px-4 py-2 text-[12.5px] font-semibold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleBatchCompletePending}
                disabled={completingPending || counts.waiting === 0}
                className="btn btn-primary px-5 py-2 text-[12.5px] font-bold cursor-pointer flex items-center gap-1.5 shadow-md"
              >
                {completingPending ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Đang xử lý {counts.waiting} ca...</span>
                  </>
                ) : (
                  <>
                    <Zap className="w-3.5 h-3.5 text-[var(--teal-ink)] fill-[var(--teal)]" />
                    <span>Xác nhận chốt {counts.waiting} ca chờ</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
