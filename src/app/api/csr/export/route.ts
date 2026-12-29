import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions, resolveCoSoScope } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { can } from "@/lib/permissions";
import { HOSO_HEADER, hoSoToCells, KHAM_SUC_KHOE_HEADER, hoSoToKhamSucKhoeCells } from "@/lib/csr";
import { buildRutGonExcelWorkbook } from "@/lib/exportRutGonExcel";
import { buildTiepNhanExcelWorkbook } from "@/lib/exportTiepNhanExcel";
import { buildFhfWord, fhfFileName } from "@/lib/exportFhfWord";
import { buildFhfExcel } from "@/lib/exportFhfExcel";
import { buildFhfBaoCaoExcel, buildFhfBaoCaoWord, fhfBaoCaoFileName } from "@/lib/exportFhfBaoCao";
import * as XLSX from "xlsx";
import JSZip from "jszip";

import { DOT_CON_HIEU_LUC, HOSO_CUA_DOT_CON_HIEU_LUC } from "@/lib/dotKham";
const dateStr = (d?: Date | string | null) => (d ? new Date(d) : new Date()).toISOString().slice(0, 10);
const cleanXa = (xa: string | undefined, fallback: string) =>
  (xa || fallback).replace(/[^a-zA-Z0-9_À-ɏḀ-ỿ]/g, "_");

const MIME_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MIME_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function fileResponse(body: BodyInit, fileName: string, mime = MIME_XLSX) {
  const asciiName = fileName
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/\s+/g, "_");
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": mime,
      "Content-Disposition": `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "Cache-Control": "private, no-store",
    },
  });
}

// UC-08 / SRS §11.1 — xuất danh sách theo bộ lọc + phân quyền cơ sở.
export async function GET(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(session.user.role, "report.export"))
    return NextResponse.json({ error: "Bạn không có quyền xuất dữ liệu" }, { status: 403 });

  const sp = new URL(request.url).searchParams;
  const buoiKhamId = sp.get("buoiKhamId") || undefined;
  // Mẫu FHF gộp nhiều đợt (theo một xã / một địa điểm): danh sách id đợt, phân tách bằng dấu phẩy
  const buoiKhamIds = [...new Set((sp.get("buoiKhamIds") || "").split(",").map((s) => s.trim()).filter(Boolean))];
  const trangThai = sp.get("trangThai") || undefined;
  const format = sp.get("format") || "default";
  const fromDate = sp.get("from") || undefined;
  const toDate = sp.get("to") || undefined;

  // Phạm vi cơ sở do SERVER quyết định (không tin ?coSoId= của nhân viên cơ sở, không bao giờ xuất "tất cả").
  const scope = await resolveCoSoScope(session, sp.get("coSoId"));
  if (!scope.ok) return NextResponse.json({ error: scope.error }, { status: scope.status });
  const { coSoId } = scope;

  const gte = fromDate ? new Date(fromDate) : null;
  const lte = toDate ? new Date(`${toDate}T23:59:59.999Z`) : null;
  if ((gte && isNaN(gte.getTime())) || (lte && isNaN(lte.getTime())))
    return NextResponse.json({ error: "Khoảng ngày không hợp lệ" }, { status: 400 });

  const isFhf = format === "fhf" || format === "fhfExcel" || format === "fhfBaoCao";
  if (isFhf && !buoiKhamId && !buoiKhamIds.length)
    return NextResponse.json({ error: "Mẫu FHF: hãy chọn xã hoặc địa điểm cần xuất" }, { status: 400 });
  if (buoiKhamIds.length > 500)
    return NextResponse.json({ error: "Quá nhiều đợt khám trong một lần xuất" }, { status: 400 });

  try {
    const prisma = getPrisma();

    // Đợt khám phải thuộc đúng cơ sở đang xuất (và chưa bị xoá mềm).
    let buoiKhamInfo: { xa?: string; diaDiem?: string; ngayKham?: Date; ngayKetThuc?: Date | null } | null = null;
    if (buoiKhamId) {
      buoiKhamInfo = await prisma.buoiKham.findFirst({
        where: { id: buoiKhamId, coSoId, ...DOT_CON_HIEU_LUC },
        select: { xa: true, diaDiem: true, ngayKham: true, ngayKetThuc: true },
      });
      if (!buoiKhamInfo) return NextResponse.json({ error: "Không tìm thấy đợt khám của cơ sở này" }, { status: 404 });
    }

    // Đợt có NGÀY nằm trong khoảng (chồng lấn): bắt đầu ≤ đến ngày VÀ ngày cuối ≥ từ ngày —
    // đợt khám nhiều ngày vắt qua đầu khoảng vẫn được xuất. ngayKetThuc trống = đợt một ngày.
    const dotTrongKhoang = gte || lte
      ? {
          AND: [
            lte ? { ngayKham: { lte } } : {},
            gte ? { OR: [{ ngayKetThuc: { gte } }, { ngayKetThuc: null, ngayKham: { gte } }] } : {},
          ],
        }
      : null;

    const rows = await prisma.hoSoBenhNhan.findMany({
      where: {
        AND: [
          { coSoId },
          { buoiKham: { coSoId } }, // hồ sơ và đợt khám cùng cơ sở: chặn dữ liệu lệch chéo cơ sở
          buoiKhamId ? { buoiKhamId } : {},
          buoiKhamIds.length ? { buoiKhamId: { in: buoiKhamIds } } : {},
          trangThai ? { trangThai } : {},
          dotTrongKhoang ? { buoiKham: dotTrongKhoang } : {},
          HOSO_CUA_DOT_CON_HIEU_LUC, // bỏ hồ sơ thuộc đợt khám đã xoá mềm
        ],
      },
      include: {
        buoiKham: { select: { id: true, ngayKham: true, ngayKetThuc: true, xa: true, diaDiem: true, ghiChu: true, bacSiKham: true } },
        tuVanVien: { select: { hoTen: true } },
      },
      orderBy: [{ buoiKhamId: "asc" }, { stt: "asc" }],
    });

    // Mẫu FHF (The Fred Hollows Foundation): "fhf" = danh sách Word theo file mẫu, "fhfExcel" = danh sách Excel,
    // "fhfBaoCao" = báo cáo số liệu (dinhDang=word|excel). Các đợt được chọn gộp thành MỘT xã / địa điểm;
    // toanBo=1 → mỗi xã / địa điểm (theo gom) một file, nén ZIP.
    if (isFhf) {
      const fhfIds = buoiKhamIds.length ? buoiKhamIds : buoiKhamId ? [buoiKhamId] : [];
      const dots = await prisma.buoiKham.findMany({
        where: { id: { in: fhfIds }, coSoId, ...DOT_CON_HIEU_LUC },
        select: { id: true, xa: true, diaDiem: true, ngayKham: true, ngayKetThuc: true },
      });
      if (!dots.length) return NextResponse.json({ error: "Không tìm thấy đợt khám của cơ sở này" }, { status: 404 });

      const gomTheo = sp.get("gom") === "diaDiem" ? "diaDiem" : "xa";
      const laWord = format === "fhf" || (format === "fhfBaoCao" && sp.get("dinhDang") === "word");
      const ngayDot = (r: (typeof rows)[number]) => (r.buoiKham?.ngayKham ? new Date(r.buoiKham.ngayKham).getTime() : 0);
      rows.sort((a, b) => ngayDot(a) - ngayDot(b)); // sort ổn định: trong cùng đợt vẫn theo STT
      const gop = (vals: (string | null | undefined)[]) =>
        [...new Map(vals.map((v) => (v || "").trim()).filter(Boolean).map((v) => [v.toLowerCase(), v])).values()].join(", ");

      const taoFile = async (ds: typeof dots, hs: typeof rows): Promise<{ ten: string; body: Uint8Array }> => {
        const dot = {
          xa: gop(ds.map((d) => d.xa?.replace(/^\s*xã\s+/i, ""))),
          diaDiem: gop(ds.map((d) => d.diaDiem)),
          ngayKham: new Date(Math.min(...ds.map((d) => d.ngayKham.getTime()))),
          ngayKetThuc: new Date(Math.max(...ds.map((d) => (d.ngayKetThuc ?? d.ngayKham).getTime()))),
        };
        if (format === "fhfBaoCao") {
          const inp = { diaDiem: (gomTheo === "diaDiem" ? dot.diaDiem : dot.xa) || "", ngay: dot.ngayKetThuc, patients: hs };
          return laWord
            ? { ten: fhfBaoCaoFileName(inp.diaDiem, inp.ngay, "docx"), body: await buildFhfBaoCaoWord(inp) }
            : { ten: fhfBaoCaoFileName(inp.diaDiem, inp.ngay, "xlsx"), body: (await buildFhfBaoCaoExcel(inp)) as unknown as Uint8Array };
        }
        return laWord
          ? { ten: fhfFileName(dot), body: await buildFhfWord(hs, dot) }
          : { ten: fhfFileName(dot, "xlsx"), body: (await buildFhfExcel(hs, dot)) as unknown as Uint8Array };
      };

      if (sp.get("toanBo") === "1") {
        const khoaNhom = (d: (typeof dots)[number]) =>
          (gomTheo === "xa" ? (d.xa || "").replace(/^\s*xã\s+/i, "") : d.diaDiem || "").trim().toLowerCase().normalize("NFC");
        const nhom = new Map<string, typeof dots>();
        for (const d of dots) {
          const k = khoaNhom(d);
          if (k) nhom.set(k, [...(nhom.get(k) ?? []), d]);
        }
        const zip = new JSZip();
        const daCo = new Set<string>();
        for (const ds of nhom.values()) {
          const ids = new Set(ds.map((d) => d.id));
          const hs = rows.filter((r) => r.buoiKhamId && ids.has(r.buoiKhamId));
          if (!hs.length) continue;
          const f = await taoFile(ds, hs);
          let ten = f.ten;
          for (let n = 2; daCo.has(ten.toLowerCase()); n++) ten = f.ten.replace(/(\.\w+)$/, ` (${n})$1`);
          daCo.add(ten.toLowerCase());
          zip.file(ten, f.body);
        }
        if (!daCo.size) return NextResponse.json({ error: "Không có hồ sơ nào để xuất" }, { status: 404 });
        const dmy = (d: Date) => d.toISOString().slice(0, 10).split("-").reverse().join("-");
        const tu = new Date(Math.min(...dots.map((d) => d.ngayKham.getTime())));
        const den = new Date(Math.max(...dots.map((d) => (d.ngayKetThuc ?? d.ngayKham).getTime())));
        const tenZip = `${format === "fhfBaoCao" ? "Bao cao so lieu FHF" : "Danh sach FHF"} ${dmy(tu)} den ${dmy(den)}.zip`;
        const buf = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
        return fileResponse(buf as unknown as BodyInit, tenZip, "application/zip");
      }

      const f = await taoFile(dots, rows);
      return fileResponse(f.body as unknown as BodyInit, f.ten, laWord ? MIME_DOCX : MIME_XLSX);
    }

    if (format === "rutGon" || format === "tiepNhan") {
      const ids = rows.map((r) => r.id);
      const CHUNK_SIZE = 500;
      const nhatKyMap = new Map<string, Array<{ noiDung: string; ngay: Date }>>();

      // Các lô nhật ký độc lập nhau → chạy song song thay vì tuần tự.
      const chunks: string[][] = [];
      for (let i = 0; i < ids.length; i += CHUNK_SIZE) chunks.push(ids.slice(i, i + CHUNK_SIZE));
      const logBatches = await Promise.all(
        chunks.map((chunk) =>
          prisma.nhatKyTheoDoi.findMany({
            where: { hoSoId: { in: chunk } },
            select: { hoSoId: true, noiDung: true, ngay: true },
            orderBy: { ngay: "desc" },
          }),
        ),
      );
      for (const logs of logBatches) {
        for (const log of logs) {
          const list = nhatKyMap.get(log.hoSoId);
          if (list) list.push({ noiDung: log.noiDung, ngay: log.ngay });
          else nhatKyMap.set(log.hoSoId, [{ noiDung: log.noiDung, ngay: log.ngay }]);
        }
      }

      const rowsWithNhatKy = rows.map((r) => ({
        ...r,
        nhatKy: nhatKyMap.get(r.id) || [],
      }));

      // M\u1EABu ti\u1EBFp nh\u1EADn: m\u1ED7i \u0111\u1EE3t kh\u00E1m m\u1ED9t sheet (\u0111\u0103ng k\u00FD / kh\u00F4ng \u0111\u0103ng k\u00FD)
      const excelWb =
        format === "tiepNhan"
          ? await buildTiepNhanExcelWorkbook(rowsWithNhatKy)
          : await buildRutGonExcelWorkbook(rowsWithNhatKy, buoiKhamInfo);
      const buf = await excelWb.xlsx.writeBuffer();

      return fileResponse(
        buf as unknown as BodyInit,
        `${format === "tiepNhan" ? "Danh_Sach_Tiep_Nhan" : "Danh_Sach_Rut_Gon"}_${cleanXa(buoiKhamInfo?.xa, format === "tiepNhan" ? "Tat_ca_dot" : "RutGon")}_${dateStr(buoiKhamInfo?.ngayKham)}.xlsx`,
      );
    }

    const isKhamSucKhoe = format === "khamSucKhoe";
    const headerRow = isKhamSucKhoe ? [...KHAM_SUC_KHOE_HEADER] : [...HOSO_HEADER];
    const dataRows = rows.map((h) => (isKhamSucKhoe ? hoSoToKhamSucKhoeCells(h) : hoSoToCells(h)));
    const aoa: (string | number)[][] = [headerRow, ...dataRows];
    const ws = XLSX.utils.aoa_to_sheet(aoa);

    // Căn chỉnh độ rộng các cột
    if (isKhamSucKhoe) {
      ws["!cols"] = KHAM_SUC_KHOE_HEADER.map((hdr, colIdx) => {
        const headerLen = Math.max(...hdr.split("\n").map((l) => l.length));
        let maxLen = headerLen;
        for (const r of dataRows) {
          const val = String(r[colIdx] ?? "");
          if (val.length > maxLen) maxLen = val.length;
        }
        return { wch: Math.min(Math.max(maxLen + 2, 10), 40) };
      });
    } else {
      ws["!cols"] = [
        { wch: 18 }, // Xã
        { wch: 25 }, // Điểm xã
        { wch: 14 }, // Ngày khám
        { wch: 18 }, // Mã định danh
        { wch: 26 }, // Họ tên bệnh nhân
        { wch: 10 }, // Năm sinh
        { wch: 8 },  // Tuổi
        { wch: 10 }, // Giới tính
        { wch: 14 }, // Số điện thoại
        { wch: 10 }, // BHYT
        { wch: 14 }, // Có bệnh lý
        { wch: 18 }, // Đục thủy tinh thể
        { wch: 10 }, // Mộng
        { wch: 10 }, // Khác
        { wch: 35 }, // Chi tiết chẩn đoán
        { wch: 20 }, // Bác sỹ khám
        { wch: 22 }, // Nhân viên tư vấn
        { wch: 20 }, // Xác nhận điều trị
        { wch: 20 }, // Ngày điều trị dự kiến
        { wch: 14 }, // Ngày đến BV
        { wch: 14 }, // Ngày mổ thực tế
        { wch: 18 }, // Trạng thái điều trị
        { wch: 16 }, // Thực thu HIS
        { wch: 16 }, // Mã BN HIS
        { wch: 40 }, // Ghi chú
        { wch: 18 }, // Mã BN
      ];
    }

    const wb = XLSX.utils.book_new();
    const sheetName = buoiKhamInfo?.xa
      ? (isKhamSucKhoe ? `KSK_${buoiKhamInfo.xa}` : `KhamMat_${buoiKhamInfo.xa}`).slice(0, 31)
      : (isKhamSucKhoe ? "KhamSucKhoe" : "Danh sách BN");
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

    let fileName = isKhamSucKhoe ? `Kham_Suc_Khoe_VISI_${dateStr()}.xlsx` : `VISI_CSR_${dateStr()}.xlsx`;
    if (buoiKhamInfo) {
      const xa = cleanXa(buoiKhamInfo.xa, "KhamMat");
      const ngay = dateStr(buoiKhamInfo.ngayKham);
      fileName = isKhamSucKhoe ? `Kham_Suc_Khoe_${xa}_${ngay}.xlsx` : `Danh_Sach_Kham_Mat_${xa}_${ngay}.xlsx`;
    }

    return fileResponse(buf, fileName);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Lỗi" }, { status: 500 });
  }
}
