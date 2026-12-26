"use client";

import { useEffect, useRef } from "react";

/* Nút Back (trình duyệt / chuột / vuốt trên điện thoại) đóng cửa sổ đang mở trên cùng
   thay vì rời khỏi trang — nhờ vậy bộ lọc và danh sách phía dưới vẫn còn nguyên.

   Cách làm: khi mở, đẩy thêm một mục lịch sử (cùng URL) đánh dấu độ sâu `__modalDepth`.
   - Bấm Back → mục đó bị lấy ra → độ sâu hiện tại nhỏ hơn của cửa sổ → gọi onClose.
   - Đóng bằng nút X / Esc → tự history.back() để gỡ mục đã đẩy, không để lại "rác" lịch sử.
   Cửa sổ lồng nhau (danh sách → chi tiết bệnh nhân) mỗi lớp một độ sâu, Back đóng từng lớp. */

const KEY = "__modalDepth";
/* Chế độ Strict Mode (dev) gắn–gỡ–gắn lại effect: hoãn history.back() một nhịp để
   lần gắn lại dùng lại mục lịch sử cũ thay vì đẩy mục mới rồi bị back đóng nhầm. */
const backDangCho = new Map<number, ReturnType<typeof setTimeout>>();

const doSauHienTai = (): number => {
  const s = typeof window !== "undefined" ? window.history.state : null;
  return typeof s?.[KEY] === "number" ? s[KEY] : 0;
};

export function useBackToClose(open: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;

    let doSau: number;
    const hienTai = doSauHienTai();
    const cho = backDangCho.get(hienTai);
    if (cho !== undefined && hienTai > 0) {
      // Gắn lại ngay sau khi vừa gỡ (Strict Mode) → dùng lại mục cũ.
      clearTimeout(cho);
      backDangCho.delete(hienTai);
      doSau = hienTai;
    } else {
      doSau = hienTai + 1;
      window.history.pushState({ ...(window.history.state || {}), [KEY]: doSau }, "");
    }

    let dongDoBack = false;
    const onPop = () => {
      if (doSauHienTai() < doSau) {
        dongDoBack = true;
        onCloseRef.current();
      }
    };
    window.addEventListener("popstate", onPop);

    return () => {
      window.removeEventListener("popstate", onPop);
      if (dongDoBack) return;
      // Đóng bằng nút/Esc: gỡ mục lịch sử của mình (nếu vẫn đang đứng ở đó — đã chuyển trang thì thôi).
      const t = setTimeout(() => {
        backDangCho.delete(doSau);
        if (doSauHienTai() === doSau) window.history.back();
      }, 0);
      backDangCho.set(doSau, t);
    };
  }, [open]);
}
