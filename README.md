# 赛博斗蛐蛐 · Cyber Ququ

3D 蛐蛐罐 + 可编程对局的斗蛐蛐游戏。两只蛐蛐在青玉、琥珀、灰砂的罐底搏斗，
**人类可以用键盘接管下场，也可以完全交给外部 agent 通过 HTTP / WebSocket API 操控**。

- **3D 场景**：Three.js 实时渲染。三个品种各自有**独立几何**的蛐蛐模型，由
  [sculta](https://github.com/wrong-nebula/sculta) 参数脚本生成
  （`assets/model-src/gen_cricket.py tiger|assassin|ironfrost` →
  `assets/models/cricket_<variant>.glb`）：**tiger/assassin 各 153 个部件、ironfrost 157 个（多一对甲质角突），约 11.4~13.7k 三角面**，包含分段腹部（loft 椭球
  截面 + 腹节棱线）、前胸背板、复眼/单眼、唇基与上颚、口须、触角（贝塞尔路径扫掠）、
  两片贴合腹部的翅盖（叶片截面，可绕翅根开合）、三对分节足（基节→股节→膝球→胫节→
  踝→跗节，后足带距刺与跗爪）与尾部双尾须。罐壁、砂地、土丘与表面纹理全部由代码/Canvas
  生成，**零外部请求、零外部资源**。

  想改模型：编辑 `assets/model-src/gen_cricket.py` 里的截面/关节参数，或调整文件头的
  `VARIANTS` 表（躯干宽高、腿粗细与外展、头型、触角长、翅盖跨度、后腿肌腹、距刺），然后：

  ```bash
  cd assets/model-src
  for v in tiger assassin ironfrost; do python3 gen_cricket.py $v; done
  for v in tiger assassin ironfrost; do
    npx -y sculta-3d eval --strict --scene --out ../models/cricket_$v.glb cricket_$v.sculta
  done
  ```

  品种差异（不是缩放，是不同几何；三款体长宽比 2.25 / 4.07 / 1.75，两两差异均 >15%）：

  | 特征 | 赤砂将军（tiger） | 玄青刺客（assassin） | 铁甲霜虬（ironfrost） |
  |---|---|---|---|
  | 躯干宽（body_w） | 1.24× | 0.80× | **1.42×** |
  | 躯干高（body_h） | 1.14× | 0.88× | **0.78×**（扁） |
  | 体长（body_len） | 0.94× | 1.10× | 0.84× |
  | 实测体长宽比 | 2.25 | 4.07 | 1.75 |
  | 腿半径 / 外展 | 1.26× / 0.90× | 0.78× / 1.16× | 1.34× / 0.80× |
  | 头 宽/高/长 | 1.14 / 1.10 / 0.94 | 0.88 / 0.92 / 1.08 | 1.22 / 0.86 / 0.88 |
  | 触角长 | 0.86× | 1.26× | 0.72× |
  | 翅盖跨度 | 1.03× | 0.95× | 1.10× |
  | 后腿股节 | 1.28×（顶翻发力） | 0.88× | 1.06× |
  | 定位 | 重甲 · 顶翻型 | 突袭 · 快攻型 | 重甲 · 守桩型 |

  三款的**材质**也按品种分档（不靠贴图：GLB 无 TEXCOORD_0，环境无 envMap）：

  | 材质 | 赤砂将军（tiger） | 玄青刺客（assassin） | 铁甲霜虬（ironfrost） |
  |---|---|---|---|
  | 体色（palette body） | `#54270f`（线性亮度 0.034） | `#4a6b52`（0.126） | `#7e8996`（0.245） |
  | 躯干 roughness | 0.56（半哑光） | 0.74（哑光） | 0.30（硬高光） |
  | 腿 roughness | 0.70 | 0.84 | 0.42 |
  | 翅盖 roughness / gloss | 0.38 / 0.60 | **0.22 / 1.00（哑光鞘翅）** | 0.28 / 0.90 |
  | 眼缘 roughness | 0.30 | 0.20 | **0.16 / metal 0.30** |

  品种差异只走 roughness 不走 metalness：场景只有方向光与点光、**没有 envMap**，
  PBR 的 metalness 语义是"反射环境"，高 metal 只会把 diffuse 抽干 → 物件黑成剪影
  （实测铁甲第一版 metal 0.16 侧视整只纯黑）。三款体色明度刻意拉成暗/中/亮三档
  （两两比值 1.95 / 3.73 / 7.28），冷色品种在暖光（key `#ffebd2`）下才不会发黑。

  另有一层**逐顶点色**（GLB 的 `COLOR_0`）：`gen_cricket.py` 给每个部件按语义角色
  烘焙纵向渐变（腹部底暗、翅盖几乎不压、眼缘与齿尖最暗），前端 `tint()` 按族打开
  `vertexColors` 直接乘在基色上。注意 sculta 的 `vcolor(ao=k)` **不是几何凹角 AO**，
  而是沿部件自身局部 Y 轴的归一化渐变（受控实验确认），强度只给柔和塑形级
  （ao 0.09~0.27，底部保留 55%~82%），否则整只被压暗一半。

- **确定性仿真**：固定 120Hz 步长、mulberry32 随机源，同一 seed 可逐帧复现。
- **完整 API**：观测 / 移动 / 出招 / 接管 / 重置 / 事件流，另附 WebSocket 30Hz 状态推送。
- **内置 AI**：三档难度，与玩家使用完全相同的意图接口；实测难度矩阵严格有序。

---

## 快速开始

```bash
npm install
npm start           # http://127.0.0.1:8787
```

打开浏览器进入 `http://127.0.0.1:8787/`：
- 「观看 AI 对战」——两端默认都是 AI；
- 「接管左侧上场」或按 `T`——键盘控制左侧蛐蛐。

局域网访问（状态栏）：`server-url.txt` 只声明首页入口；服务默认只绑定 `127.0.0.1`，
要局域网可访问请显式设置 `HOST=192.168.1.83 node server/index.mjs`。

---

## 键位

| 键 | 功能 |
|---|---|
| `W A S D` / 方向键 | 走位（相对镜头方向） |
| `Shift` | 冲刺（消耗体力） |
| `1 2 3 4` | 顶牛 / 冲撞 / 甩鞭 / 振翅威吓 |
| `T` | 接管左侧 / 交还 AI |
| `V` | 镜头跟随 / 自由（自由模式可拖拽、滚轮缩放） |
| `M` | 音效开关（WebAudio 合成，无音频文件） |
| `P` | 展开 API 面板 |
| `F` | 全屏 |

---

## 世界约定

| 项 | 约定 |
|---|---|
| 坐标 | XZ 平面为地面，**Y 轴向上**（Three.js 同款） |
| 长度 | 米。蛐蛐体长约 **5 cm**，蛐蛐罐直径 **26.4 cm**，壁高 11.8 cm |
| 角度 | 度。`headingDeg = 0` 面向 **+X**，增大时朝 **-Z**（俯视逆时针） |
| 时间 | 毫秒。单局默认 75 秒 |
| 蛐蛐标识 | `A` / `left` / `ququ:left`，`B` / `right` / `ququ:right` |

观测中的 `bearingDeg`、`faceDeg`、`headingDeg` 全部同一定义：
`atan2(-dz, dx) * 180 / PI`，`dx/dz` 为 XZ 平面上的位移。

---

## HTTP API（前缀 `/api/v1`）

所有 POST 请求体为 JSON，响应为 JSON。错误统一形如
`{"ok": false, "error": {"code": "...", "message": "...", "retryAfterMs"?: n}}`。

### 1. 读

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 存活、当前局号 |
| GET | `/meta` | 版本、坐标约定、技能表、蛐蛐品种、端点索引、curl 示例 |
| GET | `/arena` | **地形**：罐半径/壁高、出生点、土丘列表、**高度网格（97×97）** |
| GET | `/state` | 完整快照：双方血量/体力/架势/冷却/动作、关系（距离/方位/墙面距离） |
| GET | `/fighters` | 双方公开信息 + 相对关系 |
| GET | `/fighters/:side` | 单侧 |
| GET | `/fighters/:side/observation` | **单侧观测（对手信息）**：自身位置/朝向、对手距离/方位/朝向/动作、可用技能与是否就绪 |
| GET | `/fighters/:side/skills` | 技能表 + 剩余冷却 / 可否出手 |
| GET | `/events?after=<id>&limit=<n>` | 事件游标拉取（命中、倒地、出招、结束…） |
| GET | `/match` | 状态与上一局结果 |

### 2. 写

| 方法 | 路径 | 请求体 |
|---|---|---|
| POST | `/intent` | `{"side"\|"socket", "intent": {"moveX", "moveZ", "sprint", "faceDeg", "autoAttack"}}` |
| POST | `/skill` | `{"side"\|"socket", "skill": "charge", "faceDeg": 0}` |
| POST | `/controller` | `{"side", "controller": {"kind": "ai"\|"manual"\|"none", "difficulty": "easy"\|"normal"\|"hard"}}` |
| POST | `/pause` | `{"paused": true}` |
| POST | `/reset` | `{"variantA", "variantB", "seed", "arena", "controllers", "names", "timeLimitMs", "autoRematch"}` |

`intent` 语义：
- `moveX/moveZ` 为**世界坐标单位向量**（会自动归一化到长度 1），0,0 表示停步；
- `faceDeg` 为朝向，`null` 表示自动面向移动方向（执行动作期间被锁定）；
- `autoAttack=true` 时贴身自动出「顶牛」，避免每个 agent 都要自己轮询攻击距离；
- `skill` 字段也可以直接放在 intent 里，等价于调用 `/skill`。

### 3. 单侧观测示例

```bash
curl -s http://127.0.0.1:8787/api/v1/fighters/A/observation | jq
```

```json
{
  "schema": "ququ.observation/v1",
  "side": "A",
  "self": {
    "hp": 112, "stamina": 42.5, "balance": 6.2, "fallen": false,
    "x": -0.0537, "z": 0.0021, "headingDeg": 3.7,
    "wallDistance": 0.078, "facingOpponentErrDeg": 0.4
  },
  "opponent": {
    "side": "B", "hp": 89, "distanceM": 0.018,
    "bearingDeg": 36.5, "headingDeg": 187.2, "facingMeErrDeg": -29.1,
    "action": {"id": "charge", "phase": "windup"}
  },
  "skills": [
    {"id": "bump", "ready": true, "cooldownMs": 0, "rangeM": 0.03},
    {"id": "charge", "ready": false, "cooldownMs": 1340, "rangeM": 0.088}
  ]
}
```

### 4. 一个完整脚本示例（接管并驱赶对手撞墙）

```bash
# 1) 把左侧换成 manual
curl -s -X POST http://127.0.0.1:8787/api/v1/controller \
  -H 'content-type: application/json' \
  -d '{"side":"A","controller":{"kind":"manual"}}' >/dev/null

# 2) 循环下发意图 & 出招
while :; do
  OBS=$(curl -s http://127.0.0.1:8787/api/v1/fighters/A/observation)
  DIR=$(echo "$OBS" | jq -r '.observation.opponent.bearingDeg * 3.14159 / 180')
  MX=$(echo "$DIR" | awk '{print cos($1)}')
  MZ=$(echo "$DIR" | awk '{print -sin($1)}')
  curl -s -X POST http://127.0.0.1:8787/api/v1/intent \
    -H 'content-type: application/json' \
    -d "{\"side\":\"A\",\"intent\":{\"moveX\":$MX,\"moveZ\":$MZ,\"sprint\":true}}" >/dev/null
  JI=$(echo "$OBS" | jq -r '.observation.opponent.distanceM')
  if awk "BEGIN{exit !($JI < 0.075)}"; then
    curl -s -X POST http://127.0.0.1:8787/api/v1/skill \
      -H 'content-type: application/json' \
      -d '{"side":"A","skill":"charge"}' >/dev/null
  fi
  sleep 0.1
done
```

---

## WebSocket `/ws`

连接后立即收到 `welcome`（含 meta / 初始快照 / 地形），随后：

| 消息 | 频率 | 内容 |
|---|---|---|
| `state` | 30 Hz | 完整快照 |
| `event` | 事件触发 | `hit` `skill_start` `interrupt` `shield` `fall` `ko` `match_start` `match_end` `wall_bump` |
| `ack` / `error` | 应客户端请求 | 结果与错误码 |

客户端发送：

```json
{"action": "intent",     "side": "A", "intent": {...}}
{"action": "skill",      "side": "A", "skill": "swipe"}
{"action": "controller", "side": "A", "controller": {"kind": "ai", "difficulty": "hard"}}
{"action": "pause",      "paused": true}
{"action": "observe",    "side": "A"}     // 立即返回一次单侧观测
{"action": "ping"}
```

---

## 技能表

| ID | 名称 | 冷却 | 体力 | 范围 | 弧度 | 伤害 | 失衡 | 说明 |
|---|---|---|---|---|---|---|---|---|
| `bump` | 顶牛 | 320ms | 7 | 3.0cm | 72° | 5 | 8 | 基础推挤，贴近自动触发 |
| `charge` | 冲撞 | 1600ms | 12 | 8.8cm | 32° | 18 | 30 | 蓄力前冲，打出高失衡，恢复期长 |
| `swipe` | 甩鞭 | 1100ms | 9 | 3.7cm | 235° | 11 | 16 | 近身横扫，主要拍掉架势 |
| `guard` | 振翅威吓 | 2600ms | 10 | 6.0cm | 100° | 4 | 40 | 3.8 秒内受伤/失衡降低 58%，并威吓正前方 |

动作分三段：`windup`（蓄力，可被打断）→ `active`（命中判定窗口）→ `recover`（破绽）。
**失衡值累计到 100 即翻倒判负**；血量归零或低于 4% 同样判负；超时按血量百分比判定。

---

## 对局规则

- 倒计时 3.2 秒（此期间可朝向，不能移动/出招）；
- 单局 75 秒，或任一方血量见底 / 失衡满 100 翻倒即结束；
- 结束 9 秒后自动开下一局（`autoRematch`，可通过 `/reset` 的 `autoRematch:false` 关闭）；
- 每局重置冷却、体力、血量与环境。

---

## 自定义地形

`/reset` 传入 `arena` 字段即可：

```json
{
  "arena": {
    "type": "circular",
    "radius": 0.15,
    "wallHeight": 0.13,
    "spawnA": [-0.06, 0, 0],
    "spawnB": [0.06, 0, 180],
    "obstacles": [
      {"id": "jade", "center": [0, 0.05], "radius": 0.02, "height": 0.006, "material": "jade"},
      {"id": "amber", "center": [-0.05, -0.04], "radius": 0.015, "height": 0.004, "material": "amber"}
    ]
  }
}
```

虫子会真实地沿土丘爬坡（`terrainHeight` 决定身体高度，坡度影响加减速），
`/arena` 返回的 97×97 高度网格可用于任何外部物理/寻路。

---

## 项目结构

```
src/            共享内核（服务端与测试使用，纯逻辑）
  math.mjs        角度/向量/确定性随机
  config.mjs      世界尺寸、身体参数、AI 难度、默认对局
  skills.mjs      技能数据
  fighters.mjs    蛐蛐品种、运行时状态、快照
  arena.mjs       地形归一化、高度场、碰撞约束
  fight.mjs       对局仿真（120Hz 定步）
  ai.mjs          内置 AI（三档难度）
server/index.mjs  HTTP + WebSocket 服务、静态资源
public/           前端（Three.js 页面、HUD、特效、音效）
assets/model-src/ 蛐蛐模型生成器（Python → Sculta-Pipe）
assets/models/    sculta 编译出的三个品种 GLB（cricket_tiger / cricket_assassin / cricket_ironfrost）
scripts/smoke.mjs 端到端 API 冒烟（23 项）
scripts/balance.mjs 难度矩阵与三品种两两胜率回归
scripts/check-mirror.mjs 左右镜像对称几何断言（三款共 56 对）
scripts/check-abdomen.mjs 腹部体节棱线 + 距刺/跗爪几何断言
scripts/model-check.mjs  部件间几何体检（脱离/重叠/退化/整体尺度）
scripts/material-check.mjs 材质差异自检（37 项：品种手感参数、材质共享、COLOR_0 生效、专属族覆盖、族类区间矩阵）
scripts/check-species-trait.mjs 品种专属特征（15 项：该有的有/不该有的没有、剪影抬升、根部贴合、注释-实现一致）
scripts/check-eye.mjs 复眼可读性（27 项：face 特写 + 游戏机位两套口径下的眼区高光、眼缘与逐件可见）
scripts/check-abdomen-visibility.mjs 腹侧可读性（17 项：vent 视角腹面非黑占比比基线高 ≥15pp、棱线对比 ≥1.2、腿不跟着亮）
scripts/check-bump.mjs 表面细节（32 项：主力 6 类带 TEXCOORD_0+TANGENT+COLOR_0、bumpMap 只挂有 UV 的、像素差异 ≥1%、体积 ≤25%）
scripts/check-game-silhouette.mjs 游戏机位辨识度（口径一致性 + 三款两两可辨 + ironfrost 角突几何与材质可读性 + 三款×10 组可读性盘点）
scripts/animation-check.mjs 动画/材质自检（17 项，含「改名后静默失去材质」检测）
scripts/inspect-model.mjs + model-inspector.html  逐视角模型截图（/__insp）
scripts/render.js  Playwright 截图自检
```

## 验证

```bash
npm test                # 冒烟（23 项）+ 平衡性回归 + 镜像/腹节/几何体检 + 品种特征/材质/复眼/表面细节/腹侧/游戏机位，任一失败退出码非 0
npm start               # 另开终端
node scripts/render.js /tmp        # 截图自检：页面无错误、蛐蛐在安全区
npm run anim                       # 动画/材质自检（17 项）：腿在动、三角步态反相、技能姿态、材质命中
npm run check:material             # 材质差异自检（32 项，自己起临时服务，不需要 npm start）
npm run check:eye                  # 复眼可读性（27 项：face 特写 + view=game 两套口径，自己起临时服务）
npm run check:bump                 # 表面细节（32 项，UV 落盘 / bumpMap 挂载 / 像素可见，自己起临时服务）
npm run check:abdomen:visibility   # 腹侧可读性（17 项，vent 视角腹面/棱线，自己起临时服务）
npm run check:game-silhouette      # 游戏机位辨识度（口径 + 两两可辨 + 角突几何/材质 + 三款×10 组盘点，自己起临时服务）
npm run check:snapshot             # 截图回归（需服务端）：与基线逐像素比对，改材质会被抓
npm run check:snapshot:update      # 确认画面变化符合预期后重建基线（基线入 git）
node scripts/inspect-model.mjs /assets/models/cricket_ironfrost.glb /tmp/m   # 8 视角模型截图
```

注意 `npm test` 不需要服务端（每个脚本自己起 in-process app），而 `render.js` / `check:snapshot`
需要 `npm start` 先跑起来，所以没串进 `npm test`——改模型或改 `cricket.js` 材质之后要单独跑一次。

`npm test` 由十个脚本串联而成，分开也能单独跑：

| npm 脚本 | 脚本 | 查什么 |
|---|---|---|
| `npm run smoke` | `smoke.mjs` | HTTP/WS 端到端（23 项），含三款模型可路由、剪影两两可区分 |
| `npm run balance` | `balance.mjs` | 三档难度矩阵严格有序 + 三品种两两镜像胜率 35%~65% |
| `npm run check:mirror` | `check-mirror.mjs` | 左右同名部件镜像位置对称（三款 56 对，含角突，容差 0.001m） |
| `npm run check:abdomen` | `check-abdomen.mjs` | 腹节棱线数量/等距/贴腹、距刺与跗爪贴住跗节 |
| `npm run modelcheck` | `model-check.mjs --strict` | 部件间几何体检（见下，含品种专属关节的条件契约） |
| `npm run check:species-trait` | `check-species-trait.mjs` | 品种专属特征：该品种有/其余品种没有、剪影抬升 ≥8%、根部插壳不开裂、注释承诺的段真的产出部件 |
| `npm run check:material` | `material-check.mjs` | 三款材质族逐项比对设计表 + 材质共享 + COLOR_0 生效 + 铁甲全族区间矩阵（见下） |
| `npm run check:eye` | `check-eye.mjs` | face 特写下眼区 p99 比周围头壳高 ≥20% 且关掉角膜后明显下降；view=game 下眼区仍高 ≥18%、内部对比 ≥2、眼珠/眼缘/角膜逐件可见（见下） |
| `npm run check:bump` | `check-bump.mjs` | 主力 6 类带 TEXCOORD_0+TANGENT+COLOR_0、bumpMap 只挂有 UV 的部件、带/摘 bump 像素差 ≥1%、体积增长 ≤25%（见下） |
| `npm run check:abdomen:visibility` | `check-abdomen-visibility.mjs` | vent 视角腹面非黑占比 ≥ 基线 +15pp、棱线 vs 邻接腹面 p50 ≥1.2、腿 p50 ≤45（见下） |
| `npm run check:game-silhouette` | `check-game-silhouette.mjs` | 游戏真实机位（view=game）下的辨识度：镜头口径与 updateCamera 逐项一致、三款两两形状或体色可辨、ironfrost 角突几何与材质仍可读、三款×10 部件组逐组像素/占比/亮度盘点（见下） |
| `npm run check:snapshot` | `snapshot-check.mjs` | 截图回归：真实材质渲染 vs 基线逐像素比对（需服务端） |

品种列表在 `check-mirror.mjs` / `check-abdomen.mjs` / `smoke.mjs` 里都**从
`assets/models` 目录自动发现**，不写死；新增品种无需改这些脚本，且不会被静默漏检
（曾经写死两款，加了第三款后两套检查仍全绿、实际一款没查）。

### `scripts/model-check.mjs`：部件间几何体检

`sculta eval --strict` 只保证**每个部件自己**是水密 manifold，看不见部件之间的问题。
模型改动多、最容易静默退化的正是部件之间：

- **关节脱离**：本该相连的两段分开了（改了缩放/偏移后最常见）。按**拓扑契约**
  `JOINT_PAIRS` 查：头↔颈膜、颈膜↔前胸、前胸↔躯干、头↔复眼/唇基，以及每条腿的
  股节↔胫节、胫节↔跗节、跗节↔双爪/距刺，尾须根部用单独 4mm 容差。
  只查契约对而不是"任意两个部件"——通用检测对触角尖/跗爪这种本就悬空的部位注定假阳性，
  而实测又会漏（head 抬 9mm 后与 neck 已断开，但 head 与触角的长包围盒仍相交 → 报 0mm）。
- **重叠**：本不该相交的部件相互穿插（翅盖埋进背板之类）。看**顶点云**而非包围盒——
  腹节棱线是细 tube 扫过一段弧，轴对齐包围盒几乎覆盖整段弧，用盒判会成片假阳性。
- **退化**：任一轴 < 0.05mm 的部件（某个乘法写错，部件缩成一点）。
- **整体尺度**：整只虫子 X 跨越（含触角/尾须）需在 45~100mm。

三个品种实测：tiger 153 部件 / 13396 三角面 / 65.2mm，assassin 153 / 13460 / 79.9mm，
ironfrost 157 / 13684 / 59.8mm；最紧关节间隙 0.85~3.15mm，最严重重叠 0%，退化 0。

**变异验证**（证明它真会报错，而不是永远绿）：把 `gen_cricket.py` 里 head 站表的 X
全部 `+5.0`，重新生成 tiger，再用同一检查器跑：

```bash
node scripts/model-check.mjs /tmp/mut_head_x5.glb   # 参数可直接给 .glb 路径
# → [mut_head_x5] FAIL  最紧关节间隙 3.97mm（head↔neck，阈值 1mm）
# → ✗ 关节断开 3.97mm：head ↔ neck（阈值 1mm）   退出码 1
```

### `scripts/material-check.mjs`：品种材质差异自检（37 项）

截图回归能抓到"画面变了"，但抓不到"**三款是否真的各有差异**"——三款一起被压暗
（或三款一起走同一档手感参数），截图回归反而可能因为基线同步更新而全绿。这个脚本
走游戏真实材质路径（`loadCricketTemplate` + `createCricketRig`，palette 从
`/api/v1/meta` 现取），逐条断言：

| 断言 | 拦什么 |
|---|---|
| 三款各 12 个材质族全部命中 | `ruleFor` 的正则/别名漏了某族 → 静默 fallback 成体色 |
| 同族部件共用一个材质实例（14~15 个实例 / 153~157 部件，角突是铁甲独有族） | 共享键混进部件名/基材名/uuid → 参数相同的部件被拆成多个实例 |
| 11 族开 `vertexColors` 且有 `color` 几何属性，eye 关 1 个（cornea 虽属 eye 语义但必须开） | `tint()` 没把 COLOR_0 接上（"GLB 里有 COLOR_0"其实白做） |
| 11 个族的 rough/metal **逐项精确等于** `MATERIAL_RULES` 叠加 `VARIANT_RULES` | 品种覆盖查错键（曾按 `rule.role` 查，role 只有 3 种 → 腿/尾须差异被吃掉） |
| leg / spine 的取值不等于 body 那档 | 上面那条的专门守卫（按 role 查时两者会全等于 body） |
| 最高 metal ≤ 0.55 | 无 envMap 时高 metal 把 diffuse 抽干 → 黑成剪影 |
| 三款体色线性亮度 ≥ 0.03，且两两比值 ≥ 1.5 | 冷色品种在暖光下渲染成黑块（实测刺客 #1b2a1e 亮度 0.020） |
| 品种专属族（只有部分品种有零件的族，目前只有 `horn`）必须有 `VARIANT_RULES[品种]._<族>` 覆盖 | 新增专属族时漏写覆盖 → 静默落回基值，角突与铁甲其他族不是一个质感（T13 实测角突 mean 68.3 vs 头壳 99.8） |
| 角突与头壳同族手感：`|rough差| ≤ 0.08`、`rough ≤ head.rough`、`metal ≤ head.metal × 1.5` | 角突覆盖写成"另一个质感"（锐到反光或糙到哑），在 46° 掠射下读不出甲面感 |
| ironfrost 每族都已分档（覆盖键 ∪ 实画族，齐了才放行） | 新增族忘进 `FAMILY_CLASS` 就静默生效（T14 变异：加 `_palp` → `未分档：palp` FAIL） |
| ironfrost 族级 rough 落在所属族类区间：甲面 [0.16,0.32] / 柔面 [0.24,0.85] / 玻璃 [0.06,0.12]，且每个值都等于「基值+品种覆盖」的设计值 | 铁甲整套甲面感某族掉档（T14 变异：`_horn` 0.40 → `甲面 rough=0.40 不在 [0.16,0.32]`；`_body` 0.10 → 同款 FAIL）。分三档而非一个全局区间，是因为复眼 .10 / 角膜 .08 本来就该比甲面锐一倍（check-eye 依赖），塞进甲面区间会把正确模型判错 |
| 细长件（触角/尾须/棱线）rough ≥ 0.55（三款都断言） | 几像素宽的管/脊变得太光滑 → 一条硬高光反白，形状反而没了（铁甲实测 0.60~0.62，是"不许掉进甲面档"的护栏） |
| 页面无 JS 错误 / 无外部 URL 请求 | 零外部资源约定（CDN 字体/脚本）被破坏 |

设计表（`MATERIAL_RULES` / `VARIANT_RULES`）是 `export` 出去**直接被本脚本 import** 的，
测试里不另抄一份——抄一份的后果是两边一起漂移还互相验证"通过"。

**变异验证**（改一处 → 断言必须 FAIL → 还原 → PASS，三条都实做过）：
1. 品种覆盖改回按 `rule.role` 查 → 8 条 FAIL（leg/pron/head/spine/antenna/cerci/rim/tooth
   全部报"期望 0.70 实得 0.56"）
2. `mat.vertexColors = false` → 3 条 FAIL（COLOR_0 生效 0/11 族）
3. 共享键追加 `${base.name}` → 3 条 FAIL（13 个实例 / 12 个族，"被拆开"明细直接指出）
   这条第一次没测出来：旧断言只看"实例总数 ≤ 族数+2"（13 恰好在上限内），
   正是为了拦住它才把断言改成语义化的"同族共用一个实例"。
4. 删掉 `VARIANT_RULES.ironfrost._horn`（T13 加守卫时实测）→ 2 条 FAIL
   （专属族覆盖 + 角突与头壳同族手感），都是新加的两条。
5. T14 三条：`_horn` rough 0.40 → 族不变量 FAIL（`horn 甲面 rough=0.40 不在 [0.16,0.32]`）；
   `_body` 0.10（滑进玻璃档）→ 同款 FAIL（`body 甲面 rough=0.10 不在 [0.16,0.32]`）；
   新增 `_palp` 不进分档表 → `未分档：palp` FAIL。

matrix 实测输出（37 项里的核心一行）：

```
body=0.30/0.10(甲面) wing=0.28/0.22(柔面) leg=0.42/0.04(柔面) pron=0.24/0.16(甲面)
head=0.26/0.10(甲面) spine=0.70/0.06(柔面) ridge=0.60/0.08(柔面) antenna=0.62/0.02(柔面)
cerci=0.60/0.02(柔面) eye=0.10/0.55(玻璃) rim=0.16/0.30(甲面) tooth=0.30/0.34(甲面)
cornea=0.08/0.18(玻璃) horn=0.22/0.04(甲面)
```

（柔面区间的下限 0.24 是给「柔面族被甲面覆盖吞成硬块」留的护栏，铁甲实际都在 0.28 以上。）

### `scripts/snapshot-check.mjs`：截图回归（材质/观感）

几何体检只查尺寸、位置、连通，**查不出材质和观感**——把翅盖染成体色、把头壳调暗、
把眼缘高光去掉，几何全绿、数值全绿，但画面已经不对。这个脚本补上这一层：

- 走 `/__insp?realmat=1`，用**游戏真正在用的**材质（`cricket.js` 的
  `loadCricketTemplate` + `buildRig`，含 palette 着色、凹凸贴图、描边壳），
  palette 从 `/api/v1/meta` 现取，不在检视页另抄一份。
- 每款取 4 个视角（iso / side / top / vent），与 `assets/models/.snapshots/.base/`
  里的基线逐像素比对，差异超 0.2% 即 FAIL。
- headless Chromium + SwiftShader 是纯软件光栅化，同输入渲染结果**逐字节一致**
  （实测 md5 相同、差异 0.000%），所以基线可以是精确比对而不是模糊匹配。
- 改模型/改材质属预期变化，跑 `npm run check:snapshot:update` 重建基线，把
  「画面变了」变成一个需要人点头的动作，而不是悄悄发生。

**变异验证**：只把 `cricket.js` 里 `head` 一条规则由 `shade 0.94 / rough 0.62`
改成 `0.20 / 0.20`（其余不动，几何一字未改），三款全部 FAIL：

```
[tiger] FAIL       iso 1.251%  side 0.663%  top 1.121%  vent 0.449%
[ironfrost] FAIL   iso 1.253%  side 0.440%  top 1.113%  vent 0.570%
[assassin] FAIL    iso 0.634%  side 0.466%  top 0.815%  vent 0.334%   （阈值 0.20%）
```
改回原值后重建基线，复跑三款 4 视角全部 0.000%。

### `scripts/check-eye.mjs`：复眼可读性（27 项）

几何体检、材质表比对、截图回归三层都有「眼睛」的盲区：

- 复眼基色是 `#0a0806`（近黑），场景里**没有 envMap**，ACES 曝光 0.66 下
  复眼渲染成一颗纯黑洞 —— 几何全绿、材质表全对、截图回归因为基线同步更新也全绿，
  但玩家看到的头是"没有眼睛"的。
- T8 的解法不是把眼珠提亮（会变成灰球、丢掉"复眼"的读法），而是给复眼加一层
  **角膜壳**（`cornea_l` / `cornea_r`：眼珠同心、半径 1.06 倍、球心沿体侧外法线推
  0.12r、走 `palette.highlight`、roughness 0.08），方向光在壳面留一个锐利高光点。
- 这个脚本量的是"这个高光真的跳出来了吗"。它不靠坐标、不放基准点：

| 断言 | 量法 | 拦什么 |
|---|---|---|
| 眼区 p99 ≥ 周围头壳 p99 × 1.20 | A 图全脸 / B 图隐藏 `cornea_.*,eye_.*,eye_rim_.*,ocellus_.*`；眼区 = 两图亮度差 > 4 的像素；周围头壳 = 眼区外扩 14px 环内的可见像素 | 角膜被压暗、被头壳埋掉、或被染成体色 |
| 关掉角膜后眼区 p99 ≤ 原值 × 0.90 | C 图只隐藏 `cornea_.*`，仍用 A/B 求出的眼区掩码 | 亮度其实来自眼珠/眼缘，角膜只是"顺带" |
| 三款 `cornea_l` 走角膜规则且与 eye 参数不同 | 页面内 `import('/js/cricket.js')` 直接调 `ruleFor`（**已 export**，测试不另抄映射） | 角膜材质条目被删或被误接到 eye → 静默 fallback 成 body |
| 页面无 JS 错误 / 无外部资源请求 | 与 material-check 同一套钩子 | 零外部资源约定被破坏 |

三款实测（face 特写 zoom 0.30、target=head，见 `cricket.js` 里 shade 1.40 的取法）：

| 品种 | 眼区像素 | 眼区 p99 | 周围头壳 p99 | 高出一档 | 关掉角膜后 |
|---|---|---|---|---|---|
| tiger | 10095 | 129 | 34 | +279% | 29% |
| assassin | 5366 | 178 | 90 | +98% | 50% |
| ironfrost | 13432 | 194 | 130 | +49% | 67% |

（"高出一档"= `眼区 p99 / 周围头壳 p99 − 1`，验收线是 +20%。ironfrost 的头壳
自己就有一大片高光（p99 130），基准被抬高，所以它的提升最小 —— 这也是为什么
shade 取 1.40 而不是 1.00：1.00 时三款分别是 +151% / +54% / +13%，ironfrost 会掉线。）

**变异验证**（两条都实做过）：把 `MATERIAL_RULES.cornea` 改成与 `eye` 完全一致
（`isCornea:false, shade 1.00, rough 0.10, metal 0.55`）→ 9 条 FAIL（三款"只高
13%、81%、73%"+"关掉角膜后仍有 90%、123%、138%"）；把 cornea 规则整条删掉（退回
body）→ 7 条 FAIL。还原后 14 项全过。

#### 游戏机位眼区可读性（T16，13 项）

上面 14 项全部跑在 face 特写（zoom 0.30、target=head）—— 玩家一帧都看不到那个机位。
T15 组级盘点把眼区（`eye` + `eye_rim` + `cornea` + `ocellus`）量成 ironfrost 游戏机位
下的**全模最暗组**（mean 52.1，躯干 109.9、腹节 119.1）。但那是个混杂量：眼珠本身
就该近黑（T8 刻意关掉顶点色，避免被纵向渐变吞成纯黑）。T16 先把眼区拆开逐件量：

| 逐件可见（view=game） | tiger | assassin | ironfrost |
|---|---|---|---|
| `eye_l/r` 眼珠 p50 | 0.9 | 10.4 | 0.8 |
| `eye_rim_l/r` 眼缘 p50 | 53 | 71 | 70 |
| `cornea_l/r` 角膜 p50 / p99 | 122 / 227 | 171 / 249 | 185 / 234 |
| `ocellus` 单眼像素 / p50 | 10 / 38 | 7 / 46 | 9 / 9 |

结论是**非材质缺陷、是口径缺口**：T8 的「眼珠近黑 + 角膜一层锐高光」在游戏机位仍然
成立，缺的只是没人把它量在玩家机位。于是新增四条断言（A 全模 / B 隐藏眼簇 /
C 只隐角膜，用 A-B 亮度差 > 4 取眼区，紧邻头壳环 R=6px——游戏机位下眼区直径只有
8~14px，14px 环会够到翅面高光）：

| 断言 | 门槛 | 实测 tiger / assassin / ironfrost | 拦什么 |
|---|---|---|---|
| 眼珠 / 眼缘 / 角膜逐件可见 | matched ≥1 且 px ≥20 / 30 / 30（ocellus 仅观测） | 127 / 118 / 133；69 / 71 / 72；133 / 130 / 141 | 眼几何被头壳埋掉、部件改名导致组静默变空白 |
| 眼区 p99 ≥ 紧邻头壳 p99 × **1.18** | 1.18 | 1.52 / 1.56 / 1.22 | 游戏机位下眼睛没有高光可读 |
| 眼区内部对比 p99/p50 ≥ **2.0** | 2.0 | 3.68 / 3.65 / 3.66 | 眼区读成一片平涂（暗部被提亮成灰球） |
| 关掉角膜后眼区 p99 ≤ **0.90** | 0.90 | 0.59 / 0.83 / 0.57 | 高光其实来自眼珠/眼缘，角膜只是顺带 |

门槛取值理由：
- **1.18** 而不是 face 特写的 1.20：game 机位下最暗款（ironfrost）实测只有 1.22，
  头壳自己有一片大高光（p99 188）把基准抬得很高。留 3% 抖动余量，又不放行「角膜
  整条消失」的回退（变异实测降到 1.07 / 1.00 / 0.92）。
- **0.90**：assassin 实测 0.83 是三者最高 —— 它的 `_eye` 覆盖 rough 0.06 / metal 0.30
  让眼珠本身也反光（玄青刺客的品种设计），0.90 正好容下它，又不放行「关角膜不掉亮度」。
- **ocellus 只观测**：单眼在 game 机位只有 7~10px，给它设像素门槛会变成
  「截图分辨率断言」而不是可读性断言。

**变异验证（T16，三条都实做过，改一处 → FAIL → 还原 → PASS —— 覆盖四条断言）**：
① 把 `MATERIAL_RULES.cornea` 改成哑光暗色（`shade 0.60 / rough 0.90`）→ 新段 3 条 FAIL
（tiger 107%、ironfrost 92% 都掉到 1.18 以下；assassin 因眼珠自带反光关角膜后仍 100%）；
② 把 `eyeBody` / `eyeRim` 的匹配正则改成永不命中 → 三款「正则匹配 0 个 mesh」共 6 条 FAIL；
③ 把 `GAME_MIN_LIFT` 由 1.18 抬到 1.60 → 三款分别 152% / 156% / 122% 全部 <160%，
3 条 FAIL。②+③ 合跑一次输出 9 项失败。还原后 27 项全过。

### `scripts/check-abdomen-visibility.mjs`：腹侧可读性（17 项）

几何、材质、截图回归、复眼四层都看不见「腹面黑成一块」这个问题：

- 场景里所有灯都在蛐蛐**上方**（key/fill/rim 的 Y 分量全为正、spot 在头顶、
  hemisphere 的地面色近黑），腹面法线朝下，收不到任何一盏的直射。
- 于是 vent 视角（唯一能看见腹节棱线的角度，正面/侧面全被翅盖住）里腹侧是
  纯 0 的黑块，9 条 `abd_ring` 棱线在纯黑上完全读不出来。
- 原 `spine` 族 `shade 0.55` 让棱线**比体色暗 45%**，与被打亮的腹面同向趋同，
  9 条节线糊成一片"更暗的糊斑"。

T9 的三处改动：

1. **棱线独立成 `ridge` 材质族**：`shade 1.35`（亮环）+
   `glow: {color:'#ffd8a8', strength:0.14}`（自发光亮边）。0.085mm 的细管在
   掠射光下靠 roughness 拉不出稳定高光，自发光把它从"整体亮一档"变成"自带亮脊"。
   铁甲有品种覆盖 `_ridge: {rough: 0.60}`（细管太光滑会反白成硬高光、看不出节线）。
2. **罐底反光挂在 rig 自身**（`cricket.js` 的 `buildRig`，`pitchGroup` 下）：
   `PointLight('#ffb878', 0.20, 0.25×体长, 1.6)`，位置在脚底平面下方 `0.12×体长`。
   不能放 `renderer.js` 的场景里：蛐蛐每帧在场地里移动，固定位置的点光只对
   走过原点的个体有效。灯必须在腹面**下方**（负 y）—— 第一版放 `y=+0.006`
   埋进身体，腹面法线朝下、`dot(N,L)<0`，实测补光完全无效。
3. **tiger 体色 `#54270f → #7d421c`**（线性亮度 0.034 → 0.098）：
   原来 tiger 0.034 / assassin 0.126 / ironfrost 0.245 差 4~7 倍，同一盏灯下
   tiger 永远差 8pp。提亮后三款明度比 1.51 / 2.94 / 1.95（material-check 断言 ≥1.5）。

| 断言 | 量法 | 拦什么 |
|---|---|---|
| 腹面非黑占比 ≥ 基线 +15pp | A=全模、B=隐藏 `body,outline_body,abd_ring_.*,outline_abd_ring_.*`；差分像素=「可见躯干」；统计亮度 ≥32 占比 | 腹面又压回黑块（灯被删/被移到 ±y 正值/灯被从 rig 摘掉） |
| 棱线 p50 ≥ 邻接腹面 p50 × 1.20 | A=全模、B=隐藏棱线；棱线=差分像素、邻接腹面=棱线外扩 10px 环内的可见像素 | 棱线又比腹面暗（退回 `spine` shade 0.55）或淹没在腹面里 |
| 棱线 p50 ≥ 60 | 同上 | 整张图被压黑、对比度虚高 |
| 腿 p50 ≤ 45 | 只显示腿（`only` 正则列足部全部部件），用 A 图的亮度 | 补光过头变成"从地里发光" |
| 腹面 ≥250 ≤ 1% | 可见躯干像素里亮度 ≥250 的占比 | 过曝 |
| 页面无 JS 错误 / 无外部资源 | 与 material-check 同一套钩子 | 零外部资源约定被破坏 |

基线 `BASELINE_PCT` 写死的是 **HEAD 版本（T8 后、T9 前）** 实测值
（tiger 28.5 / assassin 35.3 / ironfrost 23.0）。要重算：`git stash` 掉
`public/js/cricket.js` 与 `src/fighters.mjs` 后跑 `node scripts/check-abdomen-visibility.mjs --baseline`。
只写绝对阈值（如"≥50%"）会让基线本来就高的品种失去意义 —— assassin 基线 35.3%
是它的体色本来就最亮。

三款实测（vent / zoom 1.05 / `target=abdomen` / `realmat=1`，洋红背景取剪影）：

| 品种 | 腹面 ≥32（基线→新） | 增量 | 棱线 p50 | 邻接腹面 p50 | 对比 | 腿 p50 |
|---|---|---|---|---|---|---|
| tiger | 28.5% → 73.2% | +44.7pp | 98 | 34 | 2.88 | 22 |
| assassin | 35.3% → 81.3% | +46.0pp | 109 | 53 | 2.04 | 34 |
| ironfrost | 23.0% → 83.5% | +60.5pp | 118 | 57 | 2.08 | 34 |

基线时棱线对比是 **0.34 / 0.18 / 0.15**（棱线比腹面更暗 —— 这就是原来糊成一片的
量化形态），三款可见棱线像素只有 3254 / 1862 / 5673 px；改后 7979 / 3774 / 9434 px。

**为什么不断言"数连通域=9 条"**：棱线是真实几何、一直都在，腿会盖住中段、翅会切断
两侧；列投影实现在基线和新版都数出 26~31 个峰（腿边缘碎块混进来），这个数不区分
"看得见"和"看不见"。真正的差异在棱线的**亮度**和**与腹面的对比**，所以量这两个。

**踩过的两个坑**（都写进了代码注释，防止下一轮重复）：

- 检视页原来只把 `rig.model` 加进场景，而 T9 的灯挂在 `outer→pitchGroup` 上 ——
  量出来的永远是"没有补光"的旧值，改 `cricket.js` 的灯参数一个像素都不变。
  现在挂整个 `rig.outer`（只摘掉 badge 名牌与接触阴影），层级与游戏完全一致。
- ES 模块在同一浏览器进程里会被缓存，`MATERIAL_RULES` 在模块**首次加载时**取。
  调参后重开页面还是旧材质 —— 实测改了 4 组参数、4 次一模一样像素，白扫一轮。
  检视页现在支持 `bust=<ms>` 并把它拼进 `import` 的 query。

冒烟里的两条**几何断言**同样是为了拦静默退化，并且都做过反向验证
（故意改坏 → 用例失败 → 恢复 → 通过）：

- 模型比例合理：体长宽比 2.2~5.0、头宽/胸宽 0.45~0.9、头长/体长 0.12~0.4，
  且头必须与前胸/颈部衔接
- 三款剪影两两可区分：体长宽比差异 >15%（防止有人把多个变体改成同一个模型）

### `scripts/check-bump.mjs`：表面细节（32 项）

`MATERIAL_RULES` 从 T4 起每个主力族都写着 `bump: 'scale'`（体壳的细鳞纹），
`tint()` 也老老实实 `mat.bumpMap = surfaceMap(rule.bump)`。**但很长一段时间里它
等于一行注释**：GLB 的部件没有 `TEXCOORD_0`，Three.js 采样 bumpMap 时用的是全零
UV —— 整张贴图塌成一个点，`bumpScale` 写多少都一样。代码全在跑、材质检查全绿、
画面一点变化都没有。

这个检查分三层拦它：

**1) 几何层（直接读 GLB 二进制，不开浏览器）**

`gen_cricket.py` 的 `add()` 对 6 类主力外壳（`_UNWRAP_PARTS =
{"body","pronotum","head","neck","wing_l","wing_r"}`）在表达式末尾追加
`unwrap(angle=45, margin=0.01)`。sculta 的 `unwrap` 是纯 Rust LSCM conformal
展开 + MaxRects atlas 打包，**同时自动发 MikkTSpace `TANGENT`**；它只加属性、
不改几何，所以摆在管道**末端**（vcolor 之后）不会影响 `COLOR_0`。

| 断言 | 说明 |
|---|---|
| 6 类主力部件都带 `TEXCOORD_0 + TANGENT + COLOR_0` | 三个一起验 —— 有 UV 没切线时 Three.js 会退回屏幕导数近似，凹凸方向在曲面拐角处会翻转 |
| **非**主力部件不该有 `TEXCOORD_0` | 反向断言，防止"顺手全模型 unwrap"（全量实测体积 +111%） |
| 全部 mesh 都保留 `COLOR_0` | `unwrap` 在 vcolor 之后，属性能共存 |
| 体积增长 ≤ 25% | T10 前 594/592/598 KiB → 688/677/684 KiB（+15.7%/+14.4%/+14.4%） |
| 三角面数与 mesh 数与基线一致 | 纯加属性，拓扑不该变（13396 / 13460 / 13684；ironfrost 的 +224 三角面是 T11 角突的有意新增） |

**2) 材质层（走游戏真实路径）**：`loadCricketTemplate + createCricketRig` 重建
rig，按几何的 `uv` 属性把材质分两桶，**两向断言** —— 有 UV 的必须挂 bumpMap，
没 UV 的必须不挂。只验"挂了"会漏掉腿/触角上挂死贴图（采样到 UV(0,0)，多花显存零
效果）。另断言 `bumpScale ≥ 0.005`（T7 的 0.0009 在 65mm 体长上位移不到 1μm）。

**3) 像素层（真的看得见）**：同一机位渲染两次，第二次用 `page.evaluate` 遍历
render tree 把 `material.bumpMap` 置 null + `needsUpdate`，再 `__rerender()` 重画，
量差异像素占比。

| 机位 | T7 的 0.0009 | T10 的 0.03 / wing 0.022 |
|---|---|---|
| tiger / iso | 0.198% | **2.10%** |
| tiger / vent | 0.105% | **1.70%** |
| ironfrost / side | 0.125% | **1.60%** |

门槛 1% 卡在两者之间。实测三款材质分配：每款 **5 个带 UV 的材质挂 bumpMap**
（body/head/neck/pronotum/wing 五族；wing_l 与 wing_r 共享一个）、**9 个无 UV
材质正确没挂**。

三条变异验证（改坏 → FAIL → 还原 → 全过）：

1. `bumpScale` 改回 0.0009 → FAIL 6 项（三款 bumpScale 占位 + 三个机位像素差 0.198/0.105/0.125%）。
2. 把 tiger GLB 换回 T10 前版本（无 UV）→ FAIL 4 项（缺 TEXCOORD_0、无材质挂 bump、两个机位摘不到 bump）。
3. 全量 unwrap（体积 +111%）→ 被体积与非主力部件反向断言拦住。

顺带修掉一个老问题：`package.json` 里 `check:abdomen` 被定义了两次（后一条覆盖
前一条），腹节几何检查的 npm 入口实际指向了像素检查。现在拆成
`check:abdomen` 与 `check:abdomen:visibility`。

**为什么 `pron` 族有 2 个材质实例**：`pronotum` 在 unwrap 名单里（有 UV → 挂
bumpMap），`clypeus` 不在。共享键本来就有 `uv/nouv` 这一维，所以按族单一维度比对
会误报。`material-check` 的 #2 现在按 **(族, UV 状态)** 比对，每组仍须恰好 1 个实例。


`npm run anim` 专门拦「静默失效」——部件改名后动画找不到目标、或某姿态值恒为 0
这类不报错但画面是死的问题（曾经真的发生过：六条腿整整几轮都没动过）。它还会检查
**材质规则命中**：部件名没被材质正则覆盖时会静默回退成默认体色（不留神看不出来）。

实测数据（20 局/格，固定种子 1..20，三档难度矩阵）：

|  | easy | normal | hard |
|---|---|---|---|
| **easy** | 55% | 0% | 0% |
| **normal** | 100% | 60% | 0% |
| **hard** | 100% | 100% | 50% |

表中是「行方对列方」的胜率。三品种两两镜像交换（normal 难度）实测 tiger↔assassin 53%、
tiger↔ironfrost 50%、assassin↔ironfrost 55%，均在 35%~65%。

### `scripts/check-species-trait.mjs`：品种专属特征（15 项）

前面所有的检查都只查「**有的**部件对不对」，没有一个查「**该有的**部件有没有」。
于是 `gen_cricket.py` 里「头顶前部有一对甲质角突（见 `armor_horn` 段）」这句注释
带着品种参数表整整几轮，而 `armor_horn` 只在注释里命中过一次 —— 几何体检、材质表
比对、截图回归全部通过，因为**铁甲霜虬最该有的品种特征根本不存在**。这个脚本把
「品种专属特征」从注释承诺变成磁盘断言，分四层：

| 断言 | 拦的问题 |
|---|---|
| #1 该品种有这 4 个部件、**其余品种没有** | 品种专属 `_ONLY` 门控失效（串成三款都有，或谁都没有） |
| #2 角突把**自身头壳**抬高 ≥ 2.5% span，且是整模最高点 | 角突做太短（数值上存在、剪影上读不出来）；或被自家触角淹没 |
| #2b ironfrost 头顶比 tiger / assassin 的**头壳顶**高 ≥ 8% | 三款剪影几乎同构 —— 品种差异读不出来 |
| #3 根部顶点离头壳表面 ≤ 0.5mm，且 ≥10% 顶点真的在壳内 | 角突「粘上去」而不是「长出来」，正面能看到一条缝 |
| #4 注释引用的段在源码里存在、`_ONLY` 与特征表一致、段内真有部件构造 | **注释承诺了、代码没实现**（这次的病根） |

几个不显然的口径决定：

- **「头壳顶」只取 `head + clypeus`**，不含复眼/单眼/角膜/口器。单眼是一对半径
  0.21mm 的小珠，实测 tiger 的 `ocellus_l/r` 顶点到 9.56mm，而头壳 mesh 本身只有
  8.17mm —— 把它们算进基准，tiger 的「头壳顶」会被小珠凭空抬高 1.4mm，ironfrost
  的 10.31mm 就只剩 +7.8%。那测量的不是「角突不够高」，而是「基准量错了」。
  像素剪影实测用的正是头壳口径（`only=^(head|horn_.*|clypeus)$`），两者对齐。
- **根部不读包围盒，读顶点**。`head_top(x, y)` 是椭圆近似，头壳 loft 是 20 段直线，
  两者在角突根部所在截面有约 0.06mm 偏差；包围盒相交只能证明「盒子碰上了」，
  最远顶点 0.356mm 才是真正会被看到的那条缝。
- **内外判定用「最近三角形 + 面法线符号」而不是射线奇偶**。根部顶点距头壳表面
  ~0.1mm，射线在贴面处会因自退化三角形抖动，判反了就会说「粘上去的」。

实测（T12 定稿参数，R0=0.88 / L1=5.00 / OUT=1.30；T11 原 L1=3.00）：

```
tiger      头壳顶 8.17mm                     span 65.19mm
assassin   头壳顶 7.65mm                     span 79.95mm
ironfrost  头壳顶 7.48mm   角突顶 12.28mm    span 59.82mm
```

- 角突让自身头顶高出自己头壳 **+8.0% span**（门槛 2.5%）；是整模最高点
  （12.28 ≥ 触角梢 10.20mm）。
- 跨款：比 tiger 头壳顶高 **50.3%**、比 assassin 高 **60.5%**（门槛 8%）。
  像素层同口径实测 face 视角 ironfrost 164px / tiger 123px / assassin 81px，
  游戏机位见 `check-game-silhouette`（高出头壳 21px、占全模高 16.4%）。
- 根部：两侧各 7 个根部顶点，离头壳最远 0.356mm，100% 在壳内；`horn_base↔horn_tip`
  接缝最近 0.0002mm。

L1 从 3.00 提到 5.00 是 T12 的决定：特写机位 3.00mm 已让 face 视角辨识度翻倍，
但**游戏真实机位**（46° 俯视、FOV 36、RIM_Y 压相机高度）下这对角突只高出头壳
14px（1440×900 画面的 1.6%）—— 动态对局里读不出。T12 先试 4.20mm（17px，1.9%，
差 1px 未过「占画面高 ≥2%」门槛），定稿 5.00mm（21px，16.4% 全模高）。根部埋深
`surface-0.30` 不变，贴合自动保持；UV atlas 会因角突段变长而重排（MaxRects 全局
打包），全模 bump 采样位置随之微移——外观属预期变化，`check:snapshot --update`
重建基线即可。

**特征清单是人类知识，得手维护**：脚本能看出「ironfrost 有 horn」，但没法知道
「该不该有」。所以 `TRAITS` 表（部件名、归属品种、贴合对象、注释引用的段）和三款
参数一起演进 —— 和 `model-check` 的 `JOINT_PAIRS` 同一个道理。

配套改动：`model-check` 的 `FEATURE_JOINTS` 按「侧」整组做**条件契约**（该侧一个
都没有 = 合法跳过，部分存在 = 半截生成 FAIL，完整则查 anchor↔base、base↔tip）；
`check-mirror` 加 `^horn_` 正则（左右两对，共 56 对）；`check-bump` 把角突 4 段
按品种门控进 unwrap 名单；`material-check` 的族表按品种分层（`horn` 是铁甲独有族）。

第一版的教训值得记一笔：基部半径写成 **0.44mm** —— 与触角根部
（`ANT_PROF` 里 `0.44*cos/sin`）一模一样，face 视角下头顶那两根细棍被读成
**第二对触角**，品种差异反而变成了混淆。拉到 0.88mm（2 倍）后长径比从 6.5:1 降到
3.4:1，剪影上才是一段粗锥。

### `scripts/check-game-silhouette.mjs`：游戏机位辨识度

前面所有模型检查（`model-check` / `check-mirror` / `check-eye` / `check-bump` /
`check-abdomen-visibility` / `check:snapshot`）都跑在 `/__insp` 的**特写机位**：相机推到
`size.length()*zoom`，模型保持各自原始体长（tiger 65mm / assassin 80mm / ironfrost 60mm）。
但玩家一帧都看不到那个机位 —— 真实对局（`public/js/main.js` 的 `updateCamera`）里：

| 游戏实际做的 | 对模型含义 |
|---|---|
| 三款统一缩到 `MODEL_EXTENT_X = 0.05`（50mm 体长，tiger 另乘 1.02） | 原始体长差 65/80/60mm **被抹平** |
| `wantedDist = 0.155 + min(0.085, sep*0.42)`、`elevation = 0.80 + sep*0.18` | 约 **46°~48° 俯视侧视** |
| `RIM_Y = 0.118`（罐壁高），相机 `.y` 不低于 `rimY+0.008` | 低仰角被硬约束抬回罐口上方 |
| `FOV 36°`、纵横比 1.6（`renderer.js`） | 画面 1440×900，主体宽 ~26% |
| `lookTarget.y += dist*0.10` | 主体被抬进 HUD 之间的安全区 |

在这套机位下，「轮廓长度」被统一，**「宽」被 46° 俯视投影成「高」**，特写里清楚的
角突缩到十几像素。于是「特写全绿、游戏里认不出」完全可能，而且没有任何一条断言能抓。

脚本分五层拦：

1. **口径一致性**：`scripts/model-inspector.html` 的 `view=game` 把本次镜头参数挂在
   `window.__gameCam`；本脚本按 `updateCamera`/`renderer` 公式**在脚本里独立重算**
   （dist / 仰角 / FOV / RIM_Y 下限 / 纵横比），与页面值逐项比对。任何一项漂移就 FAIL ——
   防止「检视页改错了镜头」或「游戏改了参数没同步」，避免量的是玩家看不到的机位。
2. **三款两两综合可辨**：每对至少满足其一 —— 形状（躯干剪影高宽比相对差 ≥50% 或
   像素面积差 ≥40%）**或** 体色（躯干平均色 CIE76 ΔE ≥20）。允许「或」是因为三款产品
   分工不同：tiger↔assassin、assassin↔ironfrost 靠形状；而 **tiger↔ironfrost 形状几乎
   相同（面积差 1%），靠的是体色（ΔE 40.3，全场景最高）**。强求三对都靠剪影等于逼着
   破坏 tiger/ironfrost 各自合理的剪影。
3. **ironfrost 角突几何可辨**：`horn_*` 剪影梢比 `head+clypeus` 剪影顶高出 ≥ 画面高的 2%
   （=18px），占全模高 ≥12%，且落在头壳水平范围内。这条是 T11「兑现了特征但游戏里
   看不到」的延续。
4. **ironfrost 角突材质可读（T13）**：只看剪影**内**的本体像素（剔除 `outline_` 描边壳，
   描边是纯色放大背面壳、与材质无关），角突 mean ≥ 头壳本体 p50 的 90%、≥ 躯干本体 mean
   的 85%。T13 实测修复前角突 mean 60.5 / p50 62 = 头壳 p50 的 60%、躯干 mean 的 55%
   ——「几何上挑出来了，但暗到熔进头壳阴影」。门槛取 90%/85% 而非 85%/80%，是因为修复后
   实测 119%/109% 与头壳/躯干已在同一档亮度，压到 85%/80% 会让「glow 调到 0.12」这种
   轻度回退静默放行。
5. **全身逐组可读性盘点（T15）**：T13 只钉住角突一族，其余部件在游戏机位下是否读得出
   仍没人量。第 5 项把模型按解剖部位分成 **10 组**（躯干 / 触角 / 下颚须+唇须 / 眼 /
   口器 / 左足 / 右足 / 腹节 / 尾须 / 角突），同一页面里逐组切换 mesh 可见性 → `__rerender`
   → 截图量组。每组断言三件事：**matched ≥ 1**（拦「正则/部件名漂移」的静默空白图 ——
   检视页 `only/hide` 未匹配时不报错，截出来就是背景色）、**像素 ≥ 组门槛**、**占比与
   平均亮度落在「实测基线 × 容差带」**。逐款基线记录在 `GROUP_BASELINE`，组门槛
   `GROUP_MIN_PX`、容差带 `GROUP_PCT_BAND / GROUP_MEAN_BAND` 都是常量区表驱动；
   角突组只有 ironfrost 有，另两款断言 `matched=0`（别的品种长出未登记族也能抓到）。
   失败时打印「某款某组：实测 px/占比/mean → 期望区间」并汇总越界明细，不是一行 FAIL。
   - 容差带取值理由：占比 ±[0.75, 1.30] —— 正常几何微调漂移在 ±5% 内，低于 75% 是
     部件被砍/遮挡一大块，高于 130% 是猛长或抢占别的部件；平均亮度 ±[0.85, 1.18]
     —— T13 的教训是材质差一档就能把 mean 拉垮 40%，±15% 容正常明暗调档、拦住
     「材质族覆盖丢了」；组门槛 = 三款中最小实测 × 0.55 再取整（逐项注释标来源）。
   - 为什么逐款基线、不给全局区间：组占比的品种差异极大（assassin 触角 12.0% vs
     tiger 6.2%，三倍），统一区间要么放行 tiger 触角缩水、要么焊死 assassin 的瘦身。

   **逐组实测基线（T15，1440×900 / view=game / gameSep=0.10 / realmat=1）**：

   | 组 | tiger px / 占比 / mean | assassin px / 占比 / mean | ironfrost px / 占比 / mean |
   |---|---|---|---|
   | 躯干 body/pron/neck/head/clypeus/wing | 9536 / 74.51% / 51.9 | 5255 / 70.51% / 55.1 | 9565 / 72.99% / 109.9 |
   | 触角 ant+antbase | 797 / 6.23% / 37.4 | 897 / 12.04% / 49.0 | 690 / 5.27% / 65.5 |
   | 下颚须+唇须 palp+lab | 119 / 0.93% / 39.1 | 86 / 1.15% / 55.2 | 132 / 1.01% / 64.1 |
   | 眼 eye/eye_rim/ocellus/cornea | 213 / 1.66% / 43.2 | 118 / 1.58% / 61.3 | 229 / 1.75% / 52.1 |
   | 口器 mand_base+tooth | 76 / 0.59% / 46.0 | 50 / 0.67% / 63.1 | 86 / 0.66% / 63.6 |
   | 左足（全部 `_l` 段） | 1734 / 13.55% / 48.1 | 655 / 8.79% / 60.4 | 1776 / 13.55% / 90.0 |
   | 右足（全部 `_r` 段） | 2171 / 16.96% / 36.6 | 775 / 10.40% / 51.2 | 2293 / 17.50% / 72.7 |
   | 腹节 abd_ring_1..9 | 741 / 5.79% / 98.6 | 360 / 4.83% / 104.9 | 867 / 6.62% / 119.1 |
   | 尾须 cer_0..3 | 383 / 2.99% / 40.5 | 248 / 3.33% / 50.1 | 431 / 3.29% / 72.7 |
   | 角突 horn（仅 ironfrost） | — （无此族） | — （无此族） | 155 / 1.18% / 119.8 |
   | 全模像素（占比分母） | 12798 | 7453 | 13104 |

   T13 的角突读数（mean 119.8 / n=155）与这里一致 —— 两处同口径、同视图、同材质：
   角突组的正则只取 `horn_l/r_base|tip` 四个本体网格（`outline_*` 描边壳本来就不在
   匹配名单里），其余部件被隐藏，所以量到的就是角突自己在画面上的像素。
   左右足分列统计而不是合并：对局里两侧足投影到同一画面，一侧被遮挡在另一
   侧的像素里看不出来，合并会掩盖单侧缺失。

   **变异验证（T15，四条都实做过，改一处 → FAIL → 还原 → PASS）**：
   ① 把 trunk 正则改成 `^never_matches_anything$` → 三款都 FAIL「正则匹配 0 个 mesh」；
   ② 把 `GROUP_MIN_PX.antenna` 由 380 抬到 800 → tiger 797 / ironfrost 690 两处 FAIL
   「像素<800」（assassin 897 例外通过 —— 正是「逐款基线」才能区分的）；
   ③ 把 tiger.eye 基线占比 1.66% 改成 2.40% → tiger.eye 占比 1.66% 越界；
   ④ 把 tiger.cerci 基线 mean 40.5 改成 50.0 → tiger.cerci 亮度 40.5 越界。
   变异版本一次跑出 7 项失败并汇总越界明细（4 条明细行），说明断言在拦真实变化，
   不是常量写死凑绿。

**躯干口径剔除触角/足/尾须**：全模剪影的上下缘永远被触角梢（`ant_l/r`）与爪尖
（`claw_*`）撑满，三款几乎一样（371×126 / 363×111 / 363×128）—— 那是摆动的细长附件，
不是身体形状。玩家辨品种看身体，所以剪影只留 `body/pronotum/neck/head/clypeus/wing +
眼 + 角突`。

实测（`view=game`、`gameSep=0.10`、`realmat=1`、洋红背景取剪影）：

| 品种 | 全模剪影 | 躯干剪影 | 躯干高宽比 | 躯干体色 | 角突高出头壳 |
|---|---|---|---|---|---|
| tiger | 365×125 | 193×69 | 0.358 | rgb(95,40,22) | — |
| assassin | 357×110 | 184×40 | 0.217 | rgb(55,62,46) | — |
| ironfrost | 356×127 | 183×82 | 0.448 | rgb(115,109,116) | **20px / 15.7%** |

- 两两差异：tiger-assassin 高宽比差 64% / 面积差 77%；assassin-ironfrost 106% / 79%；
  tiger-ironfrost 形状接近（25% / 1%）但 **ΔE 40.5**。
- 角突材质（T13 修复后）：角突本体 mean 119.8 / p50 116（n=155，亮度区间 85~169），
  对比头壳本体 p50 101（n=1208）、躯干本体 mean 109.9（n=9565）—— 头壳的 119%、
  躯干的 109%。修复前同一口径为 60.5 / 62（60% / 55%）。
- 实测镜头：dist 0.197m / 仰角 46.87° / FOV 36° / rimY 0.126 / aspect 1.6 / midY 0.0047
  / camY 0.1485 / lookY 0.0244 —— 与 `updateCamera` 稳态逐项一致（`camY = midY + dist*sin(elev)`、
  `lookY = midY + dist*0.10` 两项同构性也单独断言）。

**误设过的断言**：初版要求「角突是全模最高点」，但**触角本来就比角突高**（触角梢
y=482 vs 角突梢 489/485），那条会在正确的模型上永久 FAIL。真正的判据是「角突从头部
水平范围内长出」——角突可以低于触角，但不能飘到体侧。

改 `public/js/main.js` 的相机公式、`renderer.js` 的 FOV、或 `config.mjs` 的罐壁高时，
必须同步 `check-game-silhouette.mjs` 顶部的 `GAME` 常量区，否则口径断言会 FAIL ——
这正是它存在的意义。

**变异验证（T13）**：删掉 `MATERIAL_RULES.horn` 的 `glow` → 材质可读性两条 FAIL
（角突 mean 63.0 = 头壳的 63%、躯干的 57%）；删掉 `VARIANT_RULES.ironfrost._horn` +
`glow` → 60.5 / 62（60% / 55%）双 FAIL。说明这两条断言真的在拦「角突熔进阴影」，
不是常量写死凑绿。

## 已知边界

- 只在 2015 年后主流浏览器验证（Three.js r170，WebGL2）；无 WebGL 时页面会空白。
- 服务默认只监听 `127.0.0.1`，需要局域网/外部访问请显式设置 `HOST`。
- 本次未做移动端触屏操作（有响应式 HUD，但仅键盘控制）。
