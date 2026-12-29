"use client";

import React, { useEffect, useState } from "react";
import { Loader2, Scissors, AlertTriangle, Unlink } from "lucide-react";
import { tenKhopHis } from "@/lib/his-ten";

export interface LanMoHis { gioMo: string; phongMo: string | null; khoa: string | null; phauThuat: string | null; mat: string | null; chanDoan: string | null }
interface BenhNhanHis { hoTen: string; namSinh: string | null; cccd: string | null; sdt: string | null }

/** "2026-12-23 11:51" → "23/12/2026 11:51" */
const fmtGioHis = (g: string) => `${g.slice(8, 10)}/${g.slice(5, 7)}/${g.slice(0, 4)}${g.length > 10 ? ` ${g.slice(11, 16)}` : ""}`;

/**
 * Lịch sử mổ đọc trực tiếp từ sổ phòng mổ HIS — mọi lần mổ (mắt 1, mắt 2, mổ trước đợt khám),
 * kèm danh tính BN trên HIS để người dùng tự kiểm "mã HIS này có đúng người không".
 */
export default function LichSuMoHis({
  hoSoId,
  csr,
  onHuyLienKet,
  className = "",
}: {
  hoSoId: string;
  /** Danh tính hồ sơ CSR để so với BN trên HIS (cảnh báo khi lệch tên / năm sinh / CCCD). */
  csr?: { hoTen?: string | null; namSinh?: number | string | null; cccd?: string | null };
  /** Có truyền thì hiện nút "Hủy liên kết HIS" (đã kiểm quyền ở trang gọi). */
  onHuyLienKet?: () => void;
  className?: string;
}) {
  const [state, setState] = useState<{ loading: boolean; error?: string; lanMo: LanMoHis[]; ngayKham?: string | null; benhNhan?: BenhNhanHis | null; maHIS?: string | null }>({ loading: true, lanMo: [] });
  useEffect(() => {
    let active = true;
    fetch(`/api/csr/hoso/${hoSoId}/lich-su-mo`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!active) return;
        if (!r.ok) setState({ loading: false, lanMo: [], error: j.error || "Không đọc được lịch sử mổ" });
        else setState({ loading: false, lanMo: j.lanMo || [], ngayKham: j.ngayKham, benhNhan: j.benhNhan ?? null, maHIS: j.maHIS ?? null });
      })
      .catch(() => active && setState({ loading: false, lanMo: [], error: "Mất kết nối máy chủ" }));
    return () => { active = false; };
  }, [hoSoId]);

  const { loading, error, lanMo, ngayKham, benhNhan, maHIS } = state;

  // So danh tính CSR ↔ HIS
  const lech: string[] = [];
  if (csr && benhNhan) {
    if (csr.hoTen && benhNhan.hoTen && !tenKhopHis(csr.hoTen, benhNhan.hoTen)) lech.push("họ tên");
    const nsCsr = csr.namSinh != null ? String(csr.namSinh).slice(0, 4) : "";
    const nsHis = (benhNhan.namSinh || "").slice(0, 4);
    if (nsCsr && nsHis && nsCsr !== nsHis) lech.push("năm sinh");
    if (csr.cccd && benhNhan.cccd && csr.cccd !== benhNhan.cccd) lech.push("CCCD");
  }

  return (
    <section className={`bg-[var(--surface)] border border-[var(--line)] rounded-[var(--r-lg)] shadow-[var(--shadow-xs)] overflow-hidden ${className}`}>
      <header className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-[var(--line-soft)] bg-[var(--surface-soft)]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-6 h-6 rounded-md bg-[var(--navy-soft)] text-[var(--navy)] flex items-center justify-center shrink-0">
            <Scissors className="w-3.5 h-3.5" />
          </span>
          <h3 className="text-[13px] font-bold text-[var(--ink)] truncate">Lịch sử mổ (sổ phòng mổ HIS)</h3>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {!loading && !error && (
            <span className="font-mono text-[11px] font-bold px-1.5 py-px rounded-md bg-[var(--line-soft)] text-[var(--ink-soft)] tabular-nums">{lanMo.length} lần mổ</span>
          )}
          {onHuyLienKet && (
            <button
              type="button"
              onClick={onHuyLienKet}
              title="Mã HIS này không phải của bệnh nhân — gỡ ra và chặn ghép lại"
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11.5px] font-semibold border border-[var(--rose)]/30 text-[var(--rose)] bg-[var(--surface)] hover:bg-[var(--rose)]/5"
            >
              <Unlink className="w-3 h-3" /> Hủy liên kết HIS
            </button>
          )}
        </div>
      </header>

      {benhNhan && (
        <div className={`px-3.5 py-2 border-b border-[var(--line-soft)] text-[12px] ${lech.length ? "bg-[var(--amber)]/10" : ""}`}>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-[var(--mute)]">BN trên HIS{maHIS ? <> <span className="font-mono">{maHIS}</span></> : null}:</span>
            <span className="font-semibold text-[var(--ink)]">{benhNhan.hoTen || "—"}</span>
            {benhNhan.namSinh && <span className="font-mono text-[var(--ink-soft)]">{benhNhan.namSinh}</span>}
            {benhNhan.cccd && <span className="font-mono text-[var(--ink-soft)]">CCCD {benhNhan.cccd}</span>}
          </div>
          {lech.length > 0 && (
            <div className="mt-1 flex items-start gap-1.5 text-[11.5px] font-semibold text-[var(--amber)]">
              <AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" />
              <span>
                Lệch {lech.join(", ")} với hồ sơ CSR ({csr?.hoTen || "—"}) — có thể đã ghép nhầm người. Kiểm tra lại; nếu sai, bấm “Hủy liên kết HIS”.
              </span>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="px-3.5 py-3 text-[12px] text-[var(--mute)] inline-flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Đang đọc sổ phòng mổ HIS…
        </div>
      ) : error ? (
        <div className="px-3.5 py-3 text-[12px] text-[var(--rose)]">{error}</div>
      ) : lanMo.length === 0 ? (
        <div className="px-3.5 py-3 text-[12px] text-[var(--mute)]">HIS chưa ghi nhận lần mổ nào trong sổ phòng mổ.</div>
      ) : (
        <ol className="divide-y divide-[var(--line-soft)]">
          {lanMo.map((l, i) => {
            const truoc = Boolean(ngayKham && l.gioMo.slice(0, 10) < ngayKham);
            return (
              <li key={l.gioMo} className="px-3.5 py-2 grid grid-cols-[auto_1fr] gap-x-3 items-start">
                <span className="mt-0.5 font-mono text-[11px] font-bold w-6 h-6 rounded-full bg-[var(--navy-50)] text-[var(--navy)] flex items-center justify-center tabular-nums">{i + 1}</span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]">
                    <span className="font-mono font-semibold text-[var(--ink)] tabular-nums">{fmtGioHis(l.gioMo)}</span>
                    {l.mat && <span className="px-1.5 py-px rounded-md text-[11px] font-semibold bg-[var(--teal-soft)] text-[var(--teal-deep)]">{l.mat}</span>}
                    <span className={`px-1.5 py-px rounded-md text-[11px] font-semibold ${truoc ? "bg-[var(--violet-soft)] text-[var(--violet)]" : "bg-[var(--navy-50)] text-[var(--navy)]"}`}>
                      {truoc ? "Trước đợt khám" : "Sau đợt khám"}
                    </span>
                    {(l.phongMo || l.khoa) && <span className="text-[11px] text-[var(--mute)]">{[l.phongMo, l.khoa].filter(Boolean).join(" · ")}</span>}
                  </div>
                  {l.phauThuat && <div className="mt-0.5 text-[12px] text-[var(--ink-soft)]">{l.phauThuat}</div>}
                  {l.chanDoan && <div className="mt-0.5 text-[11.5px] text-[var(--mute)]">{l.chanDoan}</div>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
