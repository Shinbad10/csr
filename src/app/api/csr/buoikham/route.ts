import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions, canAccessCoSo, resolveReadCoSoScope } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { yymmdd } from "@/lib/maBN";
import { can } from "@/lib/permissions";
import { broadcastEvent } from "@/lib/events";

import { classifyCSRNhom, classifyCSRFunnel, checkSurgeryTiming, laCanXacNhanMo, laChoMo } from "@/lib/csr";
import { fetchPhaco2LanPatientIds } from "@/lib/his";
/** Chờ HIS tính Mắt 2 tối đa bấy nhiêu khi chưa có bộ nhớ tạm (vừa đối chiếu xong luôn là lần tải lạnh) — 1,5s cũ làm cột Mắt 2 trống. */
const PHACO_CHO_MS = 10_000;
import { latestDoiChieuMap } from "@/lib/hisReconcile";

import { COSO_AN_TOAN } from "@/lib/safeSelect";
import { DOT_CON_HIEU_LUC } from "@/lib/dotKham";
import { loiNgayKetThuc } from "@/lib/khoaSua";
export async function GET(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const scope = await resolveReadCoSoScope(session, new URL(request.url).searchParams.get("coSoId"));
  if (!scope.ok) return NextResponse.json({ error: scope.error }, { status: scope.status });
  const coSoId = scope.coSoId;
  try {
    const prisma = getPrisma();
    const whereCoSo = coSoId ? { coSoId } : undefined;

    // Tối ưu tốc độ nạp: Dùng aggregation ở cấp DB thay vì tải toàn bộ hàng ngàn dòng hồ sơ về bộ nhớ Node.js
    const [buoiKhams, hoSoGroups, daMoGroups, doctorsFallback, phaco2Ids, hisRows] = await Promise.all([
      prisma.buoiKham.findMany({
        where: { ...(whereCoSo || {}), ...DOT_CON_HIEU_LUC }, // đợt đã xoá mềm không hiện
        include: {
          coSo: COSO_AN_TOAN, // không gửi thông tin kết nối HIS/BHXH ra trình duyệt
          _count: { select: { hoSo: true } },
        },
        orderBy: [{ createdAt: "desc" }, { ngayKham: "desc" }],
      }),
      prisma.hoSoBenhNhan.groupBy({
        by: [
          "buoiKhamId",
          "nhom",
          "trangThai",
          "xacNhanDieuTri",
          "chanDoanMP",
          "chanDoanMT",
          "chanDoan",
          "chanDoanKhacMP",
          "chanDoanKhacMT",
          "chanDoanKhac",
          "benhLy",
          "khuyenNghi",
          "huongXuTri",
        ],
        _count: { _all: true },
        where: whereCoSo,
      }),
      prisma.hoSoBenhNhan.findMany({
        where: {
          ...(coSoId ? { coSoId } : {}),
          OR: [
            { ngayMoThucTe: { not: null } },
            { trangThaiDieuTri: "Đã mổ" },
            { trangThaiDieuTri: "Đã mổ trước đây" },
            { trangThai: "DaMoHauPhau" },
            { trangThai: "DaMoTruocDay" },
          ],
        },
        select: {
          id: true,
          buoiKhamId: true,
          ngayMoThucTe: true,
          trangThai: true,
          trangThaiDieuTri: true,
          cccd: true,
          maBNHIS: true,
          ghiChuMat2: true,
          hoTen: true,
          buoiKham: { select: { ngayKham: true } },
        },
      }),
      prisma.hoSoBenhNhan.findMany({
        where: {
          ...(coSoId ? { coSoId } : {}),
          bacSiChiDinh: { not: null },
          buoiKham: { bacSiKham: null },
        },
        select: { buoiKhamId: true, bacSiChiDinh: true },
        distinct: ["buoiKhamId"],
      }),
      fetchPhaco2LanPatientIds(undefined, coSoId || undefined, PHACO_CHO_MS).catch(() => new Set<string>()),
      // Hồ sơ đã khớp HIS (có mã HIS) — đếm khớp / cần xác nhận / chờ mổ theo HIỆN TRẠNG, cùng nguồn cột Tiến độ mổ
      prisma.hoSoBenhNhan.findMany({
        where: { ...(coSoId ? { coSoId } : {}), maBNHIS: { not: null } },
        select: {
          buoiKhamId: true,
          nhom: true,
          trangThai: true,
          xacNhanDieuTri: true,
          chanDoanMP: true,
          chanDoanMT: true,
          chanDoan: true,
          chanDoanKhacMP: true,
          chanDoanKhacMT: true,
          chanDoanKhac: true,
          benhLy: true,
          khuyenNghi: true,
          huongXuTri: true,
          daDon: true,
          ngayDenBV: true,
          ngayMoThucTe: true,
          trangThaiDieuTri: true,
          cccd: true,
          maBNHIS: true,
          ghiChuMat2: true,
          hoTen: true,
          buoiKham: { select: { ngayKham: true } },
        },
      }),
    ]);

    const doiChieuMap = await latestDoiChieuMap(buoiKhams.map((b) => b.id)).catch(() => new Map());

    const daMoMap = new Map<string, number>();
    const daMoTruocMap = new Map<string, number>();
    const mat2Map = new Map<string, number>();
    for (const r of daMoGroups) {
      if (!r.buoiKhamId) continue;
      // Mắt 2: cùng quy tắc với báo cáo — ca Phaco 2 lần phải là ca đã mổ hợp lệ của đợt
      if (classifyCSRFunnel(r, phaco2Ids.has(r.id)).isMat2) mat2Map.set(r.buoiKhamId, (mat2Map.get(r.buoiKhamId) || 0) + 1);
      const timing = checkSurgeryTiming(r);
      if (timing.isDaMo) {
        daMoMap.set(r.buoiKhamId, (daMoMap.get(r.buoiKhamId) || 0) + 1);
      } else if (timing.isDaMoTruoc) {
        daMoTruocMap.set(r.buoiKhamId, (daMoTruocMap.get(r.buoiKhamId) || 0) + 1);
      }
    }

    const hisMap = new Map<string, { khop: number; canXacNhan: number; choMo: number }>();
    for (const r of hisRows) {
      if (!r.buoiKhamId) continue;
      const c = classifyCSRNhom(r);
      if (!c.hasPathology) continue; // đối chiếu HIS tra mọi BN có bệnh lý (cùng phạm vi hisReconcile)
      const m = hisMap.get(r.buoiKhamId) || { khop: 0, canXacNhan: 0, choMo: 0 };
      m.khop++;
      if (laCanXacNhanMo(r)) m.canXacNhan++;
      else if (laChoMo(r)) m.choMo++;
      hisMap.set(r.buoiKhamId, m);
    }
    // Ca đã mổ được ghi tay (chưa có mã HIS) vẫn là ca có kết quả — tính vào "khớp" để khớp = mổ + cần XN + chờ + trước + chưa mổ
    for (const r of daMoGroups) {
      if (!r.buoiKhamId || r.maBNHIS || !checkSurgeryTiming(r).isDaMo) continue;
      const m = hisMap.get(r.buoiKhamId) || { khop: 0, canXacNhan: 0, choMo: 0 };
      m.khop++;
      hisMap.set(r.buoiKhamId, m);
    }

    const docMap = new Map<string, string>();
    for (const d of doctorsFallback) {
      if (d.buoiKhamId && d.bacSiChiDinh && !docMap.has(d.buoiKhamId)) {
        docMap.set(d.buoiKhamId, d.bacSiChiDinh);
      }
    }

    const statsMap = new Map<string, { nhomA: number; nhomB: number }>();
    for (const g of hoSoGroups) {
      if (!g.buoiKhamId) continue;
      let curr = statsMap.get(g.buoiKhamId);
      if (!curr) {
        curr = { nhomA: 0, nhomB: 0 };
        statsMap.set(g.buoiKhamId, curr);
      }
      const { isNhomA, isNhomB } = classifyCSRNhom(g);
      if (isNhomA) curr.nhomA += g._count._all;
      else if (isNhomB) curr.nhomB += g._count._all;
    }

    const result = buoiKhams.map((bk) => {
      const st = statsMap.get(bk.id) || { nhomA: 0, nhomB: 0 };
      const daMo = daMoMap.get(bk.id) || 0;
      const daMoTruoc = daMoTruocMap.get(bk.id) || 0;
      const chuaMo = Math.max(0, st.nhomA - daMo);
      const phaco2Lan = mat2Map.get(bk.id) || 0;
      const bacSiKham = bk.bacSiKham || docMap.get(bk.id) || null;
      return {
        ...bk,
        bacSiKham,
        lastDoiChieu: doiChieuMap.get(bk.id) ?? null,
        stats: {
          nhomA: st.nhomA,
          nhomB: st.nhomB,
          daMo,
          daMoTruoc,
          chuaMo,
          phaco2Lan,
          canXacNhan: hisMap.get(bk.id)?.canXacNhan || 0,
          choMoHis: hisMap.get(bk.id)?.choMo || 0,
          khopHis: hisMap.get(bk.id)?.khop || 0,
        },
      };
    });

    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Lỗi" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(session.user.role, "buoikham.manage"))
    return NextResponse.json({ error: "Bạn không có quyền tạo buổi khám" }, { status: 403 });

  try {
    const { coSoId, ngayKham, ngayKetThuc, xa, diaDiem, bacSiKham, ghiChu } = await request.json();
    if (!coSoId || !ngayKham || !xa || !diaDiem)
      return NextResponse.json({ error: "Thiếu thông tin bắt buộc (cơ sở, ngày, xã, địa điểm)" }, { status: 400 });
    // Ngày kết thúc mặc định = ngày khám (đợt một ngày); điểm khám nhiều ngày chọn ngày cuối
    const ketThuc = ngayKetThuc || ngayKham;
    const loiKetThuc = loiNgayKetThuc(ngayKham, ketThuc);
    if (loiKetThuc) return NextResponse.json({ error: loiKetThuc }, { status: 400 });
    if (!String(bacSiKham || "").split(/[,;\n]+/).some((x: string) => x.trim()))
      return NextResponse.json({ error: "Vui lòng chọn ít nhất một bác sĩ khám cho đợt" }, { status: 400 });
    if (!canAccessCoSo(session, coSoId))
      return NextResponse.json({ error: "Bạn chỉ được tạo đợt khám cho cơ sở của mình" }, { status: 403 });

    const dateStr = yymmdd(new Date(ngayKham)); // YYMMDD theo giờ địa phương
    const prefix = `ĐK-${dateStr}-`;
    const lastBk = await getPrisma().buoiKham.findFirst({
      where: { id: { startsWith: prefix } },
      orderBy: { id: "desc" },
      select: { id: true },
    });
    const maxBkSeq = lastBk?.id ? parseInt(lastBk.id.slice(prefix.length), 10) || 0 : 0;
    const id = `${prefix}${String(maxBkSeq + 1).padStart(2, "0")}`;


    const trimmedBacSi = bacSiKham?.trim() || null;
    if (trimmedBacSi) {
      const docNames = trimmedBacSi.split(/[,;\n]+/).map((s: string) => s.trim()).filter(Boolean);
      for (const docName of docNames) {
        const existingUser = await getPrisma().nguoiDungCSR.findFirst({
          where: { hoTen: { equals: docName } },
        });
        if (!existingUser) {
          const cleanName = docName.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
          const rand = Math.random().toString(36).slice(2, 6);
          const maNV = `BS-${Date.now().toString().slice(-6)}-${rand}`.toUpperCase();
          const tenDangNhap = `bs_${cleanName || "user"}_${rand}`.slice(0, 50);
          await getPrisma().nguoiDungCSR.create({
            data: {
              maNV,
              maHIS: null, // Để trống mã HIS theo yêu cầu, chờ đồng bộ sau
              hoTen: docName,
              vaiTro: "BacSi",
              coSoId,
              tenDangNhap,
              matKhauHash: "CSR_LOCAL_CREATED",
              trangThai: "active",
            },
          }).catch((err) => console.error("Auto create doctor error:", err));
        }
      }
    }

    const data = await getPrisma().buoiKham.create({
      data: { id, coSoId, ngayKham: new Date(ngayKham), ngayKetThuc: new Date(ketThuc), xa, diaDiem, bacSiKham: trimmedBacSi, ghiChu: ghiChu || null, nguoiTao: session.user.id },
      include: { coSo: COSO_AN_TOAN, _count: { select: { hoSo: true } } },
    });

    broadcastEvent({
      type: "buoikham_change",
      action: "create",
      coSoId: data.coSoId,
      buoiKhamId: data.id,
      data,
    });

    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Lỗi" }, { status: 500 });
  }
}
