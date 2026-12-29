import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions, canAccessCoSo } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { canAny } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { boKhoiHis, ghiChanHis, clearPhacoCache } from "@/lib/his";
import { boXacNhanMo, parseDiag } from "@/lib/csr";
import { broadcastEvent } from "@/lib/events";

/**
 * Hủy liên kết HIS của MỘT hồ sơ khi ghép nhầm người (vd. ca mổ của "Trần Thị Thự" gắn vào hồ sơ "Trần Thị Thu").
 * - Xoá mã HIS, ngày đến / ngày mổ / thực thu / trạng thái điều trị do HIS ghi, khối ghi chú [HIS], dòng xác nhận đã mổ.
 * - Đánh dấu "[✗ Không phải BN HIS]: <mã>" để các lần đối chiếu sau KHÔNG ghép lại mã đó.
 * - CCCD của hồ sơ trùng CCCD của hồ sơ khác đang giữ đúng mã HIS này → CCCD đã bị chép nhầm từ HIS, xoá luôn
 *   (để lại thì lần đối chiếu sau vẫn "Khớp CCCD").
 * - Trạng thái hồ sơ đang do HIS đẩy lên (Đã mổ / Đã mổ trước / Đã đến viện) → trả về theo nhóm / hướng xử trí.
 */
const TRANG_THAI_DO_HIS = new Set(["DaMoHauPhau", "DaMoTruocDay", "DaDonVien"]);

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canAny(session.user.role, ["hoso.clinical", "hoso.treatment", "hoso.followup"]))
    return NextResponse.json({ error: "Bạn không có quyền hủy liên kết HIS" }, { status: 403 });

  const { id } = await params;
  const prisma = getPrisma();
  const h = await prisma.hoSoBenhNhan.findUnique({ where: { id } });
  if (!h) return NextResponse.json({ error: "Không tìm thấy hồ sơ" }, { status: 404 });
  if (!canAccessCoSo(session, h.coSoId))
    return NextResponse.json({ error: "Hồ sơ thuộc cơ sở khác — bạn không có quyền truy cập" }, { status: 403 });
  if (!h.maBNHIS) return NextResponse.json({ error: "Hồ sơ chưa liên kết HIS" }, { status: 400 });

  const ma = h.maBNHIS.trim();
  const chuThat = h.cccd
    ? await prisma.hoSoBenhNhan.findFirst({
        where: { coSoId: h.coSoId, id: { not: id }, cccd: h.cccd, maBNHIS: ma },
        select: { maBN: true, hoTen: true },
      })
    : null;

  let trangThai = h.trangThai;
  if (TRANG_THAI_DO_HIS.has(h.trangThai)) {
    const hxt = (h.huongXuTri || h.khuyenNghi || "").trim();
    trangThai =
      h.nhom === "A" ? "NhomA"
      : h.nhom === "B" ? "NhomB"
      : h.nhom === "TheoDoi" || hxt === "Theo dõi" ? "TheoDoi"
      : hxt === "Phẫu thuật" ? "CoChiDinhMo"
      : parseDiag(h.chanDoan).length || (h.benhLy || "").trim() ? "DaKham"
      : "TiepNhan";
  }

  const data = {
    maBNHIS: null,
    daDon: false,
    ngayDenBV: null,
    ngayMoThucTe: null,
    soTienThucThu: null,
    trangThaiDieuTri: null,
    followUpStatus: null,
    trangThai,
    ghiChuMat2: ghiChanHis(boXacNhanMo(boKhoiHis(h.ghiChuMat2)), ma).slice(0, 980),
    ...(chuThat ? { cccd: null } : {}),
  };
  await prisma.hoSoBenhNhan.update({ where: { id }, data });

  const cuMoi: Record<string, { cu: unknown; moi: unknown }> = {};
  for (const [k, moi] of Object.entries(data)) {
    const cu = (h as Record<string, unknown>)[k];
    const cuS = cu instanceof Date ? cu.toISOString() : cu ?? null;
    if (String(cuS ?? "") !== String(moi ?? "")) cuMoi[k] = { cu: cuS, moi };
  }
  await audit(session.user.id, "HoSoBenhNhan", id, "sua", {
    _cuMoi: cuMoi,
    _lyDo: `Hủy liên kết HIS ${ma}${chuThat ? ` — CCCD thuộc hồ sơ ${chuThat.maBN} ${chuThat.hoTen}` : ""}`,
  });

  clearPhacoCache(h.coSoId);
  broadcastEvent({ type: "hoso_change", action: "update", coSoId: h.coSoId, buoiKhamId: h.buoiKhamId });
  broadcastEvent({ type: "buoikham_change", action: "update", coSoId: h.coSoId, buoiKhamId: h.buoiKhamId });

  return NextResponse.json({
    success: true,
    maHIS: ma,
    daXoaCccd: Boolean(chuThat),
    chuThat,
    message: `Đã hủy liên kết HIS ${ma}${chuThat ? `; xoá CCCD chép nhầm (thuộc ${chuThat.hoTen} · ${chuThat.maBN})` : ""}. Lần đối chiếu sau sẽ không ghép lại mã này.`,
  });
}
