# 赛博斗蛐蛐 · Cyber Ququ

3D 蛐蛐罐 + 可编程对局的斗蛐蛐游戏。两只蛐蛐在青玉、琥珀、灰砂的罐底搏斗，
**人类可以用键盘接管下场，也可以完全交给外部 agent 通过 HTTP / WebSocket API 操控**。

- **3D 场景**：Three.js 实时渲染。两个品种各自有**独立几何**的蛐蛐模型，由
  [sculta](https://github.com/wrong-nebula/sculta) 参数脚本生成
  （`assets/model-src/gen_cricket.py tiger|assassin` →
  `assets/models/cricket_<variant>.glb`）：**每个 64 个部件、10.9k 三角面**，包含分段腹部（loft 椭球
  截面 + 腹节棱线）、前胸背板、复眼/单眼、唇基与上颚、口须、触角（贝塞尔路径扫掠）、
  两片贴合腹部的翅盖（叶片截面，可绕翅根开合）、三对分节足（基节→股节→膝球→胫节→
  踝→跗节，后足带距刺）与尾部双尾须。罐壁、砂地、土丘与表面纹理全部由代码/Canvas
  生成，**零外部请求、零外部资源**。

  想改模型：编辑 `assets/model-src/gen_cricket.py` 里的截面/关节参数，或调整文件头的
  `VARIANTS` 表（躯干宽高、腿粗细与外展、头型、触角长、后腿肌腹、距刺），然后：

  ```bash
  cd assets/model-src
  python3 gen_cricket.py tiger     # -> cricket_tiger.sculta
  python3 gen_cricket.py assassin  # -> cricket_assassin.sculta
  npx -y sculta-3d eval --strict --scene --out ../models/cricket_tiger.glb cricket_tiger.sculta
  npx -y sculta-3d eval --strict --scene --out ../models/cricket_assassin.glb cricket_assassin.sculta
  ```

  品种差异（不是缩放，是不同几何）：

  | 特征 | 赤砂将军（tiger） | 玄青刺客（assassin） |
  |---|---|---|
  | 躯干 | 宽 +16% / 高 +8%（敦实） | 宽 −14% / 高 −8%（扁瘦） |
  | 腿 | 粗 +20%，外展收紧 | 细 −16%，外展更大（长腿） |
  | 头 | 大而方（宽 +10%） | 小而窄（宽 −8%） |
  | 触角 | 短（0.86×） | 长（1.26×） |
  | 后腿股节 | 粗（1.28×，顶翻发力） | 细（0.88×） |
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
assets/models/    sculta 编译出的两个品种 GLB（cricket_tiger / cricket_assassin）
scripts/smoke.mjs 端到端 API 冒烟（17 项）
scripts/balance.mjs 难度矩阵与先手偏差回归
scripts/render.js  Playwright 截图自检
```

## 验证

```bash
npm test                # 冒烟（21 项）+ 平衡性回归
node scripts/render.js /tmp        # 需要先 npm start；截图并检查页面错误
npm run anim                       # 动画/镜头自检（14 项）：腿在动、三角步态反相、技能姿态、镜头可读性
```

`npm run anim` 专门拦「静默失效」——部件改名后动画找不到目标、或某姿态值恒为 0
这类不报错但画面是死的问题（曾经真的发生过：六条腿整整几轮都没动过）。

冒烟里的两条**几何断言**同样是为了拦静默退化，并且都做过反向验证
（故意改坏 → 用例失败 → 恢复 → 通过）：

- 模型比例合理：体长宽比 2.2~5.0、头宽/胸宽 0.45~0.9、头长/体长 0.12~0.4，
  且头必须与前胸/颈部衔接
- 两颗模型剪影可区分：体长宽比差异 >15%（防止有人把两个变体改成同一个模型）

实测数据（20 局/格，固定种子 1..20）：

|  | easy | normal | hard |
|---|---|---|---|
| **easy** | 55% | 0% | 0% |
| **normal** | 100% | 60% | 0% |
| **hard** | 100% | 100% | 50% |

表中是「行方对列方」的胜率。品种胜率在 60 局镜像交换测试中为 48%–52%。

## 已知边界

- 只在 2015 年后主流浏览器验证（Three.js r170，WebGL2）；无 WebGL 时页面会空白。
- 服务默认只监听 `127.0.0.1`，需要局域网/外部访问请显式设置 `HOST`。
- 本次未做移动端触屏操作（有响应式 HUD，但仅键盘控制）。
