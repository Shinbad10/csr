import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions, resolveReadCoSoScope } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { classifyCSRFunnel, tenTuVanVien, TVV_TRONG } from "@/lib/csr";
import { fetchPhaco2LanPatientIds, fetchCaMoTheoNgayMo } from "@/lib/his";

import { DOT_CON_HIEU_LUC } from "@/lib/dotKham";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const sp = new URL(request.url).searchParams;
  const scope = await resolveReadCoSoScope(session, sp.get("coSoId"));
  if (!scope.ok) return NextResponse.json({ error: scope.error }, { status: scope.status });
  const coSoId = scope.coSoId;
  const fromDate = sp.get("from");
  const toDate = sp.get("to");
  const type = sp.get("type") || "kpi_tong";
  const val = sp.get("val") || "";
  const buoiKhamId = sp.get("buoiKhamId");

  const prisma = getPrisma();
  try {
    const baseWhere: any = {};
    if (coSoId) baseWhere.coSoId = coSoId;
    if (buoiKhamId) baseWhere.buoiKhamId = buoiKhamId;

    // Bỏ hồ sơ thuộc đợt khám đã xoá mềm
    baseWhere.buoiKham = { ...DOT_CON_HIEU_LUC };
    if (fromDate || toDate) {
      baseWhere.buoiKham = {
        ...DOT_CON_HIEU_LUC,
        ngayKham: {
          ...(fromDate ? { gte: new Date(fromDate) } : {}),
          ...(toDate ? { lte: new Date(`${toDate}T23:59:59.999Z`) } : {}),
        },
      };
    }

    /* "Số ca mổ" = ca Phaco + Mộng có NGÀY MỔ trong kỳ (HIS), như báo cáo Excel — gồm cả BN khám kỳ
       trước. Nên lấy đúng các hồ sơ HIS trả về, không lọc theo ngày khám. */
    let caMoIds: string[] | null = null;
    let caMoList: { hoSoId: string; ngay: string; loai: string }[] = [];
    if (type === "funnel_caMo" && !buoiKhamId) {
      const caMo = await fetchCaMoTheoNgayMo(coSoId || undefined, fromDate || "", toDate || "", 15_000).catch(() => null);
      if (caMo?.daTai) {
        caMoIds = caMo.hoSoIds;
        caMoList = caMo.caList;
      }
    }

    const chonCot = {
        id: true,
        maBN: true,
        maBNHIS: true,
        stt: true,
        hoTen: true,
        gioiTinh: true,
        ngaySinh: true,
        namSinh: true,
        cccd: true,
        diaChi: true,
        sdt: true,
        sdtNguoiNha: true,
        mucHuongBHYT: true,
        khuPho: true,
        xaPhuong: true,
        thiLucMP: true,
        thiLucMT: true,
        matKham: true,
        chanDoanMP: true,
        chanDoanKhacMP: true,
        chanDoanMT: true,
        chanDoanKhacMT: true,
        chanDoan: true,
        chanDoanKhac: true,
        khuyenNghi: true,
        benhLy: true,
        loaiBenhLy: true,
        loaiBenhLyKhac: true,
        huongXuTri: true,
        bacSiChiDinh: true,
        nhanVienTuVan: true,
        tuVanVien: { select: { hoTen: true } },
        xacNhanDieuTri: true,
        lyDoKhongDieuTri: true,
        diemKham: true,
        bhyt: true,
        soTienBao: true,
        ngayDieuTri: true,
        diemDon: true,
        gioDon: true,
        nhom: true,
        ghiChuTuVan: true,
        followUpStatus: true,
        daDon: true,
        ngayDenBV: true,
        ngayMoThucTe: true,
        soTienThucThu: true,
        trangThaiDieuTri: true,
        ngayTaiKham: true,
        ghiChuMat2: true,
        trangThai: true,
        createdAt: true,
        buoiKhamId: true,
        buoiKham: {
          select: {
            id: true,
            ngayKham: true,
            xa: true,
            diaDiem: true,
            bacSiKham: true,
          },
        },
      } as const;
    const thuTu = [{ stt: "asc" as const }, { createdAt: "desc" as const }];
    let allHoSos;
    if (caMoIds) {
      // Chia lô — SQL Server giới hạn 2100 tham số mỗi truy vấn
      allHoSos = [];
      for (let i = 0; i < caMoIds.length; i += 1000) {
        allHoSos.push(
          ...(await prisma.hoSoBenhNhan.findMany({
            where: { id: { in: caMoIds.slice(i, i + 1000) }, ...(coSoId ? { coSoId } : {}) },
            select: chonCot,
            orderBy: thuTu,
          }))
        );
      }
    } else {
      allHoSos = await prisma.hoSoBenhNhan.findMany({ where: baseWhere, select: chonCot, orderBy: thuTu });
    }

    const currentYear = new Date().getFullYear();

    /* Danh sách BN mổ Phaco 2 lần (Mắt 2) nằm bên HIS, không có trong CSDL CSR —
       phải nạp trước vì hàm lọc bên dưới chạy đồng bộ. */
    let phaco2Ids: Set<string> | null = null;
    if (type === "session_phaco2" || type === "kpi_phaco2" || type === "funnel_mat2") {
      try {
        phaco2Ids = await fetchPhaco2LanPatientIds(
          type === "session_phaco2" ? val || undefined : undefined,
          coSoId || undefined
        );
      } catch {
        phaco2Ids = new Set();
      }
    }

    const filtered = allHoSos.filter((h) => {
      const { isNhomA, isNhomB, isDaMo, isDenKhongMo, isChiDinh, isDuKien, isDaLen, isMat2 } =
        classifyCSRFunnel(h, Boolean(phaco2Ids?.has(h.id)));

      const hasBhyt = Boolean(h.bhyt && h.bhyt.trim().length >= 8);

      let mh = h.mucHuongBHYT;
      if (mh == null && h.bhyt) {
        const num = parseInt(h.bhyt.replace(/\D/g, "").slice(0, 1), 10);
        if (num === 1 || num === 2) mh = 100;
        else if (num === 3) mh = 95;
        else if (num > 0) mh = 80;
      }

      let hasAge = false;
      let age = 0;
      if (h.namSinh && h.namSinh > 1900) {
        age = currentYear - h.namSinh;
        hasAge = true;
      } else if (h.ngaySinh) {
        age = currentYear - new Date(h.ngaySinh).getFullYear();
        hasAge = true;
      }

      const diagStr = [
        h.chanDoan,
        h.chanDoanMP,
        h.chanDoanMT,
        h.chanDoanKhac,
        h.loaiBenhLy,
        h.loaiBenhLyKhac,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      switch (type) {
        case "kpi_tong":
        case "all":
        case "funnel_tiepNhan":
          return true;

        case "kpi_nhomA":
        case "funnel_chiDinhMo":
          return isNhomA;

        case "kpi_nhomB":
          return isNhomB;

        case "kpi_daMo":
        case "funnel_daMo":
        case "funnel_caMo":
          return caMoIds ? true : isDaMo;

        case "funnel_chiDinh":
          return isChiDinh;

        case "funnel_duKien":
          return isDuKien;

        case "funnel_daLen":
          return isDaLen;

        case "funnel_mat2":
          return isMat2;

        case "kpi_bhyt":
          return hasBhyt;

        case "funnel_daKham":
          return h.trangThai !== "TiepNhan";

        case "funnel_chotMo":
          return (
            h.trangThai === "NhomA" ||
            h.trangThai === "DaNhacLich" ||
            h.trangThai === "DaDonVien" ||
            h.trangThai === "DaMoHauPhau" ||
            h.nhom === "A"
          );

        case "disease": {
          const v = val.toLowerCase();
          if (v.includes("đục") || v.includes("cataract") || v.includes("thủy tinh thể")) {
            return (
              diagStr.includes("đục") ||
              diagStr.includes("thủy tinh thể") ||
              diagStr.includes("cataract") ||
              diagStr.includes("cườm khô")
            );
          }
          if (v.includes("mộng") || v.includes("pterygium")) {
            return diagStr.includes("mộng") || diagStr.includes("pterygium");
          }
          if (v.includes("glocom") || v.includes("glaucoma") || v.includes("cườm nước")) {
            return (
              diagStr.includes("glaucoma") ||
              diagStr.includes("glocom") ||
              diagStr.includes("cườm nước") ||
              diagStr.includes("thiên đầu thống")
            );
          }
          if (v.includes("khúc xạ") || v.includes("refraction") || v.includes("cận") || v.includes("viễn") || v.includes("loạn")) {
            return (
              diagStr.includes("khúc xạ") ||
              diagStr.includes("cận") ||
              diagStr.includes("viễn") ||
              diagStr.includes("loạn") ||
              diagStr.includes("lão")
            );
          }
          if (v.includes("đáy mắt") || v.includes("võng mạc") || v.includes("retina")) {
            return (
              diagStr.includes("đáy mắt") ||
              diagStr.includes("võng mạc") ||
              diagStr.includes("dịch kính") ||
              diagStr.includes("thoái hóa")
            );
          }
          // Khác / Bình thường
          const isCommon =
            diagStr.includes("đục") ||
            diagStr.includes("thủy tinh thể") ||
            diagStr.includes("cataract") ||
            diagStr.includes("cườm khô") ||
            diagStr.includes("mộng") ||
            diagStr.includes("pterygium") ||
            diagStr.includes("glaucoma") ||
            diagStr.includes("glocom") ||
            diagStr.includes("cườm nước") ||
            diagStr.includes("thiên đầu thống") ||
            diagStr.includes("khúc xạ") ||
            diagStr.includes("cận") ||
            diagStr.includes("viễn") ||
            diagStr.includes("loạn") ||
            diagStr.includes("lão") ||
            diagStr.includes("đáy mắt") ||
            diagStr.includes("võng mạc") ||
            diagStr.includes("dịch kính") ||
            diagStr.includes("thoái hóa");
          return !isCommon;
        }

        case "age": {
          if (!hasAge) return false;
          if (val === "u6") return age < 6;
          if (val === "6to18") return age >= 6 && age < 18;
          if (val === "18to55") return age >= 18 && age < 55;
          if (val === "55to60") return age >= 55 && age < 60;
          if (val === "over60") return age >= 60;
          // Legacy support
          if (val === "u18") return age < 18;
          if (val === "18to40") return age >= 18 && age <= 40;
          if (val === "41to60") return age >= 41 && age <= 60;
          return true;
        }

        case "gender": {
          const gt = (h.gioiTinh || "").toLowerCase();
          if (val === "nam") return gt.includes("nam");
          if (val === "nu") return gt.includes("nữ") || gt.includes("nu");
          return true;
        }

        case "bhyt_tier": {
          if (val === "100") return hasBhyt && (mh === 100 || mh === 1 || mh === 2);
          if (val === "95") return hasBhyt && (mh === 95 || mh === 3);
          if (val === "80") return hasBhyt && (mh === 80 || (mh !== 100 && mh !== 95 && mh !== 1 && mh !== 2 && mh !== 3));
          if (val === "none") return !hasBhyt;
          return true;
        }

        case "doctor": {
          const bs = (h.bacSiChiDinh || h.buoiKham?.bacSiKham || "").trim().toLowerCase();
          return bs === val.trim().toLowerCase();
        }

        case "counselor": {
          // Danh sách "Chưa ghi nhận" chỉ gồm ca chốt mổ, khớp với dòng tương ứng ở Top tư vấn.
          if (val === TVV_TRONG) return !tenTuVanVien(h) && isNhomA;
          return tenTuVanVien(h).toLowerCase() === val.trim().replace(/\s+/g, " ").toLowerCase();
        }

        case "session": {
          return h.buoiKhamId === val;
        }

        /* Bấm vào từng con số trên bảng "Đợt khám trong kỳ":
           lọc đồng thời theo đợt khám (val) và phân loại. */
        case "session_nhomA":
          return h.buoiKhamId === val && isNhomA;

        case "session_nhomB":
          return h.buoiKhamId === val && isNhomB;

        case "session_daMo":
          return h.buoiKhamId === val && isDaMo;

        case "session_denKhongMo":
          return h.buoiKhamId === val && isDenKhongMo;

        case "kpi_denKhongMo":
        case "denKhongMo":
          return isDenKhongMo;

        case "session_phaco2":
          return h.buoiKhamId === val && isMat2; // cùng quy tắc với số Mắt 2 trên bảng / phễu

        case "kpi_phaco2":
          return isMat2;

        default:
          return true;
      }
    });

    /* "Số ca mổ": mỗi ca (mỗi mắt / mỗi lần mổ) một dòng — BN mổ 2 mắt trong kỳ hiện 2 dòng, đủ đúng
       con số trên phễu. `id` vẫn là id hồ sơ để bấm vào mở đúng hồ sơ. */
    let items: unknown[] = filtered;
    if (caMoIds) {
      const theoId = new Map(filtered.map((h) => [h.id, h]));
      items = caMoList
        .filter((c) => theoId.has(c.hoSoId))
        .map((c) => ({ ...theoId.get(c.hoSoId)!, caMoNgay: c.ngay, caMoLoai: c.loai === "phaco" ? "Phaco" : "Mộng" }));
    }

    return NextResponse.json({
      total: items.length,
      items,
    });
  } catch (e) {
    console.error("Error fetching report details:", e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Lỗi nạp chi tiết báo cáo" },
      { status: 500 }
    );
  }
}
