// 材质自检：验证三款品种在"游戏真实材质路径"下确实各有差异，且 COLOR_0 生效。
//
// 拦的是这几类静默失效（T7 都真的踩到过）：
//   1. 品种覆盖查错了键 —— VARIANT_RULES 按 rule.role 查时 role 只有
//      body/wing/eye 三种，腿的 rough 拿到 0.56（应为 0.70），三款的腿/尾须
//      差异被悄悄吃掉，画面不报错也看不出。
//   2. 材质没有共享 —— 材质共享键里混进了 mesh uuid，151 个部件各自克隆一份，
//      同一个族参数对不上，等于品种覆盖随机生效。
//   3. COLOR_0 没被 Three.js 读到 —— vertexColors 为 false 时烘焙的纵向渐变
//      完全不参与渲染，看起来"GRB 里有 COLOR_0"其实白做。
//   4. 冷色品种在暖光下发黑 —— 铁甲第一版 body 线性亮度 0.05，渲染成纯黑剪影。
//   5. 品种「甲面感」掉档（T13/T14）—— 铁甲的锐利高光是 body .30 / head .26 /
//      pron .24 / rim .16 / horn .22 一整套咬合的；任何一族被拉回基值或新添一族
//      漏覆盖，画面都不报错，只有那一块甲面突然变哑。守卫按**族类**分档
//      （甲面 / 柔面 / 玻璃）逐族断言，并把矩阵打进输出。
//
// 用法：node scripts/material-check.mjs（需要 playwright；脚本自己起一个临时服务，
// 绑 127.0.0.1 随机端口，跑完关掉 —— 这样能直接进 npm test，不依赖常驻服务）。
// 也可以设 CHECK_BASE 指到已在跑的服务上做调试。
import { chromium } from 'playwright';
import { createApp } from '../server/index.mjs';

const VARIANTS = ['tiger', 'assassin', 'ironfrost'];

const app = createApp({ port: 0, host: '127.0.0.1', seed: 424242, autoRematch: false, quiet: true });
const BASE = process.env.CHECK_BASE || (await app.listen()).url;
// 族 → 游戏里必须用同一个材质实例的**全部**部件名（不是抽一个样本）。
// 只抽查一个部件抓不住"部分部件没共享"这种半截 bug（比如共享键里混进
// mesh uuid 后，body 只有一个部件仍能通过）。所以按族列全量。
const FAMILY_PARTS = {
  body: ['body'],
  wing: ['wing_l', 'wing_r'],
  leg: ['femur_fore_l_a', 'tibia_mid_r_a', 'tarsus_hind_l', 'claw_hind_r_0'],
  pron: ['pronotum', 'clypeus'],
  head: ['head'],
  // 颈膜（neck）仍走 spine 族。T9 起腹节棱线（abd_ring_*）拆成独立 ridge 族：
  // 它是硬化凸脊，要亮环（shade 1.35）+ 亮边自发光，与哑光颈膜不是一套参数。
  // 族归属按**实际材质规则**列，不按"都在体节位置"归类 —— 分成两族后
  // material-check 才能逐族断言"棱线参数没被谁覆盖回去"。
  spine: ['neck'],
  ridge: ['abd_ring_1_l', 'abd_ring_4_r', 'abd_ring_8_l'],
  antenna: ['ant_l', 'ant_r', 'palp_l_b'],
  cerci: ['cer_l_0', 'cer_r_2'],
  eye: ['eye_l', 'ocellus'],
  rim: ['eye_rim_l', 'eye_rim_r'],
  tooth: ['mand_l_tooth', 'mand_r_tooth'],
  // T8 角膜：role 也是 eye，但走独立规则（更亮/更光滑 + 开顶点色）
  cornea: ['cornea_l', 'cornea_r'],
};

// T11 甲质角突：**品种专属族**，只有铁甲霜虬有这 4 个部件。
// 不能直接往 FAMILY_PARTS 里塞 —— #1 断言要求「每个品种每个族都命中」，
// 塞进去之后 tiger/assassin 会因为「查不到 horn」而误报缺族。所以族表按
// 品种分层：基础表给全品种，专属族按品种追加。
const FAMILY_PARTS_BY_VARIANT = {};
for (const v of VARIANTS) FAMILY_PARTS_BY_VARIANT[v] = { ...FAMILY_PARTS };
// 角突基/梢两段同材质同 UV，落在一个实例；四个部件逐个列全，
// 这样「某一段没进共享表」也能被抓到（只列一个会被共享键的半截失效骗过）。
FAMILY_PARTS_BY_VARIANT.ironfrost.horn = ['horn_l_base', 'horn_l_tip', 'horn_r_base', 'horn_r_tip'];

const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? '✓' : '✗'} ${name}  ${detail}`);
};

const browser = await chromium.launch();
const page = await browser.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
const external = [];
page.on('request', (r) => {
  const u = r.url();
  if (!u.startsWith(BASE) && !u.startsWith('data:') && !u.startsWith('blob:')) external.push(u);
});
await page.goto(BASE);
await page.waitForFunction(() => window.__dbg?.fighters?.A, null, { timeout: 15000 });

// 设计表直接从 cricket.js 读（页面里导出的同一份），不在测试里再抄一遍 ——
// 抄一份的后果是代码改了测试没改，两边一起漂移还互相验证"通过"。
const designTables = await page.evaluate(async () => {
  const m = await import('/js/cricket.js');
  return { base: m.MATERIAL_RULES, variant: m.VARIANT_RULES };
});
const MAT_RULES_BASE = designTables.base;
const VAR_RULES = designTables.variant;

// 走真实路径拿三款部件材质：loadCricketTemplate + createCricketRig（与游戏同一条链）
const perVariant = {};
for (const v of VARIANTS) {
  const data = await page.evaluate(
    async ({ vv, famParts }) => {
      const { loadCricketTemplate, createCricketRig } = await import('/js/cricket.js');
      const tpl = await loadCricketTemplate(vv);
      const meta = await (await fetch('/api/v1/meta')).json();
      const pal = meta.fighters.find((f) => f.id === vv)?.palette;
      if (!pal) throw new Error('meta 里没有 ' + vv);
      const rig = createCricketRig(tpl, pal, tpl.lengthM);
      const famOf = (name) => {
        // 族归属只来自显式列表。不要再拿 matName 兜底：GLB 材质名会撞名
        // （mand_l_base 的基材在 gen_cricket.py 里就叫 spine，但它在游戏里
        // 走的是 pron 族），兜底会把别的族的实例算进来。
        for (const [fam, parts] of Object.entries(famParts)) if (parts.includes(name)) return fam;
        return null;
      };
      const byFamily = {};
      const uuids = new Set();
      const uuidsByFamily = {};
      // 按 (族, 有没有 UV) 分组：共享键带 `uv/nouv` 这一维，T10 的 pron 族
      // （pronotum 有 UV、clypeus 没）会正确地拆成两个实例。
      const uuidsByFamilyUV = {};
      for (const [name, mesh] of Object.entries(rig.meshes)) {
        const mat = mesh.material;
        if (!mat) continue;
        uuids.add(mat.uuid);
        const fam = famOf(name);
        if (fam) (uuidsByFamily[fam] ??= new Set()).add(mat.uuid);
        if (fam) {
          const gk = `${fam}/${mesh.geometry.attributes.uv ? 'uv' : 'nouv'}`;
          (uuidsByFamilyUV[gk] ??= new Set()).add(mat.uuid);
        }
        if (!byFamily[fam] && fam) {
          byFamily[fam] = {
            part: name,
            matName: mat.name,
            rough: mat.roughness,
            metal: mat.metalness,
            gloss: mat.envMapIntensity,
            color: mat.color.getHexString(),
            vertexColors: mat.vertexColors,
            hasColorAttr: !!mesh.geometry.attributes.color,
            hasUV: !!mesh.geometry.attributes.uv,
            hasBumpMap: !!mat.bumpMap,
          };
        }
      }
      return {
        variant: vv,
        palette: pal,
        family: byFamily,
        meshCount: Object.keys(rig.meshes).length,
        materialCount: uuids.size,
        instancesByFamily: Object.fromEntries(Object.entries(uuidsByFamily).map(([k, s]) => [k, s.size])),
        instancesByFamilyGroups: Object.fromEntries(Object.entries(uuidsByFamilyUV).map(([k, s]) => [k, s.size])),
      };
    },
    { vv: v, famParts: FAMILY_PARTS_BY_VARIANT[v] }
  );
  perVariant[v] = data;
  console.log(`[${v}] 材质 ${data.materialCount} 个 / ${data.meshCount} 部件`);
}

// 每个品种的族表 = 基础族 + 专属族（ironfrost 独有 horn）。断言文案里的族数
// 跟着表走，不要硬编码 —— T7 时写死「11 个」，加 horn 后漏改就会在文案上
// 骗自己（数字对不上时人反而会去怀疑断言本身）。
const famPartsOf = (v) => FAMILY_PARTS_BY_VARIANT[v];

// #1 逐族都能取到，且样本部件**全都在** rig 里（族表里写错名字会悄悄
// 变成"少查一个部件"，比缺族更难发现）
for (const v of VARIANTS) {
  const d = perVariant[v];
  const table = famPartsOf(v);
  const missing = Object.keys(table).filter((f) => !d.family[f]);
  const emptyFam = Object.entries(d.instancesByFamily).filter(([, n]) => n === 0).map(([f]) => f);
  record(
    `${v}：${Object.keys(table).length} 个材质族全部命中`,
    missing.length === 0 && emptyFam.length === 0,
    missing.length || emptyFam.length ? `缺 ${[...missing, ...emptyFam].join(',')}` : 'ok'
  );
}

// #2 材质确实共享 —— 断言口径是**同族同 UV 状态的部件必须落在同一个材质实例上**，
// 而不是只看实例总数。只看总数会被两件事骗过：
//   a) GLB 里同族部件本来就共享同一个 baseMaterial，共享键即使写成
//      `uuid:${base.uuid}` 结果也仍是按族分组（实测 11 个实例）—— 那不是 bug，
//      但也不能证明共享键写对了；
//   b) 半截失效（一部分部件没进共享表）在总数上只表现为 +1，容易被上限吞掉。
// 所以逐族比对"该族部件集用到的材质 uuid 数 === 1"。
//
// ⚠ T10 起要按「族 + 有没有 UV」两个维度比，不能按族一个维度：
// 共享键里本来就有一维 `uv/nouv`（bumpMap 只能挂在有 TEXCOORD_0 的几何上）。
// T10 只给主力 6 类 unwrap，于是 **pron 族被正确地拆成两个实例** ——
// pronotum（没剥后缀的完整名）在 unwrap 名单里，clypeus 不在。
// 按族单一维度比会把它误报成"共享键被拆开"。按 (族, uv) 分组后，
// 每组仍必须恰好 1 个实例；偷懒写 `uuid:` 式的共享键依然会被抓
// （那样同族同 UV 状态的多个部件也会各建一份）。
for (const v of VARIANTS) {
  const d = perVariant[v];
  const table = famPartsOf(v);
  const split = Object.entries(d.instancesByFamilyGroups)
    .filter(([, n]) => n !== 1)
    .map(([key, n]) => `${key}=${n} 个实例`);
  record(
    `${v}：材质按族共享（同族同 UV 状态共用一个实例）`,
    split.length === 0 && d.materialCount <= Object.keys(table).length + 1,
    `${d.materialCount} 个材质实例 / ${d.meshCount} 个部件；${split.length ? '被拆开：' + split.join('，') : '各 1 个'}`
  );
}

// #3 COLOR_0 被 Three.js 读到：vertexColors=true 且几何带 color 属性
for (const v of VARIANTS) {
  const d = perVariant[v];
  const withColor = Object.entries(d.family).filter(([, m]) => m.vertexColors);
  const attrOn = Object.entries(d.family).filter(([, m]) => m.vertexColors && m.hasColorAttr);
  // 复眼（eye 族）故意关掉顶点色（近黑，渐变会让它在暗处彻底消失）；
  // 角膜（cornea 族）虽然 role 也是 eye，却**必须**开 —— 它是玻璃壳，需要
  // 渐变撑起球面体积。所以"该关的"与"该开的"都按**族**列，不按 role。
  const eyeOff = Object.entries(d.family).filter(([fam, m]) => !m.vertexColors && fam === 'eye');
  const corneaOn = Object.entries(d.family).filter(([fam, m]) => m.vertexColors && m.hasColorAttr && fam === 'cornea');
  // 开启的族 = 全部族 - eye（cornea 计入开启侧）
  const expected = Object.keys(d.family).length - 1;
  record(
    `${v}：COLOR_0 生效（vertexColors + 几何属性）`,
    withColor.length === expected && attrOn.length === expected && eyeOff.length === 1 && corneaOn.length === 1,
    `开启 ${withColor.length}/${expected} 个族，带 color 属性 ${attrOn.length} 个；eye 关闭 ${eyeOff.length} 个，cornea 开启 ${corneaOn.length} 个`
  );
}

// #4 三款在关键族上必须**精确等于**设计表里两表合成后的值。
// 只判"有差异"是抓不住 bug 的：品种覆盖若用 rule.role 查（role 只有
// body/wing/eye 三种），腿会拿到 body 的 rough，三款腿仍"有差异"（因为
// assassin 的 body 覆盖和 tiger 不同），但差异是错的。T7 第一版就是这么漏的，
// 变异验证跑出"19 项全过"。所以这里逐族比对期望值，错一位就 FAIL。
// T11 起 horn 是**品种专属族**（只有 ironfrost 有），期望的品种数按族表里
// 真的声明了该族的品种来算 —— 否则 tiger/assassin 的 `!actual → continue`
// 会让 got.length 永远少 2，断言写死 3 就会误报。
const RADIUS_FAMILIES = ['body', 'wing', 'leg', 'pron', 'head', 'spine', 'ridge', 'antenna', 'cerci', 'rim', 'tooth', 'cornea', 'horn'];
for (const fam of RADIUS_FAMILIES) {
  const bad = [];
  const got = [];
  const declared = VARIANTS.filter((v) => famPartsOf(v)[fam]);
  for (const v of VARIANTS) {
    const base = MAT_RULES_BASE[fam];
    const expected = { ...base, ...(VAR_RULES[v]?.['_' + fam] ?? {}) };
    const actual = perVariant[v].family[fam];
    if (!actual) continue;
    const m = actual;
    got.push(`${v}=${m.rough.toFixed(2)}/${m.metal.toFixed(2)}`);
    if (Math.abs(m.rough - expected.rough) > 1e-6 || Math.abs(m.metal - expected.metal) > 1e-6) {
      bad.push(`${v} 期望 ${expected.rough}/${expected.metal} 实得 ${m.rough}/${m.metal}`);
    }
  }
  record(
    `族 ${fam}：${declared.length === VARIANTS.length ? '三款' : declared.join('+')}手感参数与设计表逐项一致`,
    got.length === declared.length && bad.length === 0,
    bad.length ? bad.join('；') : got.join(' ')
  );
}

// 变异守卫：材质族查表必须按族名而不是 role —— 显式断言 leg/spine 两者在
// 三款里的取值不等于 body 那档（按 role 查时它们会全等于 body）。
for (const fam of ['leg', 'spine']) {
  const same = VARIANTS.filter((v) => {
    const a = perVariant[v].family[fam];
    const b = perVariant[v].family.body;
    return a && b && Math.abs(a.rough - b.rough) < 1e-6;
  });
  record(`族 ${fam}：没有退化成 body 的手感参数`, same.length === 0, same.length ? `与 body 相同的：${same.join(',')}` : 'ok');
}

// ---- T13 族覆盖完整性守卫 ----
// 拦的是「品种专属族静默落回基值」：VARIANT_RULES 是「按族查表、缺则用基值」，
// 缺一项既不报错也不告警。T11 加了角突族（只有 ironfrost 有 horn 零件），
// 却漏了 VARIANT_RULES.ironfrost._horn —— 角突于是拿基值 rough 0.34 / metal 0.16
// 来与铁甲全族（0.24~0.30）「甲面感」共存，游戏机位下亮度只有头壳的 60%；
// metal 0.16 在无 envMap 场景里还会抽干 diffuse，比全族其他部件都「黑」。
//
// 判据只针对**品种专属族**（族表里只有部分品种声明了零件的族，现在就是 horn）：
// 拥有该族的品种**必须**有自己的 `_<族>` 覆盖。它不能推广到全族 —— 基础族
// （body/leg/…）三款都有零件，tiger 故意不覆盖某些族（用基值最贴它的蜡质底），
// 那是设计不是漏项；专属族则不同：基值是按「通用/特写」场景定的，专属族只
// 在一种品种上出现，没覆盖就等于整族没做过设计。
{
  const allFams = new Set(VARIANTS.flatMap((v) => Object.keys(famPartsOf(v))));
  const exclusive = [...allFams].filter((fam) => VARIANTS.some((v) => famPartsOf(v)[fam]) && !VARIANTS.every((v) => famPartsOf(v)[fam]));
  const miss = [];
  for (const fam of exclusive) {
    for (const v of VARIANTS) {
      if (famPartsOf(v)[fam] && !VAR_RULES[v]?.['_' + fam]) miss.push(`${v}._${fam}`);
    }
  }
  record(
    '品种专属族必须有自己的品种覆盖（不静默落回基值）',
    miss.length === 0,
    miss.length ? `缺覆盖：${miss.join(', ')}` : `核了 ${exclusive.length} 个专属族（${exclusive.join(',') || '无'}）`
  );
}

// 角突与头壳「同一套甲面手感」：rough 必须贴齐（差值 ≤ 0.08，且角突不粗糙于头壳），
// metal 不得高于头壳 1.5 倍。这条是 T13 直接产物 —— 角突曾 rough 0.34 vs 头壳 0.26、
// metal 0.16 vs 0.10，在头顶上读成一块与周围壳面不同材质的「贴片」。
{
  const v = 'ironfrost';
  if (!famPartsOf(v).horn) {
    record('ironfrost 角突与头壳同族手感', false, '族表里没有 horn（测试口径失效）');
  } else {
    const horn = perVariant[v].family.horn;
    const head = perVariant[v].family.head;
    const okRough = Math.abs(horn.rough - head.rough) <= 0.08 && horn.rough <= head.rough + 1e-6;
    const okMetal = horn.metal <= head.metal * 1.5 + 1e-6;
    record(
      'ironfrost 角突与头壳同族手感（rough 贴齐、metal 不高出）',
      okRough && okMetal,
      `角突 ${horn.rough.toFixed(2)}/${horn.metal.toFixed(2)} vs 头壳 ${head.rough.toFixed(2)}/${head.metal.toFixed(2)}`
    );
  }
}

// 金属感只做"不许整体高金属"的守卫：没有 envMap 时高 metal 会把颜色抽干
const maxMetal = Math.max(
  ...VARIANTS.flatMap((v) => Object.values(perVariant[v].family).map((m) => m.metal))
);
record('没有部件使用高金属度（无 envMap 时会黑成剪影）', maxMetal <= 0.55, `最高 metal=${maxMetal.toFixed(2)}（上限 0.55）`);

// ---- T14 铁甲霜虬全族材质区间矩阵 ----
// 为什么不是「一个全局 rough 区间」：T13 只补了 _horn 一项，但铁甲的「甲面感」
// 是**整套**低粗糙值互相咬合的（body .30 / head .26 / pron .24 / rim .16 /
// horn .22）。任何一族被后续改动拉回基值（比如再添一族忘了覆盖，或调参误碰
// _rim），画面不会报错，只有这一块甲面突然变哑。守卫要覆盖 FAMILY_PART
// 里**每一族**，而不是只盯着 horn。
//
// 也不能用一个全局区间：复眼 .10 / 角膜 .08 本来就是「玻璃面」，比甲面锐一倍
// 是设计（check-eye 依赖这层硬高光），把它们塞进甲面区间会把正确的模型判错。
// 所以按**族类**分三档 —— 甲面（硬质甲块，锐利高光）、柔面（关节/膜/细长附肢，
// 保持可辨的哑光）、玻璃（眼与角膜，硬高光但金属度由眼缘承担）：
//   · 甲面 [0.16, 0.32]：criterion 要求 body/head/pron/rim ≤ 0.32，horn/tooth 同属甲质块一并纳入。
//     下限 0.16 来自 _rim（眼眶圈要最锐的那一档）；低于它就滑进玻璃面的读法。
//   · 柔面 [0.24, 0.85]：上限 0.85 给 _leg 类（assassin 0.84 是同类品种的上限，
//     铁甲没到但留同一口径）；下限 0.24 防「柔面族被甲面覆盖吞成硬块」。
//     细长件（antenna/cerci/ridge）另有 ≥0.55 的下限单独断言（见下）。
//   · 玻璃 [0.06, 0.12]：eye 0.10 / cornea 0.08 的实测档；上下各留 0.02~0.04 余量。
// ⚠ 区间按**实测**留 ±0.02~0.04 余量，不要卡死在当前值 —— 卡死等于禁止调参，
// 而 T13 之后仍要允许「甲面整体再锐一档」这类有意调整；这条守卫拦的是**掉档**
// （甲面突然像柔面、柔面突然像甲面），不是微调。
const FAMILY_CLASS = {
  // 甲面：硬质甲块，锐利高光 = 铁甲的「甲面感」
  body: '甲面', head: '甲面', pron: '甲面', rim: '甲面', horn: '甲面', tooth: '甲面',
  // 柔面：关节/膜/细长附肢，保持哑光可辨
  wing: '柔面', leg: '柔面', spine: '柔面', ridge: '柔面', antenna: '柔面', cerci: '柔面',
  // 玻璃：复眼与角膜
  eye: '玻璃', cornea: '玻璃',
};
const CLASS_BAND = {
  甲面: { lo: 0.16, hi: 0.32 },
  柔面: { lo: 0.24, hi: 0.85 },
  玻璃: { lo: 0.06, hi: 0.12 },
};
// 族类还要有语义别名兜底：未来给铁甲加一族（比如 _palp）而忘了进 FAMILY_CLASS，
// 这条会 FAIL 而不是静默放过。口径取**两张表都算**：
//   a) VARIANT_RULES.ironfrost 的键（= 有人在这里做过设计决策）；
//   b) rig 里实际出现的族（= 真的画在屏幕上）。
// 任一族没分档就 FAIL —— 这正是 T14 要防的「新增族静默生效」。
{
  const v = 'ironfrost';
  const ruleFams = Object.keys(VAR_RULES[v] ?? {}).map((k) => k.replace(/^_/, ''));
  const rigFams = Object.keys(famPartsOf(v));
  const need = new Set([...ruleFams, ...rigFams]);
  const unclassified = [...need].filter((f) => !FAMILY_CLASS[f]);
  record(
    'ironfrost：每族都已分档（新增族不会被静默放过）',
    unclassified.length === 0,
    unclassified.length
      ? `未分档：${unclassified.join(',')}（请补 FAMILY_CLASS 与区间）`
      : `核了 ${need.size} 个族 = 覆盖键 ${ruleFams.length}（${ruleFams.join(',')}）+ 实画族 ${rigFams.length}`
  );
}

// 矩阵断言：逐族取**实际渲染值**（rig 里读，不是设计表），落在所属族类区间；
// 同时打印「族 rough/metal ←越界标记」一行，失败时能直接指到哪一族。
// 矩阵里的每个值还必须等于「基值规则 + 品种覆盖」合成后的设计值：这条复用
// RADIUS_FAMILIES 段的合成逻辑，保证矩阵不是自己另抄一份数值在自我验证。
{
  const v = 'ironfrost';
  const rows = [];
  const bad = [];
  for (const fam of Object.keys(famPartsOf(v))) {
    const m = perVariant[v].family[fam];
    if (!m) { bad.push(`${fam}=取不到`); continue; }
    const cls = FAMILY_CLASS[fam];
    if (!cls) { bad.push(`${fam}=未分档`); continue; }
    const band = CLASS_BAND[cls];
    const expected = { ...MAT_RULES_BASE[fam], ...(VAR_RULES[v]?.['_' + fam] ?? {}) };
    const roughOk = m.rough >= band.lo - 1e-6 && m.rough <= band.hi + 1e-6;
    const matchTable = Math.abs(m.rough - expected.rough) <= 1e-6;
    const mark = roughOk && matchTable ? '' : '←越界';
    rows.push(`${fam}=${m.rough.toFixed(2)}/${m.metal.toFixed(2)}(${cls})${mark}`);
    if (!roughOk) bad.push(`${fam} ${cls} rough=${m.rough.toFixed(2)} 不在 [${band.lo},${band.hi}]`);
    if (!matchTable) bad.push(`${fam} 实测 ${m.rough.toFixed(2)} ≠ 设计表 ${expected.rough}`);
  }
  record(
    'ironfrost：族级 rough 落在所属族类区间（甲面 ≤0.32 / 柔面 / 玻璃分开）',
    bad.length === 0,
    rows.join(' ')
  );
  if (bad.length) console.log(`    越界明细：${bad.join('；')}`);
}

// 细长件（触角/尾须/棱线）的专属下限：它们是几像素宽的管/脊，低粗糙度会变成
// 一条硬高光反白、反而看不出形状。这条对**三款**都成立（设计意图写在
// VARIANT_RULES 的注释里），不只针对铁甲 —— 所以按全品种断言，阈值 0.55
// 略低于铁甲实测 0.60~0.62（是「不许掉进甲面档」的护栏，不是精确值）。
{
  const LIMB_FAMS = ['antenna', 'cerci', 'ridge'];
  const thin = [];
  const bad = [];
  for (const v of VARIANTS) {
    for (const fam of LIMB_FAMS) {
      const m = perVariant[v].family[fam];
      if (!m) continue; // 族表按品种分层，缺族由 #1 断言兜住
      thin.push(`${v}.${fam}=${m.rough.toFixed(2)}`);
      if (m.rough < 0.55 - 1e-6) bad.push(`${v}.${fam}=${m.rough.toFixed(2)} < 0.55`);
    }
  }
  record('细长件（触角/尾须/棱线）保持哑光手感（rough ≥ 0.55）', bad.length === 0, bad.length ? bad.join('；') : thin.join(' '));
}

// #5 品种 palette 明度必须有可辨的分档（避免"冷色品种在暖光下发黑"）
const lumOfHex = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = c.map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
};
const lums = VARIANTS.map((v) => lumOfHex(perVariant[v].palette.body));
const minLum = Math.min(...lums);
record('体色明度都够（线性亮度 ≥ 0.03，暗场下不会纯黑）', minLum >= 0.03, lums.map((l, i) => `${VARIANTS[i]}=${l.toFixed(3)}`).join(' '));
const ratios = [];
for (let i = 0; i < lums.length; i++)
  for (let j = i + 1; j < lums.length; j++) ratios.push(Math.max(lums[i], lums[j]) / Math.min(lums[i], lums[j]));
record(
  '三款体色明度两两可分（比值 ≥ 1.5）',
  ratios.every((r) => r >= 1.5),
  ratios.map((r) => r.toFixed(2)).join(' / ')
);

record('页面无 JS 错误', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | ') || 'ok');
record('无外部 URL 请求（零外部资源）', external.length === 0, external.slice(0, 3).join(' | ') || 'ok');

// #6 凹凸贴图不能静默挂空：GLB 当前没有 TEXCOORD_0，规则里写了 bump 但材质
// 上不该出现 bumpMap（否则是"有代码没效果"的死路径）；反过来若某天接上 UV，
// 就必须真的挂上 —— 两种情况下都要一致，不能一边有 UV 一边没有 bumpMap。
for (const v of VARIANTS) {
  const d = perVariant[v];
  const sample = d.family.body;
  const hasUV = sample?.hasUV;
  const hasBump = sample?.hasBumpMap;
  record(
    `${v}：凹凸贴图与 UV 一致性（不挂空贴图）`,
    hasBump === hasUV,
    `UV ${hasUV ? '有' : '无'} / bumpMap ${hasBump ? '有' : '无'}`
  );
}

await browser.close();
if (!process.env.CHECK_BASE) await app.close();
const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0 ? `\n材质自检全部通过（${results.length} 项）。` : `\n${failed.length}/${results.length} 项失败。`);
process.exit(failed.length === 0 ? 0 : 1);
