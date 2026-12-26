import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import bcrypt from "bcryptjs";
import { HANH_DONG_MOI, HANH_DONG_DOI_EMAIL } from "@/lib/email";

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  const { id } = await params;
  const isSelf = session.user.id === id;
  const isMaster = can(session.user.role, "admin.masterdata");
  const isIT = can(session.user.role, "admin.users");
  if (!isSelf && !isMaster && !isIT) return NextResponse.json({ error: "Không đủ quyền" }, { status: 403 });

  try {
    const targetUser = await getPrisma().nguoiDungCSR.findUnique({ where: { maNV: id } });
    if (!targetUser) return NextResponse.json({ error: "Không tìm thấy người dùng" }, { status: 404 });

    // Kiểm tra quyền theo đơn vị đối với IT
    if (isIT && !isMaster && !isSelf) {
      if (targetUser.vaiTro === "QuanLy" || (targetUser.coSoId && targetUser.coSoId !== session.user.coSoId)) {
        return NextResponse.json({ error: "Bạn chỉ có quyền quản lý tài khoản thuộc đơn vị của mình" }, { status: 403 });
      }
    }

    const b = await request.json();
    const data: Record<string, unknown> = {};
    if (isMaster || isIT) {
      if (b.hoTen) data.hoTen = b.hoTen.trim();
      if (b.vaiTro) {
        if (isIT && !isMaster && b.vaiTro === "QuanLy") {
          return NextResponse.json({ error: "Quản trị viên đơn vị không được gán quyền Quản lý toàn hệ thống" }, { status: 403 });
        }
        data.vaiTro = b.vaiTro;
        data.coSoId = b.vaiTro === "QuanLy" ? null : (isMaster ? b.coSoId || null : session.user.coSoId || null);
      } else if (b.coSoId !== undefined && isMaster) {
        data.coSoId = b.coSoId || null;
      }
      if (b.trangThai) data.trangThai = b.trangThai;
    }

    // Email không có cột riêng: lưu thành một dòng AuditLog "đổi email"; danh sách lấy email của bản ghi mới nhất
    let emailMoi: string | null = null;
    if ((isMaster || isIT) && typeof b.email === "string") {
      const e = b.email.trim().toLowerCase();
      if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
        return NextResponse.json({ error: "Địa chỉ email không hợp lệ" }, { status: 400 });
      const truoc = await getPrisma().auditLog.findFirst({
        where: { bang: "NguoiDungCSR", banGhiId: id, hanhDong: { in: [HANH_DONG_MOI, HANH_DONG_DOI_EMAIL] } },
        orderBy: { thoiDiem: "desc" },
        select: { thayDoi: true },
      });
      let emailCu = "";
      try {
        emailCu = String(JSON.parse(truoc?.thayDoi || "{}").email || "").toLowerCase();
      } catch {}
      if (e !== emailCu) emailMoi = e;
    }
    if (b.matKhau) {
      if (id === "admin") {
        return NextResponse.json({ error: "Tài khoản admin mặc định không thể đổi mật khẩu tại đây" }, { status: 400 });
      }
      if (!isMaster && !isIT && isSelf) {
        if (!b.oldPassword) return NextResponse.json({ error: "Vui lòng nhập mật khẩu hiện tại" }, { status: 400 });
        if (!(await bcrypt.compare(b.oldPassword, targetUser.matKhauHash))) {
          return NextResponse.json({ error: "Mật khẩu hiện tại không đúng" }, { status: 400 });
        }
      }
      data.matKhauHash = await bcrypt.hash(b.matKhau, 10);
    }
    if (Object.keys(data).length === 0 && emailMoi === null) {
      return NextResponse.json({ error: "Không có dữ liệu hợp lệ để cập nhật" }, { status: 400 });
    }
    if (Object.keys(data).length) await getPrisma().nguoiDungCSR.update({ where: { maNV: id }, data });
    if (emailMoi !== null) {
      await getPrisma().auditLog.create({
        data: {
          bang: "NguoiDungCSR",
          banGhiId: id,
          hanhDong: HANH_DONG_DOI_EMAIL,
          nguoiDung: session.user.id,
          thayDoi: JSON.stringify({ email: emailMoi, nguoiDoi: session.user.name || session.user.id }),
        },
      });
    }
    await audit(session.user.id, "NguoiDungCSR", id, "sua", { ...b, matKhau: b.matKhau ? "***" : undefined, oldPassword: b.oldPassword ? "***" : undefined });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Lỗi" }, { status: 500 });
  }
}

// Xoá cứng khỏi hệ thống và cascade xóa các dữ liệu con
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  const isMaster = can(session.user.role, "admin.masterdata");
  const isIT = can(session.user.role, "admin.users");
  if (!isMaster && !isIT) return NextResponse.json({ error: "Không đủ quyền" }, { status: 403 });
  const { id } = await params;
  const prisma = getPrisma();
  try {
    const targetUser = await prisma.nguoiDungCSR.findUnique({ where: { maNV: id } });
    if (!targetUser) return NextResponse.json({ error: "Không tìm thấy tài khoản" }, { status: 404 });

    if (isIT && !isMaster) {
      if (targetUser.vaiTro === "QuanLy" || (targetUser.coSoId && targetUser.coSoId !== session.user.coSoId)) {
        return NextResponse.json({ error: "Bạn chỉ có quyền khoá tài khoản thuộc đơn vị của mình" }, { status: 403 });
      }
    }
    /* KHÔNG BAO GIỜ xoá tài khoản. Trước đây xoá tài khoản kéo theo xoá cứng mọi đợt khám người đó
       tạo + toàn bộ hồ sơ bệnh nhân trong các đợt + nhật ký cuộc gọi (26/12/2026 mất hàng nghìn hồ sơ
       Sóc Trăng khi xoá NV26). Giờ chỉ khoá: không đăng nhập được, dữ liệu giữ nguyên, mở khoá lại được. */
    if (targetUser.maNV === session.user.id)
      return NextResponse.json({ error: "Không thể tự khoá tài khoản đang đăng nhập" }, { status: 400 });
    if (targetUser.trangThai !== "locked") {
      await prisma.nguoiDungCSR.update({ where: { maNV: id }, data: { trangThai: "locked" } });
      await audit(session.user.id, "NguoiDungCSR", id, "ngung_hoat_dong", { trangThai: { cu: targetUser.trangThai, moi: "locked" } });
    }
    return NextResponse.json({ ok: true, trangThai: "locked" });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Lỗi" }, { status: 500 });
  }
}
