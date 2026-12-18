// Local prompt presets. Only the assembled prompt goes to the image API.
const styles = {
  '京范儿': '老北京街巷的日常气息。灰砖青瓦的冷灰色调，少量朱红与槐绿，斜阳和树影有层次，避免堆砌旅游地标。',
  '京野范儿': '北京近郊的山野气息。取色自燕山青黛、枯草和砂岩，强调风感、开阔纵深和粗粝自然的肌理。',
  '文艺范儿': '独立文艺刊物的日常观察。柔和漫射光、低饱和配色、细微胶片颗粒，构图松弛，留出呼吸感。',
  '水墨风': '宣纸肌理，浓淡墨色分出远近，干笔勾形、湿笔晕染，以留白营造空间，少量设色。',
  '简笔画': '用少量流畅的手绘线条概括轮廓，抓住最有辨识度的动作和形状，色块简洁，背景干净。',
};

const fonts = {
  '杂志标题': '现代中文杂志标题，宋体骨架修长，横竖有粗细对比，收笔利落，字距疏密自然，主次分明。',
  '灵动手写': '灵动手写字，起收笔轻快、重心略有起伏，笔画清楚，避免过度连笔。',
  '雅致行书': '雅致行书，提按有节奏，字间呼应，保留清楚的字形，少用飞白和拖尾。',
  '现代黑体': '现代人文黑体，字面舒展，转角微圆，以字重和字距区分层次，保持利落。',
  '复古美术字': '老画报美术字，撇捺有弧度，笔画末端带少量装饰，注意字形辨识度。',
};

const aliases = new Map([
  ['京范', '京范儿'], ['京味儿', '京范儿'], ['京野范', '京野范儿'],
  ['文艺范', '文艺范儿'], ['水墨', '水墨风'], ['简笔画风', '简笔画'],
]);

export function listStyles() {
  return { styles, fonts };
}

export function visualStyle(value) {
  if (!value) return '';
  const parts = value.split(/[+＋]/);
  let expanded = false;
  const result = parts.map(part => {
    const name = part.trim();
    const key = aliases.get(name) ?? name;
    if (!Object.hasOwn(styles, key)) return name;
    expanded = true;
    return key + '，' + styles[key];
  }).filter(Boolean).join('；');
  return expanded ? result : value.trim();
}

export function typography(value) {
  const name = value?.trim();
  if (!name) return '';
  return Object.hasOwn(fonts, name) ? fonts[name] : name;
}

export function styledPrompt(prompt, values) {
  const style = visualStyle(values.style);
  const font = typography(values.font);
  return [
    prompt,
    style && '画面风格：' + style,
    font && '仅对要求展示的文字应用以下字形和排版，不额外添加文字：' + font,
  ].filter(Boolean).join('\n');
}
