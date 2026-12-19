import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { reserveOutputs } from './outputs.mjs';
import { listStyles } from './styles.mjs';

const styles = listStyles().styles;

// Sky, distant ridge, near ridge, water, sun, dark detail, rendering technique.
const designs = {
  '财经杂志': ['#d9c9a7','#657069','#243739','#43565d','#f9e7ba','#172729','editorial'],
  '品牌极简': ['#f5eee1','#e4d6c5','#d1d0bc','#eae3d6','#c8714e','#575a47','minimal'],
  '时尚大片': ['#e46e75','#2e4364','#242244','#b13d65','#ffd396','#211833','hardLight'],
  '商业静物': ['#ddd2bb','#a3b6a2','#497d70','#9eada1','#fff6db','#39493e','softLight'],
  '瑞士平面': ['#f5ede1','#c9c8b3','#20252a','#e5dbcb','#e23b32','#20252a','grid'],
  '艺术拼贴': ['#e3d4b8','#c17d5c','#355656','#87a096','#edbe62','#263539','collage'],
  '人文纪实': ['#e0d2ae','#a3a793','#485849','#879487','#f7e7c6','#333b31','documentary'],
  '电影感': ['#393b59','#73596a','#242546','#3d3e69','#ffbf80','#1d203a','cinema'],
  '复古胶片': ['#e3c299','#c0ab89','#557a73','#719193','#ffe2a9','#3e635b','film'],
  '文艺范儿': ['#f1ded3','#c9a6a0','#637071','#9cabab','#f8eddf','#566064','quiet'],
  '日系清透': ['#e6f5f4','#b5dad4','#92bc8b','#c9e6dd','#fffff6','#467d69','clear'],
  '黑白街拍': ['#e7e7e7','#aaa','#434343','#b4b4b4','#fff','#151515','monochrome'],
  '新中式': ['#f2e6cd','#b3b0a0','#626b5b','#ccc7b2','#ce633d','#473929','window'],
  '水墨风': ['#f3efe4','#c5c4b7','#626660','#dddcd0','#b4483d','#303731','ink'],
  '青绿山水': ['#e8dec3','#709e97','#286971','#91b5a3','#ead097','#314951','mineral'],
  '工笔重彩': ['#ecd7af','#8b9d7e','#657d6c','#bcc29e','#d37d55','#543c32','fineLine'],
  '国潮插画': ['#f0d6a2','#8bbbaf','#215e65','#77a998','#df613f','#253d42','pattern'],
  '传统剪纸': ['#f7eacb','#bb292b','#bb292b','#f7eacb','#bb292b','#f7eacb','papercut'],
  '透明水彩': ['#fcf3e3','#b8c9ab','#79a9a2','#b8d1c3','#efbaa2','#477c79','wash'],
  '彩铅绘本': ['#f6e3ba','#cbb0b4','#8aa47e','#b6caba','#dfa45e','#695b58','pencil'],
  '简笔画': ['#faf3e3','#faf3e3','#faf3e3','#faf3e3','#e7a258','#3a413e','outline'],
  '扁平插画': ['#e4e8ca','#97b4af','#327d6e','#8bb9ae','#fbab69','#295254','flat'],
  '厚涂油画': ['#be9174','#ad786d','#5a6153','#687e82','#ecc771','#394d49','oil'],
  '美式漫画': ['#f5dc92','#ea9951','#428881','#66abab','#f7b348','#232833','comic'],
  '京范儿': ['#dfd4bd','#a6a89a','#6a7868','#afb5a8','#c45645','#484744','brick'],
  '京野范儿': ['#e8d9c0','#9da9a9','#54676d','#94abab','#f0c28d','#5b554b','wild'],
  '海派复古': ['#d3ae77','#797b60','#2b6258','#689080','#e9c180','#6e323a','deco'],
  '港风霓虹': ['#252334','#5d3c55','#242c42','#394059','#ff9a9b','#191c32','neon'],
  '江南烟雨': ['#e8e7db','#bac4bb','#77938e','#c6d1c9','#dfc4a8','#495f5b','rain'],
  '旅行海报': ['#efcf99','#d88f60','#547f77','#75a49b','#f7e7b8','#305b58','poster'],
  '未来科技': ['#151f35','#406580','#284260','#3b6880','#a6edf4','#e4ffff','technical'],
  '赛博朋克': ['#1c1336','#682d71','#251e53','#454483','#ff79c9','#4ae2f1','cyber'],
  '等距插画': ['#ebe6f1','#afc3b9','#88af96','#77b3c8','#f5bf7d','#605477','isometric'],
  '黏土定格': ['#d5b5dc','#b0a7ca','#729d85','#90b5bc','#f0bd7d','#4c706b','clay'],
  '纸雕剧场': ['#efceaa','#b4b5a9','#588681','#8aa4a1','#f3ba78','#3d6467','paper'],
  '像素艺术': ['#282b4f','#655575','#437570','#375a79','#f8ae85','#1c243d','pixel'],
};

const ridge = 'M0 176Q48 126 101 138Q141 135 179 68Q216 113 248 130Q310 110 360 173V230H0Z';
const shore = 'M0 194Q48 163 102 181Q160 199 218 164Q288 121 360 169V244H0Z';
const lake = 'M0 205Q63 183 130 209Q187 232 249 194Q306 166 360 203V252H0Z';
const pavilion = 'M224 164l25-15 15-8 13 8 25 15-13 1v19h-8v-17h-25v17h-8v-19z';
const pines = 'M42 219l10-29 11 29h-8v13h-5v-13zm17 4 9-23 11 23h-8v11h-5v-11z';
const ripples = 'M143 227h56m-95 8h65m31-19h32m39-19h23m-120 46h65';

function shape(d, fill, attrs = '') {
  return `<path d="${d}" fill="${fill}" ${attrs}/>`;
}

function scene(design) {
  const [sky, far, near, water, sun, ink, mode] = design;
  if (mode === 'isometric') return `<path d="M53 144l125-64 131 65v54l-131 63-125-64z" fill="${ink}"/>
<path d="M53 144l125-64 131 65-131 66z" fill="${near}"/>
<path d="M101 168l47-24 40 20 71-34 50 15-131 66z" fill="${water}"/>
<path d="M73 135l50-63 36 83zm60 26 54-66 28 43z" fill="${far}"/>
<g transform="translate(116 27) scale(.58)">${shape(pavilion, ink)}</g><circle cx="271" cy="64" r="18" fill="${sun}"/>`;

  if (mode === 'pixel') return `<g shape-rendering="crispEdges"><path d="M251 44h43v8h8v31h-8v8h-43v-8h-8V52h8z" fill="${sun}"/>
<path d="M0 174h24v-8h32v-16h24v-8h24v-8h24v-16h24v-16h16V86h16v8h16v16h16v16h24v16h32v-8h40v8h48v110H0z" fill="${far}"/>
<path d="M0 192h48v-8h56v8h40v8h40v-8h24v-16h32v-8h40v8h80v76H0z" fill="${near}"/>
<path d="M0 216h80v-8h40v8h40v8h56v-8h32v-8h32v-8h80v52H0z" fill="${water}"/>
<path d="M232 167h8v-8h16v-8h16v8h16v8h8v8h-8v16h-8v-16h-32v16h-8v-16h-8zM48 224h8v-16h8v16h8v8H48z" fill="${ink}"/>
<path d="M192 235h40v4h-40zm32-12h24v4h-24z" fill="${sun}" opacity=".6"/></g>`;

  if (mode === 'minimal') return `<circle cx="121" cy="101" r="30" fill="${sun}"/><path d="M20 191h320v28H20Z" fill="${water}"/>
<path d="M47 189l111-63 81 63z" fill="${far}"/><path d="M164 190l93-44 62 44z" fill="${near}"/>
<g transform="translate(130 82) scale(.48)">${shape(pavilion, ink)}</g>`;

  const angular = ['grid','flat','poster','hardLight','technical','cyber'].includes(mode);
  const mountain = angular ? 'M0 180L102 139 129 149 178 69 212 110 249 135 306 122 360 168V234H0Z' : ridge;
  const contour = ['fineLine','outline','comic','pattern'].includes(mode) ? `stroke="${ink}" stroke-width="${mode === 'fineLine' ? '.8' : '2.4'}" stroke-linejoin="round"` : '';
  const layerEffects = {
    clay: 'filter="url(#soft-shadow)"',
    paper: 'filter="url(#paper-shadow)"',
    wash: 'filter="url(#bleed)" opacity=".7"',
    ink: 'filter="url(#bleed)" opacity=".82"',
    rain: 'opacity=".68"',
  };
  const effect = layerEffects[mode] ?? '';
  const gradient = ['cinema','clear','quiet','documentary','film','softLight','neon','cyber','technical','clay'].includes(mode);
  const skyFill = gradient ? 'url(#sky)' : sky;
  const cx = ['hardLight','monochrome','wild','oil','film'].includes(mode) ? 72 : ['clear','quiet','wash','ink'].includes(mode) ? 242 : 292;
  const sunRadius = ['cinema','hardLight','film'].includes(mode) ? 35 : ['rain','ink'].includes(mode) ? 12 : 24;
  const detail = {
    editorial: `<path d="M16 32h84v4H16zm0 10h49v2H16z" fill="${ink}" opacity=".8"/><path d="M286 178l56 62h-22l-52-62z" fill="${ink}" opacity=".25"/>`,
    hardLight: `<path d="M259 179l-102 69h67l56-69z" fill="${ink}" opacity=".6"/>`,
    softLight: `<ellipse cx="258" cy="181" rx="63" ry="22" fill="${sun}" opacity=".22" filter="url(#bleed)"/>`,
    grid: `<path d="M20 30v77m16-77v49m16-49v77m16-77v49m-49-49h91" fill="none" stroke="${ink}" stroke-width="1.5"/>`,
    collage: `<path d="M0 52l38 5 59-13 16 33-10 32-28-10-40 11L0 101z" fill="url(#grain)" opacity=".5"/><path d="M0 231l45-10 41 8 65-11 115 22 94-18v30H0Z" fill="${sky}"/>`,
    documentary: `<circle cx="102" cy="224" r="3" fill="${ink}"/><path d="M102 228v8m0-5-5 4m5-1 4 5" stroke="${ink}" stroke-width="2"/>`,
    cinema: `<path d="M0 24h360v11H0zm0 215h360v13H0z" fill="${ink}"/><path d="M0 73q31 69 0 135z" fill="${ink}"/>`,
    film: `<rect x="10" y="27" width="340" height="219" rx="12" fill="none" stroke="${ink}" opacity=".6" stroke-width="7"/><path d="M322 26v219" stroke="${sun}" opacity=".45"/>`,
    quiet: `<path d="M28 82q28-4 81 0m-67 8q22-3 38 0" fill="none" stroke="${sun}" stroke-width="1.5"/>`,
    clear: `<path d="M28 118q46-13 82-1m-66 10q100-6 128-4" fill="none" stroke="${sun}" stroke-width="4" opacity=".75"/>`,
    monochrome: `<path d="M0 28h79L0 150zm0 224l184-52L84 252z" fill="${ink}"/>`,
    window: `<circle cx="183" cy="140" r="125" fill="none" stroke="${ink}" stroke-width="32"/><path d="M0 22h360v8H0zm0 218h360v12H0z" fill="${ink}"/>`,
    ink: `<path d="M20 110l29-5 46 8m26-4h52" fill="none" stroke="${near}" opacity=".3"/><rect x="318" y="39" width="12" height="14" fill="${sun}"/>`,
    mineral: `<path d="M156 111l24-33 24 39 24 13m-91 16 48-34 19 29 30 13m-9 27q57-28 107-11" stroke="${sun}" fill="none" opacity=".8"/>`,
    fineLine: `<path d="M57 230q12-47 19-59m-13 44q-11-3-14-10m19 3q13-6 15-13m-10-9q-13-4-14-11" fill="none" stroke="${ink}" stroke-width="1"/>`,
    pattern: `<path d="M15 77h64q10 0 10-8T78 61q-5-15-19-12-10 1-15 13H24q-9 3-9 15zm287 29h43m-42 8h52" stroke="${ink}" stroke-width="2" fill="none"/>`,
    papercut: `<path d="M0 200q64-39 129 2t113-20 118 2h-22q-49-16-104 9t-116 17Q57 195 0 216zM147 110l31-33 33 43-33-17z" fill="${sky}"/>`,
    wash: `<path d="M9 139q56-33 109-14t93-4" fill="none" stroke="${far}" stroke-width="8" opacity=".4" filter="url(#bleed)"/>`,
    pencil: `<path d="M15 185q43-40 94-31m38 18 36-33 28 25" fill="none" stroke="${ink}" opacity=".6" stroke-dasharray="1 3" stroke-width="9"/>`,
    outline: `<path d="M76 90q7-8 13 0 5-9 13-3M124 64q6-5 10 0 3-5 10-4" fill="none" stroke="${ink}" stroke-width="2"/>`,
    oil: `<path d="M112 140l48-29 15-21m-4 35 30-14 21 18m-164 64 47-11m60 49 75-10m-122 23 59-5" stroke="${sun}" stroke-width="6" opacity=".48" stroke-dasharray="9 1 5 3" fill="none"/>`,
    comic: `<path d="M15 41l109 57M3 65l107 42M354 65l-89 41M332 29l-67 64" stroke="${ink}" stroke-width="2"/>`,
    brick: `<path d="M0 173h62v12H44v67H0z" fill="${ink}"/><path d="M2 200h40m-40 13h40m-40 13h40m-30-39v13m18 0v13m-18 0v13" stroke="${far}"/><path d="M9 232h24v20H9z" fill="${sun}"/>`,
    wild: `<path d="M8 245l30-24 37 14 24-5 32 22H0z" fill="${sun}"/><path d="M58 244l-6-19m9 15 7-10m-45 11-5-13" stroke="${ink}" stroke-width="1.6"/>`,
    deco: `<path d="M14 247V94Q14 40 75 36h210q61 4 61 58v153m-319-2V95q0-43 51-46h204q51 3 51 46v150" stroke="${sun}" stroke-width="3" fill="none"/>`,
    neon: `<path d="M237 162l27-19 30 20m-29 14h17m-69 41h58m-47 7h64" stroke="${sun}" fill="none" filter="url(#bleed)" stroke-width="3"/>`,
    rain: `<path d="M32 73l-12 31m33-14-9 26m75-43-10 32m180-3-10 28m46-48-12 37M20 172q107-23 176-9t157-1" stroke="${ink}" opacity=".29" fill="none"/>`,
    poster: `<path d="M10 34h340v206H10z" fill="none" stroke="${sun}" stroke-width="5"/><path d="M18 223l27-14 36 3 25 28H18z" fill="${ink}"/>`,
    technical: `<path d="M17 95V44h75m176 0h75v51m0 83v54h-75m-176 0H17v-54m50 10 70-50 42-49 49 46m57-72h-17m8-8v17" stroke="${sun}" stroke-width="1" fill="none"/>`,
    cyber: `<path d="M208 152h14v-23h10v16h9v13m64 12v-25h9v-25h12v30h15v-19h16" stroke="${sun}" stroke-width="2" fill="none"/><path d="M174 235h129m-83-9h97m-96-13h25" stroke="${ink}" stroke-width="1.8" opacity=".8"/>`,
    clay: `<ellipse cx="276" cy="59" rx="11" ry="4" transform="rotate(-34 276 59)" fill="#fff" opacity=".35"/>`,
    paper: `<path d="M14 53q21-26 40 0 22-13 35 7H8z" fill="${sky}" stroke="${far}" filter="url(#paper-shadow)"/>`,
  };

  const texture = ['collage','film','pencil','oil','comic','wash'].includes(mode);
  return `
<defs>
  <linearGradient id="sky" x1="0%" x2="0%" y1="0%" y2="100%"><stop stop-color="${sky}"/><stop offset="1" stop-color="${far}"/></linearGradient>
  <filter id="soft-shadow"><feDropShadow dx="1" dy="4" stdDeviation="4" flood-color="${ink}" flood-opacity=".32"/></filter>
  <filter id="paper-shadow"><feDropShadow dx="2" dy="3" stdDeviation="1" flood-color="${ink}" flood-opacity=".5"/></filter>
  <filter id="bleed"><feGaussianBlur stdDeviation="1.25"/></filter>
  <pattern id="grain" width="7" height="6" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".6" fill="${ink}"/><circle cx="5" cy="3" r=".4" fill="${ink}"/></pattern>
</defs>
<rect width="360" height="252" fill="${skyFill}"/>
<circle cx="${cx}" cy="78" r="${sunRadius}" fill="${sun}" ${effect}/>
${shape(mountain, far, contour + ' ' + effect)}
${shape(shore, near, contour + ' ' + effect)}
${shape(lake, water, contour + ' ' + effect)}
${shape(pavilion, ink)}
${shape(pines, ink)}
${shape(ripples, 'none', `stroke="${mode === 'papercut' ? near : sun}" stroke-width="1.7" opacity=".72"`)}
${detail[mode] ?? ''}
${texture ? '<rect width="360" height="252" fill="url(#grain)" opacity=".25"/>' : ''}`;
}

export function renderStyleCard(name) {
  if (typeof name !== 'string' || !Object.hasOwn(styles, name) || !Object.hasOwn(designs, name)) {
    throw new Error('未知画风，请从 --list-styles 选择名称。');
  }
  // Preset names are trusted static catalog keys.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="304" viewBox="0 0 360 304" role="img" aria-labelledby="title">
<title id="title">${name} · 山水风格示意</title>
<rect width="360" height="252" fill="${designs[name][0]}"/>
<defs><clipPath id="canvas"><rect width="360" height="252"/></clipPath></defs>
<g clip-path="url(#canvas)">${scene(designs[name])}</g>
<rect y="252" width="360" height="52" fill="#f8f5ee"/>
<text x="18" y="283" fill="#23282b" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="20" font-weight="600">${name}</text>
<text x="342" y="283" fill="#575a57" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="11" text-anchor="end">山水风格示意</text>
</svg>\n`;
}

export async function writeStyleCards(names, directory) {
  const requested = [...new Set(names?.length ? names : Object.keys(styles))];
  const dir = path.resolve(directory);
  const cards = requested.map(name => ({ svg: renderStyleCard(name), output: path.join(dir, name + '.svg') }));
  await mkdir(dir, { recursive: true });
  const outputs = cards.map(({ output }) => output);
  const release = await reserveOutputs(outputs);
  try {
    for (const { svg, output } of cards) await writeFile(output, svg, { flag: 'wx' });
    return outputs;
  } finally {
    await release();
  }
}
