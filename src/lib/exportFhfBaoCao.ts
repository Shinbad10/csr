import ExcelJS from "exceljs";
import JSZip from "jszip";
import { fhfCells, type FhfPatient } from "./exportFhfWord";

/*
  Báo cáo số liệu khám sàng lọc (mẫu FHF của Bệnh viện Mắt VISI Bến Tre) — MỘT xã / MỘT địa điểm mỗi báo cáo.
  Đếm SỐ NGƯỜI Nam / Nữ, lấy từ chính fhfCells nên luôn khớp danh sách FHF (Word / Excel) của cùng nơi.
  - Đục TTT = chưa có chỉ định + có chỉ định + đã mổ (như mẫu: 78 = 1 + 75 + 2).
  - Từng nhóm Đục TTT tách 2 mắt / mắt phải / mắt trái theo X ở cột MP, MT của người đó.
  - CSR chưa ghi khuyết tật / dân tộc thiểu số, chưa có mục "đề nghị khám chuyên khoa" → để trống như mẫu.
*/

export interface FhfBaoCaoInput {
  diaDiem: string;
  /** Ngày ký báo cáo = ngày khám cuối của nơi đó */
  ngay: Date;
  patients: FhfPatient[];
}

type Kieu = "tong" | "nhom" | "tieuDe" | "muc" | "chiTiet" | "khac";
interface Dong { nhan: string; kieu: Kieu; so?: [number, number] }

const SO_Y_TE = "SỞ Y TẾ VĨNH LONG";
const BENH_VIEN = "BỆNH VIỆN MẮT VISI BẾN TRE";
const KY_TEN = "BSNT. Trần Đức Chánh";

const NHOM_TTT: [string, number, number][] = [
  ["- ĐTTT chưa có chỉ định mổ", 5, 6],
  ["- ĐTTT có chỉ định mổ", 7, 8],
  ["- Đã mổ ĐTTT", 9, 10],
];
const MUC_KHAC: [string, number[]][] = [
  ["Đục bao sau", [11, 12]],
  ["Đục bao sau có chỉ định Laser YAG", [13, 14]],
  ["Tật khúc xạ", [15]],
  ["Glocom", [16]],
  ["Mộng thịt", [17]],
  ["Sẹo hoặc đục giác mạc", [18]],
  ["Bệnh võng mạc đái tháo đường", [19]],
  ["Bệnh mắt khác", [20]],
];

/** Các dòng của nhóm "1" trong bảng (theo đúng thứ tự mẫu). */
export function demBaoCao(patients: FhfPatient[], ngayDuPhong: Date): Dong[] {
  const z = (): [number, number] => [0, 0];
  const tong = z();
  const ttt = NHOM_TTT.map(() => ({ tong: z(), hai: z(), mp: z(), mt: z() }));
  const khac = MUC_KHAC.map(z);
  for (const p of patients) {
    const c = fhfCells(p, 0, p.buoiKham?.ngayKham ? new Date(p.buoiKham.ngayKham) : ngayDuPhong);
    const g = p.gioiTinh === "Nam" ? 0 : 1; // fhfCells: không phải "Nam" → cột Nữ
    tong[g]++;
    NHOM_TTT.forEach(([, a, b], i) => {
      const mp = !!c[a], mt = !!c[b];
      if (!mp && !mt) return;
      ttt[i].tong[g]++;
      (mp && mt ? ttt[i].hai : mp ? ttt[i].mp : ttt[i].mt)[g]++;
    });
    MUC_KHAC.forEach(([, cols], i) => { if (cols.some((x) => c[x])) khac[i][g]++; });
  }
  const dongs: Dong[] = [
    { nhan: "Số người bệnh khám mắt", kieu: "tong", so: tong },
    { nhan: "Trong đó, có kết quả khám là:", kieu: "tieuDe" },
    { nhan: "Đục TTT", kieu: "nhom", so: [0, 1].map((g) => ttt.reduce((s, t) => s + t.tong[g], 0)) as [number, number] },
  ];
  NHOM_TTT.forEach(([nhan], i) => {
    dongs.push(
      { nhan, kieu: "muc", so: ttt[i].tong },
      { nhan: "+ 2 mắt (2M)", kieu: "chiTiet", so: ttt[i].hai },
      { nhan: "+ Mắt phải (MP)", kieu: "chiTiet", so: ttt[i].mp },
      { nhan: "+ Mắt trái (MT)", kieu: "chiTiet", so: ttt[i].mt },
    );
  });
  MUC_KHAC.forEach(([nhan], i) => dongs.push({ nhan, kieu: "khac", so: khac[i] }));
  return dongs;
}

const haiSo = (n: number) => String(n).padStart(2, "0");
const ngayKy = (d: Date) => `Vĩnh Long, ngày ${haiSo(d.getUTCDate())} tháng ${haiSo(d.getUTCMonth() + 1)} năm ${d.getUTCFullYear()}.`;

export function fhfBaoCaoFileName(diaDiem: string, ngay: Date, ext: "xlsx" | "docx"): string {
  const n = `${haiSo(ngay.getUTCDate())}-${haiSo(ngay.getUTCMonth() + 1)}-${ngay.getUTCFullYear()}`;
  return `Bao cao so lieu - ${diaDiem} ${n}`.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim() + `.${ext}`;
}

/* ───────────────────────────── Excel ───────────────────────────── */

const FONT = "Times New Roman";
const VIEN: Partial<ExcelJS.Borders> = {
  top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" },
};

export async function buildFhfBaoCaoExcel(inp: FhfBaoCaoInput): Promise<ExcelJS.Buffer> {
  const dongs = demBaoCao(inp.patients, inp.ngay);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Báo cáo số liệu", {
    pageSetup: {
      paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
      margins: { left: 0.6, right: 0.5, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 },
    },
  });
  [6, 40, 8, 8.5, 8.5, 8.5, 8.5, 8.5, 8.5].forEach((w, i) => (ws.getColumn(i + 1).width = w));

  const o = (r: number, c1: number, c2: number, text: string, f: Partial<ExcelJS.Font>, h: "left" | "center" | "right" = "center", r2 = r) => {
    if (c1 !== c2 || r !== r2) ws.mergeCells(r, c1, r2, c2);
    const cell = ws.getCell(r, c1);
    cell.value = text;
    cell.font = { name: FONT, size: 12, ...f };
    cell.alignment = { horizontal: h, vertical: "middle", wrapText: true };
    return cell;
  };

  // Quốc hiệu / cơ quan
  o(1, 1, 3, SO_Y_TE, { size: 12 });
  o(2, 1, 3, BENH_VIEN, { bold: true, size: 12 });
  o(3, 1, 3, "Số:      /BC-BV", { size: 12 });
  o(1, 4, 9, "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", { bold: true, size: 12 });
  o(2, 4, 9, "Độc lập - Tự do - Hạnh phúc", { bold: true, size: 12 });
  o(3, 4, 9, ngayKy(inp.ngay), { italic: true, size: 12 });
  o(5, 1, 9, "BÁO CÁO SỐ LIỆU KHÁM SÀNG LỌC", { bold: true, size: 13 });
  o(6, 1, 9, `Địa điểm: ${inp.diaDiem}`, { bold: true, size: 13 });
  ws.getRow(5).height = 20;
  ws.getRow(6).height = 20;

  // Đầu bảng (8–10)
  const H = 8;
  const hd = (r: number, c1: number, c2: number, text: string, r2 = r) => o(r, c1, c2, text, { bold: true, size: 11 }, "center", r2);
  hd(H, 1, 1, "", H + 2);
  hd(H, 2, 2, "", H + 2);
  hd(H, 3, 3, "", H + 2);
  hd(H, 4, 5, "Tổng số người được khám", H + 1);
  hd(H, 6, 9, "Trong đó");
  hd(H + 1, 6, 7, "Người khuyết tật");
  hd(H + 1, 8, 9, "Người dân tộc thiểu số");
  ["Nam", "Nữ", "Nam", "Nữ", "Nam", "Nữ"].forEach((t, i) => hd(H + 2, 4 + i, 4 + i, t));
  [20, 30, 18].forEach((h, i) => (ws.getRow(H + i).height = h));

  // Dữ liệu
  const r0 = H + 3;
  dongs.forEach((d, i) => {
    const r = r0 + i;
    const f: Partial<ExcelJS.Font> =
      d.kieu === "tong" || d.kieu === "muc" ? { bold: true }
      : d.kieu === "tieuDe" ? { bold: true, italic: true }
      : d.kieu === "nhom" ? { bold: true, italic: true, underline: true }
      : d.kieu === "khac" ? { italic: true }
      : {};
    const nd = ws.getCell(r, 2);
    nd.value = d.nhan;
    nd.font = { name: FONT, size: 12, ...f };
    nd.alignment = { horizontal: d.kieu === "khac" ? "right" : "left", vertical: "middle", indent: d.kieu === "muc" ? 1 : d.kieu === "chiTiet" ? 4 : 0 };
    if (d.so) {
      ws.getCell(r, 3).value = "Người";
      ws.getCell(r, 4).value = d.so[0];
      ws.getCell(r, 5).value = d.so[1];
    }
    for (let c = 3; c <= 9; c++) {
      const cell = ws.getCell(r, c);
      cell.font = { name: FONT, size: 12, bold: c > 3 && (d.kieu === "tong" || d.kieu === "nhom" || d.kieu === "muc") };
      cell.alignment = { horizontal: "center", vertical: "middle" };
    }
    ws.getRow(r).height = 19;
  });
  const rCuoi = r0 + dongs.length - 1;
  o(r0, 1, 1, "1", { bold: true }, "center", rCuoi);
  const r2 = rCuoi + 1;
  o(r2, 1, 1, "2", { bold: true });
  o(r2, 2, 2, "Số người được đề nghị khám chuyên khoa", { bold: true }, "left");
  o(r2, 3, 3, "Người", {});
  ws.getRow(r2).height = 22;
  for (let r = H; r <= r2; r++) for (let c = 1; c <= 9; c++) ws.getCell(r, c).border = VIEN;

  // Nơi nhận / Giám đốc
  const k = r2 + 2;
  o(k, 1, 2, "Nơi nhận:", { bold: true, italic: true, size: 11 }, "left");
  ["- Tổ chức FHF", "- SYT tỉnh Vĩnh Long", "- Lưu: VT, KHTH."].forEach((t, i) => o(k + 1 + i, 1, 2, t, { size: 10 }, "left"));
  o(k, 5, 9, "GIÁM ĐỐC", { bold: true, size: 12 });
  o(k + 1, 5, 9, "(Ký tên, đóng dấu)", { italic: true, size: 11 });
  o(k + 6, 5, 9, KY_TEN, { bold: true, size: 12 });

  return wb.xlsx.writeBuffer();
}

/* ───────────────────────────── Word ───────────────────────────── */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

interface RunOpt { b?: boolean; i?: boolean; u?: boolean; sz?: number }
const run = (t: string, o: RunOpt = {}) =>
  `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>${o.b ? "<w:b/>" : ""}${o.i ? "<w:i/>" : ""}${o.u ? '<w:u w:val="single"/>' : ""}<w:sz w:val="${o.sz ?? 24}"/><w:szCs w:val="${o.sz ?? 24}"/></w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
const para = (runs: string, jc: "left" | "center" | "right" = "left", ind = 0, after = 0) =>
  `<w:p><w:pPr><w:spacing w:before="0" w:after="${after}" w:line="264" w:lineRule="auto"/>${ind ? `<w:ind w:left="${ind}"/>` : ""}<w:jc w:val="${jc}"/></w:pPr>${runs}</w:p>`;

interface Cell { w: number; content: string; span?: number; vm?: "restart" | "continue"; vAlign?: "center" | "top" }
const tc = (c: Cell) =>
  `<w:tc><w:tcPr><w:tcW w:w="${c.w}" w:type="dxa"/>${c.span ? `<w:gridSpan w:val="${c.span}"/>` : ""}${c.vm ? `<w:vMerge${c.vm === "restart" ? ' w:val="restart"' : ""}/>` : ""}<w:vAlign w:val="${c.vAlign ?? "center"}"/></w:tcPr>${c.content || para("")}</w:tc>`;
const tr = (cells: Cell[], h?: number) => `<w:tr>${h ? `<w:trPr><w:trHeight w:val="${h}"/></w:trPr>` : ""}${cells.map(tc).join("")}</w:tr>`;
const table = (grid: number[], rows: string, borders: boolean) =>
  `<w:tbl><w:tblPr><w:tblW w:w="${grid.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:jc w:val="center"/>${
    borders
      ? '<w:tblBorders><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders>'
      : '<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>'
  }<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="70" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid.map((g) => `<w:gridCol w:w="${g}"/>`).join("")}</w:tblGrid>${rows}</w:tbl>`;

export async function buildFhfBaoCaoWord(inp: FhfBaoCaoInput): Promise<Uint8Array<ArrayBuffer>> {
  const dongs = demBaoCao(inp.patients, inp.ngay);
  const head = table([4000, 5638], tr([
    { w: 4000, vAlign: "top", content: para(run(SO_Y_TE), "center") + para(run(BENH_VIEN, { b: true }), "center") + para(run("Số:      /BC-BV"), "center") },
    { w: 5638, vAlign: "top", content: para(run("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", { b: true }), "center") + para(run("Độc lập - Tự do - Hạnh phúc", { b: true }), "center") + para(run(ngayKy(inp.ngay), { i: true }), "center") },
  ]), false);

  const G = [560, 3960, 800, 720, 720, 720, 720, 720, 720];
  const so = (v?: number, b = false) => para(v === undefined ? "" : run(String(v), { b }), "center");
  const hd = (t: string) => para(run(t, { b: true, sz: 22 }), "center");
  let rows = "";
  rows += tr([
    { w: G[0], content: "", vm: "restart" }, { w: G[1], content: "", vm: "restart" }, { w: G[2], content: "", vm: "restart" },
    { w: G[3] + G[4], span: 2, vm: "restart", content: hd("Tổng số người được khám") },
    { w: G[5] + G[6] + G[7] + G[8], span: 4, content: hd("Trong đó") },
  ], 360);
  rows += tr([
    { w: G[0], content: "", vm: "continue" }, { w: G[1], content: "", vm: "continue" }, { w: G[2], content: "", vm: "continue" },
    { w: G[3] + G[4], span: 2, vm: "continue", content: "" },
    { w: G[5] + G[6], span: 2, content: hd("Người khuyết tật") },
    { w: G[7] + G[8], span: 2, content: hd("Người dân tộc thiểu số") },
  ], 360);
  rows += tr([
    { w: G[0], content: "", vm: "continue" }, { w: G[1], content: "", vm: "continue" }, { w: G[2], content: "", vm: "continue" },
    ...["Nam", "Nữ", "Nam", "Nữ", "Nam", "Nữ"].map((t, i) => ({ w: G[3 + i], content: hd(t) })),
  ], 320);

  dongs.forEach((d, i) => {
    const dam = d.kieu === "tong" || d.kieu === "nhom" || d.kieu === "muc";
    const nd =
      d.kieu === "khac" ? para(run(d.nhan, { i: true }), "right")
      : d.kieu === "chiTiet" ? para(run(d.nhan), "left", 900)
      : d.kieu === "muc" ? para(run(d.nhan, { b: true }), "left", 280)
      : d.kieu === "nhom" ? para(run(d.nhan, { b: true, i: true, u: true }))
      : d.kieu === "tieuDe" ? para(run(d.nhan, { b: true, i: true }))
      : para(run(d.nhan, { b: true }));
    rows += tr([
      { w: G[0], vm: i === 0 ? "restart" : "continue", content: i === 0 ? para(run("1", { b: true }), "center") : "" },
      { w: G[1], content: nd },
      { w: G[2], content: d.so ? para(run("Người"), "center") : "" },
      { w: G[3], content: so(d.so?.[0], dam) },
      { w: G[4], content: so(d.so?.[1], dam) },
      ...[5, 6, 7, 8].map((j) => ({ w: G[j], content: "" })),
    ], 300);
  });
  rows += tr([
    { w: G[0], content: para(run("2", { b: true }), "center") },
    { w: G[1], content: para(run("Số người được đề nghị khám chuyên khoa", { b: true })) },
    { w: G[2], content: para(run("Người"), "center") },
    ...[3, 4, 5, 6, 7, 8].map((j) => ({ w: G[j], content: "" })),
  ], 340);
  const bang = table(G, rows, true);

  const ky = table([4800, 4838], tr([
    {
      w: 4800, vAlign: "top",
      content: para(run("Nơi nhận:", { b: true, i: true, sz: 22 })) + ["- Tổ chức FHF", "- SYT tỉnh Vĩnh Long", "- Lưu: VT, KHTH."].map((t) => para(run(t, { sz: 20 }))).join(""),
    },
    {
      w: 4838, vAlign: "top",
      content: para(run("GIÁM ĐỐC", { b: true }), "center") + para(run("(Ký tên, đóng dấu)", { i: true, sz: 22 }), "center") + para("") + para("") + para("") + para(run(KY_TEN, { b: true }), "center"),
    },
  ]), false);

  const body =
    head +
    para("", "center", 0, 120) +
    para(run("BÁO CÁO SỐ LIỆU KHÁM SÀNG LỌC", { b: true, sz: 26 }), "center") +
    para(run(`Địa điểm: ${inp.diaDiem}`, { b: true, sz: 26 }), "center", 0, 160) +
    bang +
    para("", "left", 0, 120) +
    ky;

  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="850" w:right="1134" w:bottom="850" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`;

  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("word/document.xml", doc);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }) as Promise<Uint8Array<ArrayBuffer>>;
}
