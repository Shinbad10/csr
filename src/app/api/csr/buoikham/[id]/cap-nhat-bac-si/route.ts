import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions, canAccessCoSo } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { broadcastEvent } from "@/lib/events";
import { parseDoctorList, phaseOf } from "@/lib/csr";
import { triggerSync } from "@/lib/syncWorker";
import { dotBiKhoa, duocSuaSauNgayKham, THONG_BAO_KHOA } from "@/lib/khoaSua";

export const dynamic = "force-dynamic";

const chuanTen = (v?: string | null) => (v || "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Cập nhật "Bác sĩ khám / cho chỉ định" của các ca ĐÃ KHÁM trong đợt theo bác sĩ được set ở đoàn khám.
 * - Đoàn 1 bác sĩ: mọi ca đã khám có bác sĩ khác / trống → bác sĩ đó.
 * - Đoàn nhiều bác sĩ: chỉ sửa ca trống hoặc bác sĩ không thuộc đoàn → bác sĩ đầu tiên của đoàn
 *   (ca đã chọn đúng một bác sĩ trong đoàn giữ nguyên).
 * GET = xem trước số ca sẽ đổi; POST = cập nhật.
 */
async function chuanBi(id: string) {
  const prisma = getPrisma();
  const bk = await prisma.buoiKham.findUnique({ where: { id }, select: { id: true, coSoId: true, bacSiKham: true, ngayKham: true, ngayKetThuc: true, trangThai: true } });
  if (!bk) return { bk: null, doan: [] as string[], canDoi: [] as { id: string; bacSiChiDinh: string | null }[], bacSiMoi: null as string | null };
  const doan = parseDoctorList(bk.bacSiKham);
  const bacSiMoi = doan[0] || null;
  const daKham = await prisma.hoSoBenhNhan.findMany({
    where: { buoiKhamId: id, trangThai: { not: "TiepNhan" } },
    select: { id: true, bacSiChiDinh: true },
  });
  const tapDoan = new Set(doan.map(chuanTen));
  const canDoi = bacSiMoi
    ? daKham.filter((h) => (doan.length === 1 ? chuanTen(h.bacSiChiDinh) !== chuanTen(bacSiMoi) : !tapDoan.has(chuanTen(h.bacSiChiDinh))))
    : [];
  return { bk, doan, canDoi, bacSiMoi };
}

async function kiemTraQuyen(id: string) {
  const session = await getServerSession(authOptions);
  if (!session) return { loi: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!can(session.user.role, "buoikham.manage") && !can(session.user.role, "hoso.clinical"))
    return { loi: NextResponse.json({ error: "Bạn không có quyền cập nhật bác sĩ khám" }, { status: 403 }) };
  const data = await chuanBi(id);
  if (!data.bk) return { loi: NextResponse.json({ error: "Không tìm thấy đợt khám" }, { status: 404 }) };
  if (!canAccessCoSo(session, data.bk.coSoId))
    return { loi: NextResponse.json({ error: "Đợt khám thuộc cơ sở khác" }, { status: 403 }) };
  return { session, data };
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await kiemTraQuyen(id);
  if (r.loi) return r.loi;
  const { doan, canDoi, bacSiMoi } = r.data;
  return NextResponse.json({ doan, bacSiMoi, soCa: canDoi.length, soTrong: canDoi.filter((h) => !chuanTen(h.bacSiChiDinh)).length });
}

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await kiemTraQuyen(id);
  if (r.loi) return r.loi;
  const { session, data } = r;
  const { bk, doan, canDoi, bacSiMoi } = data;
  if (!bk) return NextResponse.json({ error: "Không tìm thấy đợt khám" }, { status: 404 });
  // Chỉ cập nhật khi đợt CHƯA kết thúc (hôm nay hoặc sắp diễn ra)
  if (phaseOf(bk.ngayKham, bk.ngayKetThuc).key === "DaKetThuc")
    return NextResponse.json({ error: "Đợt khám đã kết thúc — không cập nhật bác sĩ khám hàng loạt được nữa" }, { status: 403 });
  if (dotBiKhoa(bk) && !duocSuaSauNgayKham(session.user.role))
    return NextResponse.json({ error: THONG_BAO_KHOA }, { status: 403 });
  if (!bacSiMoi || doan.length === 0)
    return NextResponse.json({ error: "Đợt khám chưa có bác sĩ phụ trách — vào Chỉnh sửa đợt khám để chọn bác sĩ trước" }, { status: 400 });
  if (canDoi.length === 0) return NextResponse.json({ success: true, updatedCount: 0, bacSiMoi });

  const prisma = getPrisma();
  const ids = canDoi.map((h) => h.id);
  const result = await prisma.hoSoBenhNhan.updateMany({
    where: { id: { in: ids } },
    data: { bacSiChiDinh: bacSiMoi, updatedAt: new Date(), updatedBy: session.user.name || session.user.id },
  });
  await prisma.syncQueue.createMany({ data: ids.map((hoSoId) => ({ hoSoId })) }).catch(() => {});
  triggerSync();
  await audit(session.user.id, "BuoiKham", id, "sua", {
    capNhatBacSiKham: { bacSiMoi, soCa: result.count, truoc: canDoi.map((h) => ({ id: h.id, bacSi: h.bacSiChiDinh })) },
  }).catch(() => {});
  broadcastEvent({ type: "hoso_change", action: "update", coSoId: bk.coSoId, buoiKhamId: id });
  broadcastEvent({ type: "buoikham_change", action: "update", coSoId: bk.coSoId, buoiKhamId: id });

  return NextResponse.json({ success: true, updatedCount: result.count, bacSiMoi });
}
