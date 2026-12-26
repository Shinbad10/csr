import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions, canAccessCoSo, resolveReadCoSoScope } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { genMaBN, getNextMaSeq } from "@/lib/maBN";
import { audit } from "@/lib/audit";
import { triggerSync } from "@/lib/syncWorker";
import { bhytLevel, bacSiDon } from "@/lib/csr";
import { broadcastEvent } from "@/lib/events";
import { dotBiKhoa, duocSuaSauNgayKham, THONG_BAO_KHOA } from "@/lib/khoaSua";

import { fetchPhaco2LanPatientIds } from "@/lib/his";

import { COSO_AN_TOAN, NGUOI_DUNG_AN_TOAN } from "@/lib/safeSelect";
import { DOT_KHAM_DA_XOA, HOSO_CUA_DOT_CON_HIEU_LUC } from "@/lib/dotKham";
// Quan hệ kèm theo cho danh sách hồ sơ trả về TRÌNH DUYỆT.
// Không dùng `coSo: true` / `tuVanVien: true`: nó gửi cả bhxhPass, hisPass, matKhauHash ra client
// và lặp lại trên từng dòng (danh sách ~160 kB mỗi lần nạp).
const RELATIONS_DANH_SACH = {
  // Chỉ các trường danh sách thật sự hiển thị: trước đây gửi nguyên đợt khám (kèm log đối chiếu HIS)
  // và cấu hình trường của cơ sở, lặp lại trên MỖI dòng hồ sơ.
  buoiKham: {
    select: { id: true, coSoId: true, ngayKham: true, xa: true, diaDiem: true, ghiChu: true, bacSiKham: true, trangThai: true },
  },
  coSo: { select: { id: true, ten: true } },
  tuVanVien: { select: { maNV: true, hoTen: true } },
  nhatKy: {
    select: { id: true, ngay: true, noiDung: true, nguoiGoi: { select: { hoTen: true } } },
    orderBy: { ngay: "desc" as const },
  },
} as const;

export async function GET(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const sp = new URL(request.url).searchParams;
  const scope = await resolveReadCoSoScope(session, sp.get("coSoId"));
  if (!scope.ok) return NextResponse.json({ error: scope.error }, { status: scope.status });
  const coSoId = scope.coSoId;
  const buoiKhamId = sp.get("buoiKhamId") || undefined;
  const trangThai = sp.get("trangThai") || undefined;
  const nhom = sp.get("nhom") || undefined;
  const search = sp.get("search") || "";
  const isPaginated = sp.has("page") || sp.has("pageSize");

  try {
    const where: any = {
      AND: [
        coSoId ? { coSoId } : {},
        buoiKhamId ? { buoiKhamId } : {},
        trangThai ? { trangThai } : {},
        nhom ? { nhom } : {},
        HOSO_CUA_DOT_CON_HIEU_LUC, // bỏ hồ sơ thuộc đợt khám đã xoá mềm
        search
          ? { OR: [{ maBN: { contains: search } }, { hoTen: { contains: search } }, { sdt: { contains: search } }, { cccd: { contains: search } }] }
          : {},
      ],
    };

    // Danh sách là màn hình mở nhiều nhất: không giữ response tới 1,5s chờ HIS. Chưa có cache thì
    // trả ngay (nhãn "Phaco 2 lần" hiện ở lần nạp sau), truy vấn HIS vẫn chạy ngầm và được cache 5 phút.
    const tHis = Date.now();
    let hisMs = 0;
    const phaco2LanIdsPromise = (
      buoiKhamId ? fetchPhaco2LanPatientIds(buoiKhamId, coSoId || undefined, 300) : Promise.resolve(new Set<string>())
    ).then((ids) => {
      hisMs = Date.now() - tHis;
      return ids;
    });
    const tDb = Date.now();

    if (isPaginated) {
      const page = Math.max(1, parseInt(sp.get("page") || "1", 10));
      const pageSize = Math.min(200, Math.max(10, parseInt(sp.get("pageSize") || "50", 10)));
      const prisma = getPrisma();
      const [total, items, phaco2LanIds] = await Promise.all([
        prisma.hoSoBenhNhan.count({ where }),
        prisma.hoSoBenhNhan.findMany({
          where,
          include: RELATIONS_DANH_SACH,
          orderBy: [{ stt: "asc" }, { createdAt: "desc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        phaco2LanIdsPromise,
      ]);
      const mappedItems = items.map((h) => ({
        ...h,
        isPhaco2Lan: phaco2LanIds.has(h.id),
      }));
      return NextResponse.json({
        items: mappedItems,
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize),
      });
    }

    const [data, phaco2LanIds] = await Promise.all([
      getPrisma().hoSoBenhNhan.findMany({
        where,
        include: RELATIONS_DANH_SACH,
        orderBy: [{ stt: "asc" }, { createdAt: "desc" }],
      }),
      phaco2LanIdsPromise,
    ]);
    const mappedData = data.map((h) => ({
      ...h,
      isPhaco2Lan: phaco2LanIds.has(h.id),
    }));
    // Xem trong DevTools → Network → Timing: tách thời gian DB / HIS khỏi thời gian mạng
    return NextResponse.json(mappedData, {
      headers: { "Server-Timing": `db;dur=${Date.now() - tDb}, his;dur=${hisMs}, rows;desc="${data.length}"` },
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Lỗi" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(session.user.role, "hoso.create"))
    return NextResponse.json({ error: "Bạn không có quyền tiếp nhận bệnh nhân" }, { status: 403 });

  const prisma = getPrisma();
  try {
    const b = await request.json();
    if (!b.buoiKhamId || !b.hoTen || !b.gioiTinh)
      return NextResponse.json({ error: "Thiếu thông tin bắt buộc (họ tên, giới tính, buổi khám)" }, { status: 400 });

    // Đợt đã qua ngày: chỉ Quản trị viên được tiếp nhận thêm
    const bkKhoa = await prisma.buoiKham.findUnique({ where: { id: b.buoiKhamId }, select: { ngayKham: true, ngayKetThuc: true, trangThai: true } });
    if (dotBiKhoa(bkKhoa) && !duocSuaSauNgayKham(session.user.role))
      return NextResponse.json({ error: THONG_BAO_KHOA }, { status: 403 });

    // ngày sinh: nhận ISO (ngaySinh) → suy năm; hoặc namSinh nhập tay
    const ngaySinh = b.ngaySinh ? new Date(b.ngaySinh) : null;
    const namSinh = ngaySinh ? ngaySinh.getFullYear() : b.namSinh ? parseInt(b.namSinh) : null;
    if (!namSinh) return NextResponse.json({ error: "Thiếu ngày sinh / năm sinh" }, { status: 400 });

    // BR-06
    if (!b.sdt && !b.sdtNguoiNha)
      return NextResponse.json({ error: "Phải nhập SĐT hoặc SĐT người nhà" }, { status: 400 });

    const buoiKham = await prisma.buoiKham.findUnique({ where: { id: b.buoiKhamId }, include: { coSo: COSO_AN_TOAN } });
    if (!buoiKham || buoiKham.trangThai === DOT_KHAM_DA_XOA)
      return NextResponse.json({ error: "Không tìm thấy buổi khám (có thể đã bị xoá)" }, { status: 404 });
    if (!canAccessCoSo(session, buoiKham.coSoId))
      return NextResponse.json({ error: "Đợt khám thuộc cơ sở khác — không thể tiếp nhận bệnh nhân" }, { status: 403 });

    // Mức hưởng BHYT: ưu tiên giá trị nhập tay, nếu không thì suy từ mã thẻ (ký tự thứ 3)
    const mucHuongRaw = b.mucHuongBHYT ?? bhytLevel(b.bhyt);
    const mucHuongBHYT = Number.isFinite(parseInt(String(mucHuongRaw), 10)) ? parseInt(String(mucHuongRaw), 10) : null;

    // Chống trùng trong cùng buổi khám (Trừ khi người dùng bấm Yes confirm bỏ qua cảnh báo)
    if (!b.boQuaTrung && !b.forceCreate) {
      const dup = await prisma.hoSoBenhNhan.findFirst({
        where: {
          buoiKhamId: b.buoiKhamId,
          OR: [
            ...(b.cccd ? [{ cccd: String(b.cccd).trim() }] : []),
            { hoTen: b.hoTen.trim(), namSinh },
          ],
        },
      });
      if (dup) return NextResponse.json({ error: `Bệnh nhân đã có trong buổi khám (STT ${dup.stt}, ${dup.maBN})`, isDuplicate: true }, { status: 409 });
    }

    // BR-02 STT hiển thị trong đợt khám
    const last = await prisma.hoSoBenhNhan.findFirst({ where: { buoiKhamId: b.buoiKhamId }, orderBy: { stt: "desc" } });
    const stt = (last?.stt ?? 0) + 1;

    // BR-01 mã BN (transaction / retry protection):
    // Mã BN = {CƠ SỞ}-{MMDD}-{số}. Nếu có 2 đợt khám cùng ngày, maSeq phải tính
    // theo tiền tố ngày của cơ sở để tránh trùng khoá maBN.
    let maSeq = await getNextMaSeq(prisma, buoiKham.coSoId, buoiKham.ngayKham);

    let data;
    let attempts = 0;
    while (attempts < 5) {
      const maBN = genMaBN(buoiKham.coSo.id, buoiKham.ngayKham, maSeq);
      try {
        data = await prisma.hoSoBenhNhan.create({
          data: {
            maBN, stt, buoiKhamId: b.buoiKhamId, coSoId: buoiKham.coSoId,
            hoTen: b.hoTen.trim().toUpperCase(), gioiTinh: b.gioiTinh, ngaySinh, namSinh,
            cccd: b.cccd || null, diaChi: b.diaChi || null, sdt: b.sdt || null,
            sdtNguoiNha: b.sdtNguoiNha || null, bhyt: b.bhyt || null,
            mucHuongBHYT, khuPho: b.khuPho || null, xaPhuong: b.xaPhuong || null,
            // Đoàn 1 bác sĩ → gán sẵn; đoàn nhiều bác sĩ → để trống, chọn đúng người lúc khám.
            bacSiChiDinh: bacSiDon(buoiKham.bacSiKham),
            trangThai: "TiepNhan", createdBy: session.user.id,
          },
          include: { buoiKham: true, coSo: COSO_AN_TOAN, tuVanVien: NGUOI_DUNG_AN_TOAN },
        });
        break;
      } catch (e: any) {
        if (e?.code === "P2002" || String(e?.message).includes("maBN") || String(e?.message).includes("Unique constraint")) {
          maSeq++;
          attempts++;
          if (attempts >= 5) throw e;
        } else {
          throw e;
        }
      }
    }

    if (!data) throw new Error("Không thể tạo mã bệnh nhân duy nhất");

    await audit(session.user.id, "HoSoBenhNhan", data.id, "them", { maBN: data.maBN, hoTen: data.hoTen });
    await prisma.syncQueue.create({ data: { hoSoId: data.id } }); // BR-15
    triggerSync(); // đẩy Sheet ngay, không chặn response

    broadcastEvent({
      type: "hoso_change",
      action: "create",
      coSoId: data.coSoId,
      buoiKhamId: data.buoiKhamId,
      hoSoId: data.id,
      data,
    });

    broadcastEvent({
      type: "buoikham_change",
      action: "update",
      coSoId: data.coSoId,
      buoiKhamId: data.buoiKhamId,
    });

    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Lỗi" }, { status: 500 });
  }
}
