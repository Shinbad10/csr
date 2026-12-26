import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { clearBhxhCache } from "@/lib/bhxh";
import { autoEncryptCoSo, coSoForAdmin, coSoSecretsForWrite } from "@/lib/coso";
import { clearHisDown } from "@/lib/his";

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  const { id } = await params;
  const isAllowed = session && (can(session.user.role, "admin.masterdata") || (can(session.user.role, "admin.users") && session.user.coSoId === id));
  if (!session || !isAllowed) return NextResponse.json({ error: "Không đủ quyền" }, { status: 403 });
  try {
    const body = await request.json();
    const { ten, diaChi, dienThoai, email, website, bhxhMaCSKCB, bhxhHoTenCB, cauHinhTruong } = body;

    // cauHinhTruong là chuỗi JSON object { "<fieldKey>": boolean }
    if (cauHinhTruong !== undefined && cauHinhTruong !== null) {
      try {
        const parsed = JSON.parse(cauHinhTruong);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
      } catch {
        return NextResponse.json({ error: "Cấu hình trường không hợp lệ" }, { status: 400 });
      }
    }

    const data = await getPrisma().coSo.update({
      where: { id },
      data: {
        ten,
        diaChi: diaChi !== undefined ? (diaChi || null) : undefined,
        dienThoai: dienThoai !== undefined ? (String(dienThoai || "").trim() || null) : undefined,
        email: email !== undefined ? (String(email || "").trim() || null) : undefined,
        website: website !== undefined ? (String(website || "").trim() || null) : undefined,
        cauHinhTruong: cauHinhTruong !== undefined ? (cauHinhTruong || null) : undefined,
        bhxhMaCSKCB: bhxhMaCSKCB !== undefined ? (bhxhMaCSKCB?.trim() || null) : undefined,
        bhxhHoTenCB: bhxhHoTenCB !== undefined ? (bhxhHoTenCB?.trim() || null) : undefined,
        // Thông tin kết nối HIS / BHXH lưu dạng mã hoá; mật khẩu để trống = giữ nguyên
        ...coSoSecretsForWrite(body, "update"),
      },
    });
    // Cấu hình Cổng BHXH được cache 10 phút trong bộ nhớ — xoá ngay để lần tra cứu kế tiếp dùng tài khoản mới
    clearBhxhCache(id);
    // Vừa sửa cấu hình kết nối → bỏ trạng thái "HIS đang lỗi" để thống kê thử lại ngay
    clearHisDown(id);
    await audit(session.user.id, "CoSo", id, "sua", { ten, diaChi });
    // Trường để trống (giữ nguyên) mà còn dạng rõ cũ → mã hoá luôn khi lưu
    return NextResponse.json(coSoForAdmin(await autoEncryptCoSo(id, data)));
  } catch (e) {
    // 422 thay vì 500: nginx chặn phản hồi 5xx, người quản trị không đọc được lý do (vd. thiếu khoá mã hoá)
    return NextResponse.json({ error: e instanceof Error ? e.message : "Lỗi" }, { status: 422 });
  }
}

/* KHÔNG xoá dây chuyền dữ liệu bệnh nhân. Trước đây xoá cơ sở = xoá cứng toàn bộ hồ sơ + đợt khám của
   bệnh viện. Giờ: cơ sở đã có đợt khám / hồ sơ thì chỉ KHOÁ (dữ liệu giữ nguyên, mở lại được);
   chỉ cơ sở trống (tạo nhầm) mới được xoá hẳn. */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session || !can(session.user.role, "admin.masterdata")) return NextResponse.json({ error: "Không đủ quyền" }, { status: 403 });
  const { id } = await params;
  const prisma = getPrisma();
  try {
    const [soDot, soHoSo, soNguoi] = await Promise.all([
      prisma.buoiKham.count({ where: { coSoId: id } }),
      prisma.hoSoBenhNhan.count({ where: { coSoId: id } }),
      prisma.nguoiDungCSR.count({ where: { coSoId: id } }),
    ]);
    if (soDot > 0 || soHoSo > 0 || soNguoi > 0) {
      await prisma.coSo.update({ where: { id }, data: { trangThai: "inactive" } });
      await audit(session.user.id, "CoSo", id, "ngung_hoat_dong", { soDot, soHoSo, soNguoi });
      return NextResponse.json({ ok: true, khoa: true, message: "Cơ sở đã có dữ liệu nên chỉ được khoá, không xoá" });
    }
    await prisma.coSo.delete({ where: { id } });
    await audit(session.user.id, "CoSo", id, "xoa", {});
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Lỗi" }, { status: 500 });
  }
}
