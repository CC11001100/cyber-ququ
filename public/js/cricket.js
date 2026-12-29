// 蛐蛐模型：从本地 GLB 加载（由 sculta 生成），按品种染材质并做程序化动作。
// 已核对 GLB 轴向：+X 为头尾长轴（头在 +X），+Y 为向上，脚底在 y≈0，单位米。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// 每个品种对应一份独立模型（几何本身就不同：重型宽厚/腿粗/触角短，轻型窄瘦/腿长/触角长）
const MODELS = {
  tiger: '/assets/models/cricket_tiger.glb',
  assassin: '/assets/models/cricket_assassin.glb',
  ironfrost: '/assets/models/cricket_ironfrost.glb',
};
const DEFAULT_VARIANT = 'tiger';

// 同一模型被两个品种共用：所有着色都从 palette 派生，以便染色。
// shade 是"相对 body 明度"的**部件层级倍率**（1.00 = 与 body 同亮）。
// 为什么不用 GLB 自带的 baseColor：GLB 基色是中性的 ~0.6 灰，直接乘会把所有
// 品种压成同一片低饱和灰；而且它的明度与这里的 shade 表达的是同一件事，
// 两处都乘就是双重压暗。所以 GLB 基色只当"记录"用，部件层级唯一来源是这张表。
export const MATERIAL_RULES = {
  body:     { role: 'body',   shade: 1.00, rough: 0.60, metal: 0.10, bump: 'scale' },
  pron:     { role: 'body',   shade: 0.86, rough: 0.46, metal: 0.16, bump: 'scale', gloss: 0.5 },
  head:     { role: 'body',   shade: 0.94, rough: 0.62, metal: 0.10, bump: 'scale' },
  // 腹节棱线（T9）：role 仍是 body，但 shade 由 0.55 提到 1.35 —— **亮环**。
  //
  // 为什么必须反过来：真实蟋蟀的腹节后缘是**硬化凸脊**，凸起 0.1~0.2mm，受到
  // 腹侧来光时比周围软腹面更亮；而 shade 0.55 让它比体色暗 45%，在 vent 视角下
  // 与被打亮的腹面**同向**趋同（实测棱线 p50 只有腹面的 1/2，二值化后棱线比
  // 腹面还暗，9 条节线读成一片"更暗的糊斑"）。改成亮环后棱线比腹面亮 1.4~1.6 倍，
  // 「9 条」才读得出来。数值由 scripts/check-abdomen-visibility.mjs 标定：
  // 再低（1.20 以下）腹底窄带里棱线与腹面对比 < 1.3；再高（1.45 以上）tiger 的
  // 腹底窄带出现 ≥250 的过曝像素（4.4%），铁甲更到 5%。
  ridge:    { role: 'body',   shade: 1.35, rough: 0.68, metal: 0.08, bump: 'scale',
              // 亮边：硬化棱线上的高频反光。没有它就只有"整体亮一档"，在腹面
              // 本身已经接近 45 亮度时只剩 1.2 倍对比；加上自发光后棱线自带
              // 一道不随光照角度消失的亮脊（实测把对比抬到 1.5~1.7，且三款
              // 都无过曝像素）。数值 0.14 是扫描定的：0.20 时对照度接近体色
              // 反超（对比掉回 1.5），0.10 以下在 tiger 上只有 1.2 倍。
              glow: { color: '#ffd8a8', strength: 0.14 } },
  // 颈膜（neck）仍走这一档。它和棱线同属 spine 材质族（material-check 的
  // FAMILY_PARTS 把 neck 与 abd_ring_* 归在一起），但颈膜是深色窄环、不需要
  // 亮边，所以规则对象与 ridge 分开、shade 保持原来的 0.55。
  spine:    { role: 'body',   shade: 0.55, rough: 0.70, metal: 0.06, bump: 'scale' },
  eye:      { role: 'eye',    shade: 1.00, rough: 0.10, metal: 0.55 },
  antenna:  { role: 'body',   shade: 0.62, rough: 0.80, metal: 0.02 },
  cerci:    { role: 'body',   shade: 0.66, rough: 0.78, metal: 0.02 },
  leg:      { role: 'body',   shade: 0.72, rough: 0.74, metal: 0.04 },
  wing:     { role: 'wing',   shade: 1.00, rough: 0.42, metal: 0.22, bump: 'wing', gloss: 0.7 },
  // 眼缘：复眼与头壳之间的交界圈。比体色略亮 + 低粗糙度，游戏尺度下这圈
  // 高光就是"眼睛有眼眶"的唯一线索（全暗色会被头壳的阴影吞掉）
  rim:      { role: 'body',   shade: 1.18, rough: 0.30, metal: 0.22, gloss: 0.75 },
  // 口器硬片（上颚基节）：与齿尖同族但更亮一档，齿尖才显形
  tooth:    { role: 'body',   shade: 0.45, rough: 0.34, metal: 0.30 },
  // 角膜（T8）：复眼外那层亮壳。role 仍走 eye，但**开顶点色**（见 tint 里
  // 靠 cornea 单独判断）：它需要那层纵向渐变才会有"球面玻璃"的体积感，
  // 而眼珠本身关掉顶点色是为了不被渐变吞成纯黑。
  //
  // shade 1.40 是实测定的，不是拍脑袋：face 特写（zoom 0.30）下统计
  // 「眼部像素 p99 / 周围头壳 p99」，shade 1.00 时 ironfrost 只有 1.13（头壳
  // 自己就有一片大高光，基准被抬高），1.50 时 1.26、1.40 时约 1.24——
  // 验收线是 1.20，取 1.40 让三款都留有余量。再往上（1.65）只会让壳接近
  // 纯白壳、丢掉"玻璃"的读法。
  cornea:   { role: 'eye',    isCornea: true, shade: 1.40, rough: 0.08, metal: 0.18, gloss: 1.0 },
  // 甲质角突（T11，仅铁甲霜虬）：额冠上一对硬壳挑角。半透明/近黑的眼材质
  // 不适用 —— 角突要读成「甲」，最亮的位置就该在头顶。shade 1.10 略高于体色
  // 一档（甲面反光比软体壳强），rough 0.34 让高光沿弧线拉成一道而不是散开。
  // metal 只给 0.16：场景没有 envMap（见下方品种覆盖的警告），再高会抽干
  // diffuse 变黑。bump 'scale' 配 unwrap：角突在 face 视角占 1500+ 像素，
  // 没有表面起伏会读成一根光滑塑料棒。
  //
  // T13 补充 glow：T11/T12 只验证了角突「挑得够高」，没验证它「亮不亮」。
  // 游戏机位（46°俯视 + 无 envMap）实测角突本体 mean 只有 60.5（头壳 p50 101、
  // 躯干 mean 109.9），招牌特征黑成一根细挂在头壳阴影里。纯材质参数改不动
  // 这件事 —— 列表实测：rough 0.34→0.16、metal 0.16→0.04 只从 60.5 抬到 62.5
  // (±2)，因为方向光在 46° 掠射下本就不打在朝上的硬锥面上。真正的解法是
  // 「霜光」本体发光：0.16 的冷白自发光把角突抬到 mean 119.8 / p50 116
  // （头壳 p50 的 119%、躯干 mean 的 109%），且亮区仍集中在角突轮廓内
  // （高光像素只从全模的 972 涨到 985 个，没有外泄成光斑）。
  //
  // 为什么用自发光而非改体色（乘亮 1.5 也能达标）：角突在疼痛苦变（main.js
  // 的 rig.flash 会按帧覆盖 emissive）时与棱线的亮脊用的是同一条通道 ——
  // 这样「甲面常亮」和「挨打闪烁」不会变成两套互相覆盖的材质。颜色取暖白
  // 而非体色：与 T9 棱线的亮脊同一理由 —— 拾色须比周围壳面更白才读得出来。
  horn:     { role: 'body',   shade: 1.10, rough: 0.34, metal: 0.16, bump: 'scale',
              glow: { color: '#e8f4ff', strength: 0.16 } },
};

// ---- 品种专属覆盖：三款在游戏光源下必须能一眼区分 ----
// 只覆盖"手感"参数（rough/metal/gloss），**不覆盖 shade**：
// 部件层级是几何语义，三款应当一致；品种差异体现在表面反射上。
//
// ⚠ 场景里**没有环境贴图**（renderer.js 只有 4 盏方向光 + 半球光 + 聚光 +
// 2 盏点缀点光）。PBR 的 metalness 表达的是"反射环境"，没有 envMap 时
// 高 metal 只会把 diffuse 抽干 → 物件直接黑成剪影（T7 第一版铁甲霜虬
// metal 0.16 就整只发黑，截图 top 差异 15% 就是这么来的）。
// 所以**品种差异只能走 roughness**（roughness 决定高光锐利度，不依赖 envMap）：
//   tiger      厚几丁质、蜡质微光：中等粗糙 + 微弱金属（0.03~0.08 够出丁点暖高光）
//   assassin   光滑鞘翅 + 哑光体壳：翅面近似镜面，体壳完全不反光
//   ironfrost  霜甲硬高光：全族低粗糙（锐利高光 = 甲面感），金属只给眼缘
export const VARIANT_RULES = {
  tiger: {
    _body: { rough: 0.56 },
    _wing: { rough: 0.38, gloss: 0.60 },
    _leg:  { rough: 0.70 },
  },
  assassin: {
    _body: { rough: 0.74 },
    _wing: { rough: 0.22, gloss: 1.00, metal: 0.06 },
    _leg:  { rough: 0.84 },
    _eye:  { rough: 0.06, metal: 0.30 },
    _pron: { rough: 0.34 },
    _rim:  { rough: 0.20, gloss: 0.9 },
  },
  ironfrost: {
    _body: { rough: 0.30 },
    _wing: { rough: 0.28, gloss: 0.90 },
    _leg:  { rough: 0.42 },
    _head: { rough: 0.26 },
    _pron: { rough: 0.24 },
    _rim:  { rough: 0.16, metal: 0.30, gloss: 1.0 },
    // 棱线比铁甲主体略软一档：它是 0.085mm 的细管，太光滑会在掠射光下
    // 变成一条硬高光反白，反而看不出"一圈节线"的形状。
    _ridge: { rough: 0.60 },
    // 细长附肢不跟着拉低粗糙度：触角/尾须只有几像素宽，低粗糙度只会变成
    // 一条硬高光反白，反而看不出形状。这里比铁甲主体略软，保持细线可辨。
    _antenna: { rough: 0.62 },
    _cerci:   { rough: 0.60 },
    _tooth:   { rough: 0.30, metal: 0.34 },
    // 角突（T13）：铁甲全族的「甲面感」= 低粗糙锐利高光（_body 0.30 / _head 0.26 /
    // _pron 0.24 / _rim 0.16）。角突是头顶的甲质块，却曾漏了这一项，落回基值
    // rough 0.34 / metal 0.16 —— 比头壳更哑、更像塑料，和周围甲面不是一个质感。
    // 补成与 _head 同档（0.22，略锐于头壳）、metal 降到 _body 同量级 0.04：
    // 无 envMap 场景里 metal 只抽干 diffuse，不带来反射。注意这里的取值是
    // 「贴齐族」而非「提亮」：亮度靠 horn 规则的 glow（霜光）达成，这里只守住
    // 「角突与头壳同一套手感」这条材质一致性契约 —— material-check 会逐族比对。
    _horn:    { rough: 0.22, metal: 0.04 },
  },
};
// 品种覆盖的查找键 = 材质族（body/wing/leg/eye/head/rim/spine/…）。
// 品种表写成 _xxx 前缀形式，避免和部件名混淆；这里统一剥前缀。
function variantRule(variant, family) {
  const table = VARIANT_RULES[variant];
  if (!table) return null;
  return table['_' + family] ?? null;
}

// 部件名 → 材质规则（含品种覆盖）。页面里 buildRig 用它，检查脚本
// （material-check / check-eye）也直接 import 这一份 —— 不在测试里另抄映射。
export function ruleFor(partName, variant) {
  const base = String(partName || '').replace(/_?(fore|mid|hind)(_l|_r)?$/, '').replace(/_l$|_r$/, '');
  // family = 这张表里的键名（body/wing/leg/spine/…）；品种覆盖按它查，
  // 不能按 rule.role 查 —— role 只有 body/wing/eye 三种，腿和尾须都会被
  // 当成 body；T7 第一版就是这么写的，实测 femur 的 rough 拿到 0.56（应为 0.70），
  // 三款品种的腿/尾须/前胸差异全被静默吃掉。
  const resolve = (rule, family) => {
    if (!rule) return rule;
    const ov = variantRule(variant, family);
    return ov ? Object.assign({}, rule, ov) : rule;
  };
  if (MATERIAL_RULES[partName]) return resolve(MATERIAL_RULES[partName], partName);
  const n = String(partName || '');
  // tspur（胫节距刺）/ claw（跗爪）同样是足部附件，别漏在正则外 ——
  // 漏掉就会静默 fallback 成体色，animation-check 的材质断言会抓住。
  if (/^(coxa|femur|knee|tibia|ankle|tarsus|spur|tspur|claw)_/.test(n)) return resolve(MATERIAL_RULES.leg, 'leg');
  // 腹节棱线（T9）：走 ridge 而不是 spine。neck 仍走 spine（同一族表项、
  // 同一套 rough/metal），但棱线要额外的亮环 + 亮边，见 ridge 的注释。
  // family 仍传 'spine' —— material-check 的 FAMILY_PARTS 把 neck 与
  // abd_ring_* 归在 spine 族，族归属不能改；只换规则对象。
  // 腹节棱线（T9）：走 ridge 而不是 spine。neck 仍走 spine（同一族表项、
  // 同一套 rough/metal），但棱线要额外的亮环 + 亮边，见 ridge 的注释。
  // family 传 'ridge'：T9 起棱线是独立材质族（material-check 的 FAMILY_PARTS
  // 把 neck 归 spine、abd_ring_* 归 ridge）。传 'spine' 会让铁甲的 _spine 覆盖
  // （rough 0.46，为哑光颈膜定的）静默套到棱线上 —— 棱线不是哑光表面，
  // 它要的是硬凸脊的手感，被覆盖后整族手感断言就会对不上设计表。
  if (/^abd_ring_/.test(n)) return resolve(MATERIAL_RULES.ridge, 'ridge');
  // 口器：上颚基节用深色硬片，齿尖单独更暗一档（否则咬合处会糊成一片）
  if (/^mand_(l|r)_tooth$/.test(n)) return resolve(MATERIAL_RULES.tooth, 'tooth');
  if (/^(mand_|clypeus)/.test(n)) return resolve(MATERIAL_RULES.pron, 'pron');
  // 下颚须 / 下唇须：触角式细长附肢
  if (/^(palp_|lab_)/.test(n)) return resolve(MATERIAL_RULES.antenna, 'antenna');
  // 眼缘环：复眼外的那圈暗色边
  if (/^eye_rim_/.test(n)) return resolve(MATERIAL_RULES.rim, 'rim');
  // 单眼：三颗小珠，与复眼同材质
  if (/^ocellus/.test(n)) return resolve(MATERIAL_RULES.eye, 'eye');
  // T11 甲质角突（horn_l_base/horn_l_tip/horn_r_base/horn_r_tip，仅铁甲霜虬）。
  // **必须显式分支**：下面最后一行 fallback 会剥 `_l$|_r$`，`horn_l_base` 剥不掉
  // 后缀、`horn_l_tip` 也剥不掉，于是 base 会变成 `horn_l_base` 查不到 → 静默落回
  // body 族（甲面高光变成软体壳手感，角突与头壳同材质、整只脑袋糊成一块）。
  // 这里在原始名 `n` 上匹配，先于末尾的别名剥后缀逻辑生效。
  if (/^horn_/.test(n)) return resolve(MATERIAL_RULES.horn, 'horn');
  // T8 角膜（cornea_l/cornea_r）**不需要**单独分支：剥掉 _l/_r 后 base 就是
  // 'cornea'，末尾的 `MATERIAL_RULES[base]` 直接命中角膜规则，family 也传
  // 'cornea'（品种覆盖按它查）。曾经加过一条 `^cornea_(l|r)$` 的显式分支，
  // 变异验证（把它删掉）17 项断言全绿 —— 说明它只是重复，删掉以免读者以为
  // 角膜靠特殊路径才生效。

  // ---- 部件名与表键不一致的别名 ----
  // GLB 节点名来自 gen_cricket.py 的 add()，与材质表的键不是同一套词：
  //   pronotum（前胸背板）、neck（颈膜）、ant_l/ant_r + antbase_*（触角/触角窝）、
  //   cer_l_0..3 / cer_r_0..3（尾须分节）。
  // 这些名字原先全靠最后一行 fallback 成 body，于是前胸背板的 saddle 深色壳、
  // 颈膜的暗色、偏暗的触角与尾须全被染成默认体色 —— 轮廓层次被抹平。
  // 下面按生成器里 matop() 声明的材质对齐（sculta 的 mat 名只作记录，重染仍在这里）。
  if (n === 'pronotum') return resolve(MATERIAL_RULES.pron, 'pron');
  if (n === 'neck') return resolve(MATERIAL_RULES.spine, 'spine');
  if (/^ant_(l|r)$/.test(n)) return resolve(MATERIAL_RULES.antenna, 'antenna');
  if (/^antbase_(l|r)_(socket|scape|pedicel)$/.test(n)) return resolve(MATERIAL_RULES.antenna, 'antenna');
  if (/^cer_(l|r)_\d+$/.test(n)) return resolve(MATERIAL_RULES.cerci, 'cerci');

  return resolve(MATERIAL_RULES[base] || MATERIAL_RULES.body, base in MATERIAL_RULES ? base : 'body');
}

function tint(baseMat, rule, palette, hasUV = false) {
  const mat = baseMat.clone();
  // 复眼与我方骨架色几乎纯黑，顶点色只会让它在暗处彻底消失；其余部件开顶点色
  // 让 GLB 烘焙的纵向渐变（背亮腹暗）参与光照。
  // cornea（T8）虽然是 role=eye，却必须开顶点色：它是"玻璃壳"，需要渐变来
  // 呈现球面体积；而眼珠本身关掉顶点色是为了不被渐变吞成纯黑。这里是
  // 对角膜的单点例外，不是把 eye 族整体放开。
  const isCornea = !!rule.isCornea;
  mat.vertexColors = isCornea || rule.role !== 'eye';
  const pBody = new THREE.Color(palette.body);
  const pWing = new THREE.Color(palette.wing);
  const src = isCornea ? new THREE.Color(palette.highlight || palette.accent || palette.body)
    : rule.role === 'wing' ? pWing.clone().lerp(pBody, 0.30)
    : rule.role === 'eye' ? new THREE.Color(palette.eye || '#0c0906')
    : pBody;
  mat.color.copy(src).multiplyScalar(rule.shade ?? 1);
  mat.roughness = rule.rough ?? 0.6;
  mat.metalness = rule.metal ?? 0.1;
  // 凹凸贴图必须配 UV。T10 起 GLB 的 6 类主力部件（body/pronotum/head/neck/
  // wing_l/wing_r）带 TEXCOORD_0 + TANGENT（gen_cricket.py 里的 unwrap），
  // 其余部件（腿/触角/尾须/口器）仍然只有 COLOR_0/NORMAL/POSITION。
  // 所以仍按几何实际有没有 TEXCOORD_0 决定：没 UV 的部件挂 bumpMap 会静默
  // 失效（有代码没效果），有 UV 的才挂 —— 不写死部件名单，几何一改就自动跟随。
  //
  // bumpScale 由 scripts/check-bump.mjs 扫描标定（T7 时期的 0.0009 是"没有 UV
  // 时随手填的占位值"，实测原值几乎等于没挂：与完全去掉 bump 只差 0.198%
  // 像素）。0.001 量级在 0.65~0.8m 长的模型上位移不到 1μm，肉眼不可见。
  // 扫描结果（tiger iso / vent、ironfrost side，与无 bump 对照的像素差）：
  //   0.01 → 0.81~1.32%，0.03 → 1.70~2.22%，0.06 → 2.33~2.81%，0.12 → 2.83~3.37%
  // 取 0.03：三款三视角都稳定在 1.7% 以上（断言门槛 1%），而 0.06 以上翅面的
  // 鳞纹开始在高光里读出"砂纸感"、0.12 时腹节棱线的亮脊被噪声吃掉。
  if (rule.bump && hasUV) {
    mat.bumpMap = surfaceMap(rule.bump);
    mat.bumpScale = rule.bump === 'wing' ? 0.022 : 0.03;
  }
  mat.envMapIntensity = rule.gloss ?? 0.35;
  mat.side = THREE.DoubleSide;
  // 亮边（T9）：给"需要一道不随光照角度消失的高光脊"的部件挂自发光。
  // 只给棱线用——它是 0.085mm 半径的细管，腹侧来光是掠射，靠 roughness 拉不出
  // 稳定高光；自发光把它从"整体亮一档"变成"自带亮脊"。
  // 颜色取暖白并非体色：腹面补光 '#ffb878' 是暖橙，亮脊必须比它更白才读得
  // 出来；若取体色，tiger 的赤砂底会把亮脊染回同色系、对比反降。
  if (rule.glow) {
    mat.emissive = new THREE.Color(rule.glow.color);
    mat.emissiveIntensity = rule.glow.strength;
  }
  return mat;
}

// ---- 程序化表面细节：几丁质鳞纹 + 细毛颗粒（Canvas 生成，无外部资源） ----
const surfaceCache = {};

function surfaceMap(kind) {
  if (surfaceCache[kind]) return surfaceCache[kind];
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  // 值噪声（多倍频）
  let seed = kind === 'wing' ? 4242 : 1717;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const grid = [];
  const cell = kind === 'wing' ? 22 : 12; // 翅是宽鳞片纹，身体是细小颗粒
  const gx = Math.ceil(S / cell) + 1;
  for (let i = 0; i < gx * gx; i++) grid.push(rnd());
  const val = (x, y) => {
    const fx = x / cell, fy = y / cell;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    const tx = fx - ix, ty = fy - iy;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = grid[iy * gx + ix], b = grid[iy * gx + ix + 1];
    const c = grid[(iy + 1) * gx + ix], e = grid[(iy + 1) * gx + ix + 1];
    return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + e * sx) * sy;
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let h;
      if (kind === 'wing') {
        // 鳞片纹：沿长轴方向的条纹 + 轻微噪点
        const stripe = 0.5 + 0.5 * Math.sin((x * 0.9 + y * 0.25) * 1.1 + val(x, y) * 2.2);
        h = 0.35 + 0.4 * stripe + 0.25 * val(x * 2, y * 2);
      } else {
        // 绒毛颗粒：细碎高频
        h = 0.5 + 0.5 * (1.4 * val(x, y) - 0.7) + 0.18 * (1.4 * val(x * 3, y * 3) - 0.7);
      }
      const v = Math.max(0, Math.min(255, h * 255));
      const i = (y * S + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(kind === 'wing' ? 4 : 6, kind === 'wing' ? 4 : 6);
  tex.anisotropy = 4;
  surfaceCache[kind] = tex;
  return tex;
}

const templateCache = new Map();

export function variantModelUrl(variant) {
  return MODELS[variant] || MODELS[DEFAULT_VARIANT];
}

export async function loadAllCricketTemplates() {
  const keys = Object.keys(MODELS);
  const list = await Promise.all(keys.map((k) => loadCricketTemplate(k)));
  const out = {};
  list.forEach((t) => (out[t.variant] = t));
  return out;
}

export async function loadCricketTemplate(variant = DEFAULT_VARIANT) {
  const key = variant in MODELS ? variant : DEFAULT_VARIANT;
  if (templateCache.has(key)) return templateCache.get(key);
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(MODELS[key]);
  const root = gltf.scene;
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const parts = [];
  let triangles = 0;
  root.traverse((o) => {
    if (o.isMesh) {
      const geo = o.geometry.clone();
      triangles += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
      parts.push({ name: o.name, geometry: geo, baseMaterial: Array.isArray(o.material) ? o.material[0] : o.material });
    }
  });
  const tpl = {
    variant: key,
    parts,
    size,
    box,
    triangles,
    groundOffsetY: -box.min.y, // 让脚正好落在 y=0
    lengthM: size.x,
    widthM: size.z,
    heightM: size.y,
  };
  templateCache.set(key, tpl);
  return tpl;
}

/**
 * 组装蛐蛐的层级：
 *   outer      —— 位置 (x,y,z) + yaw（朝向）
 *   pitchGroup —— pitch（俯仰/翻倒时用）
 *   bodyGroup  —— 模型本体（已把脚对齐到 y=0）
 */
function buildRig(template, palette, scale) {
  const pivotGroups = {};
  const outer = new THREE.Group();
  const pitchGroup = new THREE.Group();
  const bodyGroup = new THREE.Group();
  const model = new THREE.Group();
  const shared = new Map();
  const meshes = {};
  for (const part of template.parts) {
    const base = part.baseMaterial;
    const rule = ruleFor(part.name, template.variant);
    // 共享键只由「材质参数」构成，不能混进部件名 / 基材名 / uuid。
    // T7 实测：键里带 base.name 时，参数完全相同的两个部件（如 ant_l 与
    // antbase_l_socket 都走 antenna 族、shade/rough/metal 一样）会因为 GLB
    // 基材名不同各建一个实例 → 151 部件裂成 13 个实例而不是 11 个，
    // "同族共用一个材质"这条契约在总数上看不出来（13 ≤ 上限），是靠
    // scripts/material-check.mjs 逐族比对实例数才抓到的。
    const hasUV = !!part.geometry.attributes.uv;
    const key = `${rule.role}:${rule.shade}:${rule.rough}:${rule.metal}:${rule.bump || '-'}:${rule.gloss ?? '-'}:${rule.glow ? rule.glow.strength : '-'}:${hasUV ? 'uv' : 'nouv'}`;
    let mat = shared.get(key);
    if (!mat) {
      mat = tint(base, rule, palette, hasUV);
      shared.set(key, mat);
    }
    const mesh = new THREE.Mesh(part.geometry, mat);
    mesh.name = part.name;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    meshes[part.name] = mesh;
    // 翅膀必须绕"翅根"旋转：包一层枢轴组，网格反向偏移到枢轴原点
    const isWing = part.name === 'wing_l' || part.name === 'wing_r';
    if (isWing) {
      const side = part.name.endsWith('_l') ? 1 : -1;
      const rootWorld = new THREE.Vector3(0.0195, 0.0022, 0.0083 * side);
      pivotGroups[part.name] = new THREE.Group();
      pivotGroups[part.name].position.copy(rootWorld);
      mesh.position.copy(rootWorld).multiplyScalar(-1);
      pivotGroups[part.name].add(mesh);
      model.add(pivotGroups[part.name]);
    } else {
      model.add(mesh);
    }
  }
  model.position.y = template.groundOffsetY;
  bodyGroup.add(model);

  // 描边：给每个网格套一层"放大的背面壳"（经典 inverted-hull outline）。
  // 目的：在游戏实际尺度（体长约 200px）下，让蛐蛐从暖色砂地上跳出来。
  // 只渲染背面 + 纯色，不影响内部材质细节。
  const outlineColor = new THREE.Color(palette.accent || palette.body).lerp(new THREE.Color('#000000'), 0.55);
  const outlineMat = new THREE.MeshBasicMaterial({
    color: outlineColor,
    side: THREE.BackSide,
    depthWrite: true,
    transparent: false,
  });
  // 外扩量：世界单位。体长 33mm 下 0.35mm ≈ 1% 体长，足够形成 1~2 像素的描边
  const OUTLINE_EXPAND = 0.00035;
  const outlineParts = [];
  // 只给"剪影相关"的部件做描边：躯干/头/翅/背板决定轮廓，
  // 腿和触角太细（描边只会变成一团黑），跳过可省约 60% 的额外几何。
  const OUTLINE_PARTS = /^(body|head|pronotum|neck|wing_|clypeus|mand_|abd_)/;
  for (const part of template.parts) {
    if (!OUTLINE_PARTS.test(part.name)) continue;
    const base = part.geometry;
    const g = base.clone();
    // 沿顶点法线外扩固定距离（比统一缩放更稳定：对触角这类细长件也有效）
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    if (pos && norm) {
      const p = new THREE.Vector3();
      const n = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i);
        n.fromBufferAttribute(norm, i);
        p.addScaledVector(n, OUTLINE_EXPAND);
        pos.setXYZ(i, p.x, p.y, p.z);
      }
      pos.needsUpdate = true;
      g.computeBoundingSphere();
    }
    const og = new THREE.Mesh(g, outlineMat);
    og.name = 'outline_' + part.name;
    og.renderOrder = -1;
    model.add(og);
    outlineParts.push(og);
  }
  // 接触阴影：贴在脚下的柔和椭圆
  const shadowTex = contactShadowTexture();
  // 接触阴影只做"贴地压暗"，不能比本体还大——否则会和真实投影叠加成明显暗块
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.32, depthWrite: false, color: 0x000000 });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(template.lengthM * 0.72, template.widthM * 1.25), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.0004;
  shadow.renderOrder = -1;
  pitchGroup.add(shadow);

  // ---- 罐底反光（T9）----
  // 场景里所有灯都在蛐蛐上方（key/fill/rim 的 Y 分量全为正、spot 在头顶、
  // hemi 的地面色近黑），腹面法线朝下收不到任何一盏的直射 → vent 视角下
  // 腹侧是纯 0，9 条腹节棱线读不出来。
  //
  // 为什么不放在 renderer.js 的场景里：蛐蛐每帧都在场地里移动，固定位置的光
  // 只对偶尔走过原点的个体有效。挂进 rig 自身后，它跟着蛐蛐走，任何位置、
  // 任何朝向都是一致的腹侧兜光；检视页走 realmat 建 rig 时也自动继承，
  // 不会出现"游戏和检视页两处各写一份、慢慢漂移"的情况。
  //
  // 挂 pitchGroup 而不是 outer：outer 会被 yaw 旋转，而腹侧兜光对朝向应当
  // 各向同性；pitchGroup 只有俯仰/翻倒，翻倒时兜光跟着身体翻才是对的。
  //
  // 参数（由 scripts/check-abdomen-visibility.mjs 扫描定）：
  //   强度 0.20 / 距离 0.25×体长 / 位置在脚底平面下方 0.12×体长。
  // 强度 0.15 时玄青（体色三档里最亮的 0.126）只从 35.3% 提到 49.4%，差 15pp
  // 门槛 0.9pp —— 它的对照度最低（p50 只到 32），说明给的是"全体抬价"而不是
  // "把暗部拉起来"。0.20 把三款一起往上推一档，铁甲过曝余量最大（≥250 为 0）。
  // 位置必须在腹面**下方**（负 y）：腹面与脚底同高（y≈0），灯放 0 或正值会
  // 埋进身体里，腹面法线朝下、dot(N,L)<0，一点光都收不到——T9 第一版就是
  // 把灯放在 y=+0.006，实测补光完全无效。
  // 距离压到 0.25×体长是既要提亮腹面（≥32 从 8% 到 57~74%）又不让腿底跟着
  // 一起亮（腿 p50 只到 15~25，再远衰减不足会变成"从地里发光"）。
  const bounce = new THREE.PointLight('#ffb878', 0.20, template.lengthM * 0.25, 1.6);
  bounce.position.set(0, -template.lengthM * 0.12, 0);
  pitchGroup.add(bounce);

  // 身份标识：头顶一枚队伍色"名牌"（sprite，始终朝向镜头），
  // 比贴地环更可靠——不受俯视角度影响，也不会被身体挡住。
  const badgeTex = makeBadgeTexture(palette.highlight || palette.accent || palette.body, palette.body);
  const badgeMat = new THREE.SpriteMaterial({ map: badgeTex, transparent: true, depthTest: true, depthWrite: false });
  const badge = new THREE.Sprite(badgeMat);
  // Sprite 继承 outer 的 scale（= targetLength / template.lengthM），
  // 因此这里要用"缩放前坐标系"的尺寸：目标世界尺寸 / scale。
  badge.scale.setScalar(0.016 / scale);
  // 高度：模型自身高度的一半 + 余量（用缩放前坐标，所以再除以 scale）
  const _hModel = template.heightM;
  badge.position.set(0, (_hModel * 0.55 + 0.0025) / scale, 0);
  badge.renderOrder = 5;
  outer.add(badge);
  const identityRing = badge;
  const holder = new THREE.Object3D();
  pitchGroup.add(bodyGroup);
  outer.add(pitchGroup);
  // 整体缩放到目标体型
  outer.scale.setScalar(scale);
  return { outer, pitchGroup, bodyGroup, model, meshes, template, scale, contactShadow: shadow, pivotGroups, identityRing };
}

/** 按蛐蛐的边长/宽/高比例，生成"体型缩放到 ~lengthM"的 rig */
export function createCricketRig(template, palette, targetLengthM) {
  const scale = targetLengthM / template.lengthM;
  return buildRig(template, palette, scale);
}

const _badgeCache = new Map();
function makeBadgeTexture(accentHex, bodyHex) {
  const key = accentHex + '|' + bodyHex;
  if (_badgeCache.has(key)) return _badgeCache.get(key);
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const ctx = cv.getContext('2d');
  // 队伍色圆点 + 下缘小尖，像游戏里的单位标记
  const c = new THREE.Color(accentHex);
  const rgb = `rgb(${Math.round(c.r*255)},${Math.round(c.g*255)},${Math.round(c.b*255)})`;
  ctx.clearRect(0, 0, S, S);
  // 外描边（先画粗的深色环，再画亮色主体）
  ctx.beginPath();
  ctx.arc(S/2, S*0.38, S*0.30, 0, Math.PI*2);
  ctx.fillStyle = 'rgba(24,16,10,0.92)';
  ctx.fill();

  // 主体圆点（队伍色）
  ctx.beginPath();
  ctx.arc(S/2, S*0.38, S*0.25, 0, Math.PI*2);
  ctx.fillStyle = rgb;
  ctx.fill();

  // 高光：左上角一小团
  const hg = ctx.createRadialGradient(S*0.42, S*0.28, 0, S*0.42, S*0.28, S*0.16);
  hg.addColorStop(0, 'rgba(255,255,255,0.55)');
  hg.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.arc(S*0.42, S*0.28, S*0.16, 0, Math.PI*2);
  ctx.fill();
  // 下缘小尖
  ctx.beginPath();
  ctx.moveTo(S*0.42, S*0.58);
  ctx.lineTo(S*0.58, S*0.58);
  ctx.lineTo(S*0.5, S*0.74);
  ctx.closePath();
  ctx.fillStyle = rgb;
  ctx.globalAlpha = 0.92;
  ctx.fill();
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  _badgeCache.set(key, tex);
  return tex;
}

let _contactTex = null;
function contactShadowTexture() {
  if (_contactTex) return _contactTex;
  const size = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(0,0,0,0.85)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.45)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  _contactTex = new THREE.CanvasTexture(cv);
  return _contactTex;
}

/** 翅膀开合：0 = 收拢（贴背），1 = 完全张开（振翅）。
 *  模型里的翅盖是按"收拢贴腹"建的几何，因此 0 时必须是零旋转/零位移，不能再加偏置。 */
export function setWingSpread(meshes, spread01, fan = 0, pivotGroups = null) {
  const l = (pivotGroups && pivotGroups.wing_l) || meshes.wing_l;
  const r = (pivotGroups && pivotGroups.wing_r) || meshes.wing_r;
  if (!l || !r) return;
  const s = Math.max(0, Math.min(1, spread01));
  if (!l.userData.home) {
    l.userData.home = { rotZ: l.rotation.z, rotX: l.rotation.x, py: l.position.y, pz: l.position.z };
    r.userData.home = { rotZ: r.rotation.z, rotX: r.rotation.x, py: r.position.y, pz: r.position.z };
  }
  const HL = l.userData.home;
  const HR = r.userData.home;
  // 张开 = 绕 X 轴向上翻开，同时向外抬高一点点（幅度受翅长限制，0.55 已是极限）
  // 张开 = 绕翅根向上外翻（幅度受翅根枢轴限制，超过 0.4 就会从背上掀飞）
  l.rotation.z = HL.rotZ - s * 0.40;
  r.rotation.z = HR.rotZ + s * 0.40;
  l.rotation.x = HL.rotX + fan * 0.16;
  r.rotation.x = HR.rotX - fan * 0.16;
  // 张开时翅根略向体侧收，避免翅盖离开身体
  l.position.y = HL.py + s * 0.0008;
  r.position.y = HR.py + s * 0.0008;
}

/** 走路：六条腿按相位交替摆动 */
export function animateLegs(meshes, t, speed01, fallen = false) {
  // 真实昆虫是「三角步态」：{(前左, 中右, 后左), (前右, 中左, 后右)} 两组交替，
  // 任何时刻都有三足着地。
  //
  // 重要约束：GLB 里所有部件都是 scene 根节点下的平级 mesh，没有"整条腿"的层级，
  // 所以不能绕髋部整体旋转（会散架）。这里对每段做"同相位、按段递减幅度"的
  // 微幅摆动，视觉上整条腿一起晃，而各段接缝不脱开。
  const GROUPS = {
    A: [['fore', 'l'], ['mid', 'r'], ['hind', 'l']],
    B: [['fore', 'r'], ['mid', 'l'], ['hind', 'r']],
  };
  const SPEED = 13;                 // 步频（rad/s）
  const s = Math.max(0, Math.min(1, speed01));
  const sw = Math.sin(t * SPEED);
  const lift = Math.max(0, Math.sin(t * SPEED));
  // 每段幅度：股节带动整腿，胫/跗节递减（不超过阈值，否则段间断开）
  const SEGS = [
    ['femur', { a: 0.030, b: 0.026, c: 0.022, d: 0.018 }],
    ['tibia', { a: 0.016, b: 0.013, c: 0.010 }],
    ['tarsus', { '': 0.009 }],
  ];

  for (const [groupName, group] of Object.entries(GROUPS)) {
    const phaseSign = groupName === 'A' ? 1 : -1;
    for (const [pos, side] of group) {
      // 不再按左右取反：左右同向、按"组"反相才是三角步态
      const drive = phaseSign;
      const active = 0.35 + 0.65 * s;          // 静止时也有轻微待机颤动
      for (const [prefix, amps] of SEGS) {
        for (const [seg, amp] of Object.entries(amps)) {
          const m = meshes[`${prefix}_${pos}_${side}_${seg}`];
          if (!m) continue;
          if (!m.userData.__base) {
            m.userData.__base = { p: m.position.clone(), r: m.rotation.clone() };
          }
          const b = m.userData.__base;
          m.rotation.copy(b.r);
          m.position.copy(b.p);
          if (fallen) continue;
          m.rotation.y += sw * drive * amp * active;
          m.position.y += lift * drive * 0.0007 * active;
        }
      }
    }
  }
}

/** 触角轻颤：体力越低越躁动 */
export function animateAntennae(meshes, t, intensity = 1) {
  const l = meshes.ant_l;
  const r = meshes.ant_r;
  if (!l || !r) return;
  l.rotation.y = Math.sin(t * 3.7) * 0.05 * intensity;
  r.rotation.y = Math.sin(t * 3.2 + 1.1) * 0.05 * intensity;
  l.rotation.x = Math.sin(t * 2.3) * 0.03 * intensity;
  r.rotation.x = Math.sin(t * 2.1 + 0.4) * 0.03 * intensity;
}
