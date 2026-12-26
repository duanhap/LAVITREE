/**
 * Bài viết có lúc chứa công thức kiểu LaTeX, ví dụ "$10^7\text{ CFU/g}$". Trang không vẽ công thức nên người trồng
 * thấy ký hiệu thô (UAT 26/12). Đổi sang chữ thường: "10⁷ CFU/g". Chỉ đụng tới đoạn nằm giữa hai dấu $ có ký hiệu công thức.
 */
const SUPER: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻', '+': '⁺',
};
const SYMBOL: Record<string, string> = {
  times: '×', cdot: '·', pm: '±', le: '≤', leq: '≤', ge: '≥', geq: '≥', approx: '≈', circ: '°', mu: 'µ', to: '→', rightarrow: '→',
};
const FORMULA = /\$([^$\n]*(?:\\[a-zA-Z%]|\^)[^$\n]*)\$/g;

export function formulaToText(text: string): string {
  if (!text.includes('$')) return text;
  return text.replace(FORMULA, (_all, inner: string) =>
    inner
      .replace(/\\(?:text|mathrm|mathbf|textbf)\s*\{([^{}]*)\}/g, '$1')
      .replace(/\^\{?\s*\\circ\s*\}?/g, '°')
      .replace(/\^(?:\{([-+]?\d+)\}|([-+]?\d+))/g, (_m, a?: string, b?: string) => [...(a ?? b ?? '')].map((c) => SUPER[c]).join(''))
      .replace(/\\%/g, '%')
      .replace(/\\[,;: ]/g, ' ')
      .replace(/\\([a-zA-Z]+)/g, (all, name: string) => SYMBOL[name] ?? all)
      .replace(/ {2,}/g, ' ')
      .trim()
  );
}
