import ExcelJS from "exceljs";
import { fhfCells, fhfDiaDiemNgay, type FhfDotKham, type FhfPatient } from "./exportFhfWord";

/*
  Mẫu FHF bản Excel — cùng nội dung với bản Word (exportFhfWord.ts), dựng bằng ExcelJS nên không cần file mẫu.
  Bố cục bám theo biểu mẫu Word: độ rộng cột lấy từ tblGrid của mẫu, cỡ chữ (tiêu đề 18, dòng Địa điểm 12,
  đầu bảng 9, dữ liệu 11), dòng "Địa điểm:" in đậm canh trái, dấu chấm dẫn tới "Tỉnh Vĩnh Long (Ngày …)".
*/

const FONT = "Times New Roman";
const SO_COT = 21;
const VIEN: Partial<ExcelJS.Borders> = {
  top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" },
};

/** Độ rộng 21 cột trong mẫu Word (twip) → đơn vị cột Excel (~105 twip / ký tự). */
const COT_WORD = [570, 2016, 720, 577, 1444, 571, 577, 577, 574, 577, 577, 574, 583, 577, 571, 720, 574, 720, 665, 797, 699];

/** Độ rộng ước lượng (pt) của chữ Times New Roman 12. */
const rongChu = (t: string) => [...t].reduce((s, ch) => s + (ch === " " ? 3 : ch === ch.toUpperCase() && /\p{L}/u.test(ch) ? 8 : 5.6), 0);

/** Bản Word đặt tab có chấm dẫn ở 8647 twip (≈ 432pt); Excel không có tab nên ước lượng số dấu chấm theo độ dài chữ. */
const chamDan = (truoc: string) => ".".repeat(Math.max(3, Math.round((432 - rongChu(truoc)) / 3)));

export async function buildFhfExcel(patients: FhfPatient[], dot: FhfDotKham): Promise<ExcelJS.Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("DS khám sàng lọc", {
    pageSetup: {
      paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
      margins: { left: 0.4, right: 0.35, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 },
    },
  });
  COT_WORD.forEach((tw, i) => (ws.getColumn(i + 1).width = Math.round((tw / 105) * 10) / 10));
  ws.getColumn(17).width = 7; // "Glocom" không bị ngắt dòng như Word (Word co chữ được, Excel thì không)

  const goc = (r: number, c1: number, c2: number) => {
    if (c1 !== c2) ws.mergeCells(r, c1, r, c2);
    return ws.getCell(r, c1);
  };

  // Tiêu đề: 2 dòng, Times 18 đậm, canh giữa
  const tieuDe = (r: number, text: string) => {
    const c = goc(r, 1, SO_COT);
    c.value = text;
    c.font = { name: FONT, size: 18, bold: true };
    c.alignment = { horizontal: "center", vertical: "middle" };
    ws.getRow(r).height = 28;
  };
  tieuDe(1, "DANH SÁCH KHÁM SÀNG LỌC CÁC BỆNH VỀ MẮT CHO NGƯỜI CAO TUỔI");
  tieuDe(2, "TRÊN ĐỊA BÀN TỈNH VĨNH LONG");

  // Dòng Địa điểm — y như bản Word: cách trên 24pt, "Địa điểm:" đậm, chấm dẫn, cách dưới 16pt
  ws.getRow(3).height = 24;
  const { diaDiem, ngay } = fhfDiaDiemNgay(dot);
  const truoc = ` Xã ${diaDiem}`;
  const dd = goc(4, 1, SO_COT);
  const chu = { name: FONT, size: 12 };
  dd.value = {
    richText: [
      { text: "Địa điểm:", font: { ...chu, bold: true } },
      { text: truoc, font: chu },
      { text: chamDan(`Địa điểm:${truoc}`), font: chu },
      { text: `Tỉnh Vĩnh Long (${ngay})`, font: chu },
    ],
  };
  // Nhiều địa điểm (xuất gộp theo xã) → dòng dài, xuống dòng như bản Word
  const rongDong = COT_WORD.reduce((a, b) => a + b, 0) / 20 - 20;
  const soDong = Math.ceil(rongChu(`Địa điểm:${truoc}${chamDan(`Địa điểm:${truoc}`)}Tỉnh Vĩnh Long (${ngay})`) / rongDong);
  dd.alignment = { horizontal: "left", vertical: "middle", indent: 1, wrapText: true };
  ws.getRow(4).height = Math.max(20, soDong * 17);
  ws.getRow(5).height = 14;

  // Đầu bảng 4 dòng, gộp ô như mẫu Word
  const H = 6;
  const o = (r: number, c1: number, r2: number, c2: number, text: string) => {
    if (r !== r2 || c1 !== c2) ws.mergeCells(H + r, c1, H + r2, c2);
    ws.getCell(H + r, c1).value = text;
  };
  o(0, 1, 3, 1, "STT");
  o(0, 2, 3, 2, "Họ và tên");
  o(0, 3, 1, 4, "Năm sinh");
  o(2, 3, 3, 3, "Nam");
  o(2, 4, 3, 4, "Nữ");
  o(0, 5, 3, 5, "Địa chỉ");
  o(0, 6, 0, 21, "Chẩn đoán");
  o(1, 6, 1, 11, "Đục thủy tinh thể");
  o(2, 6, 2, 7, "Chưa có chỉ định mổ");
  o(2, 8, 2, 9, "Có chỉ định mổ");
  o(2, 10, 2, 11, "Đã mổ Đục TTT");
  o(1, 12, 2, 13, "Đục bao sau");
  o(1, 14, 2, 15, "Đục bao sau có chỉ định Laser Yag");
  for (let c = 6; c <= 15; c++) ws.getCell(H + 3, c).value = c % 2 === 0 ? "MP" : "MT";
  o(1, 16, 3, 16, "Tật khúc xạ");
  o(1, 17, 3, 17, "Glocom");
  o(1, 18, 3, 18, "Mộng thịt");
  o(1, 19, 3, 19, "Sẹo hoặc đục giác mạc");
  o(1, 20, 3, 20, "Bệnh võng mạc đái tháo đường");
  o(1, 21, 3, 21, "Bệnh mắt khác");
  [17, 26, 38, 18].forEach((h, i) => (ws.getRow(H + i).height = h));
  for (let r = H; r <= H + 3; r++) {
    for (let c = 1; c <= SO_COT; c++) {
      const cell = ws.getCell(r, c);
      cell.font = { name: FONT, size: 9, bold: true };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      cell.border = VIEN;
    }
  }
  ws.pageSetup.printTitlesRow = `${H}:${H + 3}`;
  ws.views = [{ state: "frozen", ySplit: H + 3 }];

  // Dòng bệnh nhân — Times 11 như mẫu Word
  patients.forEach((p, i) => {
    const row = ws.getRow(H + 4 + i);
    const cells = fhfCells(p, i + 1, dot.ngayKham);
    // Excel không tự giãn dòng khi mở file → ước lượng số dòng chữ theo độ rộng cột (tối thiểu 22pt)
    const soDong = Math.max(1, ...cells.map((v, j) => Math.ceil((v.length * 1.15) / (ws.getColumn(j + 1).width || 8))));
    row.height = Math.max(22, soDong * 14 + 6);
    cells.forEach((v, j) => {
      const cell = row.getCell(j + 1);
      cell.value = j === 0 ? i + 1 : v;
      cell.font = { name: FONT, size: 11 };
      cell.border = VIEN;
      const trai = j === 1 || j === 4 || j === 20;
      cell.alignment = { horizontal: trai ? "left" : "center", vertical: "middle", wrapText: true };
    });
  });

  // Ký tên — vị trí tương ứng tab giữa 1843 / 11907 twip của mẫu Word
  const k = H + 4 + patients.length + 1;
  const ky = (r: number, c1: number, c2: number, text: string, size: number, bold: boolean) => {
    const cell = goc(r, c1, c2);
    cell.value = text;
    cell.font = { name: FONT, size, bold };
    cell.alignment = { horizontal: "center" };
  };
  ws.getRow(k - 1).height = 12;
  ky(k, 1, 4, "NGƯỜI LẬP BẢNG", 12, true);
  ky(k + 1, 1, 4, "(ký và ghi rõ họ tên)", 9, false);
  ky(k, 13, 20, "XÁC NHẬN CỦA TRẠM Y TẾ", 12, true);
  ky(k + 1, 13, 20, "(ký và ghi rõ họ tên)", 9, false);

  return wb.xlsx.writeBuffer();
}
