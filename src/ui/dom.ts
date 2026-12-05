// 界面层的小工具：创建元素、数字与时间格式化。
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/** 只在内容变化时写 DOM，避免每帧重复赋值 */
export function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

export function setClass(el: HTMLElement, name: string, on: boolean): void {
  if (el.classList.contains(name) !== on) el.classList.toggle(name, on);
}

/** 大数字：1.2万、3.5亿 */
export function fmt(n: number): string {
  const v = Math.round(n);
  if (v >= 1e8) return (v / 1e8).toFixed(2).replace(/\.?0+$/, '') + '亿';
  if (v >= 1e5) return (v / 1e4).toFixed(1).replace(/\.0$/, '') + '万';
  return String(v);
}

export function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

export function pct(v: number, digits = 0): string {
  return (v * 100).toFixed(digits).replace(/\.?0+$/, '') + '%';
}
