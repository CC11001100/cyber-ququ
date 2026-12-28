"""赛博斗蛐蛐 · 模型生成器

用 Python 计算几何参数（loft 截面、tube 路径、bezier 关节），输出 Sculta-Pipe 脚本；
Sculta 再把脚本编译成水密 GLB。模型左右腿由参数镜像生成，保证严格对称。

用法：
  cd assets/model-src
  python3 gen_cricket.py            # 生成 cricket.sculta
  npx -y sculta-3d eval --strict --scene --out ../models/cricket.glb cricket.sculta

改模型：直接改下面的 seg / LEGS / body_profile / wing 参数再重跑。
"""
import math

def mirror(p, side):
    return (p[0], p[1]*side, p[2])

def midpoint(p, q, t=0.5):
    return tuple(p[i] + (q[i]-p[i])*t for i in range(3))

def f(v): return f"{v:.2f}".rstrip('0').rstrip('.')

def ring_shield(w, h, cz, n=24, cy=0.0, flat=0.0, ridge=0.0):
    """盾形截面（用在前胸背板/翅盖这类"装甲板"上）。

    flat: 把截面顶部压平（0 = 纯椭圆；越大越接近平顶，但仍是连续曲面）
    ridge: 侧缘处加一道棱（0 = 无；越大越锐）

    实现要点：不能用 min(abs(cos), lim) —— 那会把圆截断成"方盒子"。
    正确做法是对 cos 的幅值做平滑衰减：cos -> cos * (1-flat*(1-|cos|))
    这样顶部被压低但仍连续。
    """
    pts = []
    for i in range(n):
        th = 2 * math.pi * i / n
        c = math.cos(th)
        s_ = math.sin(th)
        # 平滑衰减顶部：|c| 越大衰减越多
        if flat > 0:
            c = c * (1.0 - flat * (1.0 - abs(c)))
        # 侧缘棱：|s| 接近 1 的区域向内收一点，形成折面感
        if ridge > 0:
            s_ = s_ * (1.0 - ridge * abs(s_) ** 6)
        pts.append((-(cz + h * c), -(cy + w * s_)))
    return pts

def ring(w, h, cz, n=24, cy=0.0, belly=0.0):
    """sculta loft 环：rings live in XY, lofted along +Z, then rot(0,90,0) maps Z->X.
    rot(0,90,0): (px,py,pz) -> (pz, py, -px). So px -> -Z, py -> Y.

    belly: 腹底中线的浅脊深度（比例于 h）。只在 th≈π（世界 Z 最低的腹底）
    附近压一环窄带，让腹部中线多一条纵向浅脊；0 = 纯椭圆。
    """
    pts = []
    for i in range(n):
        th = 2*math.pi*i/n
        wz = cz + h*math.cos(th)
        wy = -(cy + w*math.sin(th))
        if belly > 0:
            kc = max(0.0, -math.cos(th))     # 0..1，只取腹底半圈
            wz -= belly * h * kc ** 8        # 腹底下压成脊（世界 Z 最小处）
        pts.append((-wz, wy))
    return pts

def loft_stations(stations, n=24, cy=0.0, flat=0.0, ridge=0.0, ring_kw=None):
    """stations: list of (x, w, h, cz)。flat/ridge>0 时用盾形截面。
    ring_kw(x) -> dict 可给每站传不同的 ring 参数（腹部腹底脊按 x 逐站变化）。"""
    parts = []
    for (x,w,h,cz) in stations:
        if ring_kw:
            kw = ring_kw(x)
            pts = ring(w, h, cz, n, cy, **kw)
        else:
            pts = ring_shield(w,h,cz,n,cy,flat,ridge) if (flat > 0 or ridge > 0) else ring(w,h,cz,n,cy)
        parts.append("(" + f(x) + ", [" + ", ".join(f"({f(a)}, {f(b)})" for a,b in pts) + "])")
    return "loft([" + ",\n    ".join(parts) + "])"

def sweep_tube(p0, p1, r0, r1, n=10, matname=None, mid=None, smooth=45):
    prof = "[" + ", ".join(f"({f(r0*math.cos(2*math.pi*i/n))}, {f(r0*math.sin(2*math.pi*i/n))})" for i in range(n)) + "]"
    pts = [p0] + ([mid] if mid else []) + [p1]
    path = "[" + ", ".join("(" + ", ".join(f(c) for c in p) + ")" for p in pts) + "]"
    expr = f"sweep({prof}, {path}, scale_end={f(r1/r0)}) | smooth({smooth})"
    if matname:
        c,r,m = MAT[matname]
        expr += f' | mat("{matname}_l", color={c}, roughness={r}, metallic={m})'
    return expr

def sweep_seg(p0, p1, r0, r1, n=10, bend=None, mat=None, name=""):
    """Limb segment: sweep a tapered tube from p0 to p1 (optionally via a bend point)."""
    prof = "[" + ", ".join(f"({f(r0*math.cos(2*math.pi*i/n))}, {f(r1*math.sin(2*math.pi*i/n))})" for i in range(n)) + "]"
    pts = [p0] + ([bend] if bend else []) + [p1]
    path = "[" + ", ".join("(" + ", ".join(f(c) for c in p) + ")" for p in pts) + "]"
    expr = f"sweep({prof}, {path}, scale_end={f(r1/r0)}) | smooth(45)"
    if mat:
        expr += f' | mat("{mat}", color=({matcols[mat]}), roughness={matrough[mat]}, metallic={matmetal[mat]})'
    return expr

matcols = {}
matrough = {}
matmetal = {}

def mat(col, rough, metal): return {"color": col, "rough": rough, "metal": metal}

# ---------- materials ----------
MAT = {
 "body":   ("(0.62,0.60,0.58)", "0.66", "0.06"),
 "head":   ("(0.60,0.58,0.56)", "0.68", "0.05"),
 "pron":   ("(0.55,0.53,0.51)", "0.52", "0.14"),
 "eye":    ("(0.030,0.026,0.024)", "0.10", "0.40"),
 "rim":    ("(0.46,0.44,0.42)", "0.30", "0.22"),
 "antenna":("(0.44,0.42,0.40)", "0.74", "0.03"),
 "wing":   ("(0.78,0.76,0.72)", "0.40", "0.26"),
 "leg":    ("(0.48,0.46,0.44)", "0.76", "0.03"),
 "spine":  ("(0.30,0.28,0.26)", "0.80", "0.02"),
 "tooth":  ("(0.16,0.14,0.12)", "0.30", "0.34"),
 "cerci":  ("(0.36,0.34,0.32)", "0.76", "0.03"),
 # T8 角膜（cornea）：复眼外的那层透明壳。渲染里它承担"眼睛是玻璃体"这个读法，
 # 所以基色要比 eye 亮（近黑珠上一圈亮壳才分得清珠与壳），粗糙度压到最低，
 # 让方向光在壳上留一个锐利的小高光点 —— 无 envMap 时这是唯一能让眼睛"睁开"
 # 的信号。metallic 给中档：太高会抽干 diffuse 变黑（T7 已经踩过）。
 "cornea": ("(0.72,0.70,0.66)", "0.08", "0.18"),
 # T11 甲质角突：硬壳。角突长在额冠最高处，是整只虫最亮的位置——"甲"与"肉"
 # 的分别就靠这一点；粗糙度压到 0.34 让高光沿弧线拉成一道；
 # metallic 只给 0.16：场景无 envMap，再高会把 diffuse 抽干变黑（T7 踩过）。
 "horn":   ("(0.52,0.50,0.47)", "0.34", "0.16"),
}
def matop(name):
    c,r,m = MAT[name]
    return f' | mat("{name}", color={c}, roughness={r}, metallic={m})'

def blend_pts(a, b, t=0.28):
    """在两段之间插入过渡点，让路径更顺。"""
    return tuple(a[i] + (b[i]-a[i])*t for i in range(3))

def tube_of(pts, r, segs=12):
    """沿折线扫出的等径管（头部上颚/触须与腿部共用）。"""
    path = "[" + ", ".join("(" + ", ".join(f(c) for c in p) + ")" for p in pts) + "]"
    return f"tube({path}, r={f(r)}, segs={segs})"

# ---------- 品种参数 ----------
# 重型 = 宽厚、腿粗、触角短、头方；轻量 = 窄扁、腿细长、触角长、头小
# 用 python3 gen_cricket.py [tiger|assassin] 选择，默认 tiger。
VARIANTS = {
    "tiger": dict(
        body_w=1.24, body_h=1.14,      # 躯干宽度 / 高度倍率（粗壮、敦实）
        body_len=0.94,                 # 体长倍率（重装更短，剪影更"方"）
        leg_r=1.26,                    # 腿半径倍率
        leg_spread=0.90,               # 腿外展距离倍率（重装：腿短而收）
        head_w=1.14, head_h=1.10, head_len=0.94,
        antenna=0.86,                  # 触角长度倍率
        wing_span=1.03,
        hind_bulge=1.28,               # 后腿股节加粗（顶翻型的发力腿）
        spur_len=1.20,
    ),
    "assassin": dict(
        body_w=0.80, body_h=0.88,
        body_len=1.10,                 # 轻装更长，剪影更"细长"
        leg_r=0.78,
        leg_spread=1.16,               # 轻装：腿细长、外展更大
        head_w=0.88, head_h=0.92, head_len=1.08,
        antenna=1.26,
        wing_span=0.95,
        hind_bulge=0.88,
        spur_len=0.88,
    ),
    # 铁甲霜虬：第三个品种，走「矮胖 + 扁 + 硬壳」的第三条剪影路线。
    # 前两款是"重而方"与"轻而长"，体长宽比 2.29 / 4.12（差异 80%）。
    # 这一款要在两者之外：更**扁**（body_h 压到 0.78，背甲像铺开的瓦）、
    # 更**宽**（body_w 抬到 1.42，几乎是坦克的横向比例）、体长再压短（0.84），
    # 于是体长宽比落到 ~1.9，比 tiger 还矮一档，三款两两差 >15%。
    # 腿用最短最粗档（leg_r 1.34 但 leg_spread 0.80，像贴地的支撑柱），
    # 触角短而粗（0.72），头顶前部有一对甲质角突（见 armor_horn 段）：
    # 埋进头壳、从额冠向上挑出约 3.0mm —— 三款里只有它有，正面剪影抬高一截。
    "ironfrost": dict(
        body_w=1.42, body_h=0.78,
        body_len=0.84,
        leg_r=1.34,
        leg_spread=0.80,
        head_w=1.22, head_h=0.86, head_len=0.88,
        antenna=0.72,
        wing_span=1.10,                # 宽背甲，翅盖铺得更开
        hind_bulge=1.06,
        spur_len=0.95,
    ),
}
import sys
VARIANT = "tiger"
for a in sys.argv[1:]:
    if a in VARIANTS:
        VARIANT = a
VP = VARIANTS[VARIANT]

_BX0 = 2.0   # 体长缩放的不动点（胸部中段）
def bx(x): return _BX0 + (x - _BX0) * VP["body_len"]
def bw(v): return v * VP["body_w"]
def bh(v): return v * VP["body_h"]
def lr(v): return v * VP["leg_r"]
def hw(v): return v * VP["head_w"]
def hh(v): return v * VP["head_h"]

# ---------- body ----------
# (x, halfwidth Y, halfheight Z, center Z)
body_st_raw = [
 (-21.0, 0.45, 0.40, 4.60),
 (-19.6, 1.55, 1.35, 4.62),
 (-17.6, 2.85, 2.45, 4.64),
 (-15.4, 3.75, 3.20, 4.66),
 (-13.2, 4.35, 3.70, 4.68),
 (-11.2, 4.70, 3.98, 4.70),
 (- 9.6, 4.55, 3.86, 4.70),
 (- 9.2, 4.78, 4.05, 4.70),
 (- 7.2, 4.95, 4.18, 4.70),
 (- 6.8, 4.72, 4.00, 4.70),
 (- 4.8, 5.10, 4.30, 4.70),
 (- 4.4, 4.86, 4.10, 4.70),
 (- 2.4, 5.02, 4.22, 4.70),
 (- 2.0, 4.72, 4.00, 4.70),
 (  0.2, 4.72, 4.00, 4.68),
 (  2.2, 4.42, 3.80, 4.62),
 (  4.2, 4.30, 3.70, 4.56),
 (  5.6, 4.10, 3.55, 4.52),
 (  7.6, 3.80, 3.28, 4.60),
 (  9.2, 3.42, 2.92, 4.66)
]
# 腹部体节用「离散棱线」表达，不改 body 表面本身。
#
# 踩过的三个坑（别再踩）：
#   1) 加密 loft 站点（0.5mm/站）会让低多边形的面片折痕暴露成波纹。A/B 实测：
#      把调制完全关掉、只加密，波纹依旧 —— 所以波纹来自加密本身，不是调制。
#      原 20 站 + smooth(40) 才是平滑的。
#   2) 叠加正弦调制把「节间谷」做进截面也没用：站点稀疏时采不到（看不见），
#      站点加密时又变成面片折痕。两头都不对。
#   3) remesh(voxel_size=0.3) 能抹平面片折痕，但体素采不到 0.1mm 级浅沟，
#      结果变成"衣褶"状暗带。
# 正确做法：真实蟋蟀的腹节是「平滑腹面 + 节间一条硬棱线」。body 保持原样，
# 节间位置单独生成一圈细管（abd_ring_*）当硬化棱线，凸出体表 0.1mm。
# cricket.js 里早有 /^abd_ring_/ -> MATERIAL_RULES.spine 的规则，模型一直没生成。
ABD_X0, ABD_X1 = bx(-20.6), bx(0.6)   # 腹部 x 范围（尾 → 胸，已按品种体长缩放）
ABD_N = 10                            # 节数
ABD_PITCH = (ABD_X1 - ABD_X0) / ABD_N  # 节距（mm，随品种缩放）
body_st = [(bx(x), bw(w), bh(h), cz) for (x, w, h, cz) in body_st_raw]
body = loft_stations(body_st, 24) + " | smooth(40)" + matop("body")

# ---------- pronotum (saddle plate over thorax) ----------
pron_st = [
 (2.0, 4.32, 3.72, 4.62),
 (3.6, 4.76, 4.08, 4.60),
 (5.2, 4.80, 4.14, 4.68),
 (6.8, 4.44, 3.90, 4.92),
 (8.2, 3.98, 3.52, 5.20),
 (9.2, 3.44, 3.00, 5.42)
]
pron_st = [(bx(x), bw(w), bh(h), cz) for (x, w, h, cz) in pron_st]
# 前胸背板是蛐蛐最标志性的轮廓：平顶 + 侧缘棱（saddle 状）
pron = loft_stations(pron_st, 26, flat=0.30, ridge=0.10) + " | smooth(38)" + matop("pron")

# ---------- head ----------
head_st_raw = [
 ( 8.2, 2.10, 1.90, 5.15),
 ( 9.4, 3.15, 2.60, 5.10),
 (10.6, 3.72, 2.88, 5.00),
 (12.0, 3.84, 2.92, 4.84),
 (13.3, 3.35, 2.90, 4.70),
 (14.4, 2.55, 2.15, 4.50),
 (15.2, 1.55, 1.25, 4.30),
 (15.7, 0.55, 0.45, 4.15)
]
# 头：以胸部连接处 x=8.2 为基准做长度缩放，宽/高分别缩放
_hx0 = 8.2
head_st = [(bx(_hx0 + (x - _hx0) * VP["head_len"]), hw(w), hh(h), cz) for (x, w, h, cz) in head_st_raw]
head = loft_stations(head_st, 20) + " | smooth(45)" + matop("head")

# ---------- cervix（颈部膜） ----------
# 真实蟋蟀：头与前胸之间有一圈可伸缩的颈部膜。当前头与胸只重叠 0.94mm，
# 视觉上是"硬接"。加一段略细、带两道环状皱的过渡体。
neck_st_raw = [
 (7.4,  2.30, 1.98, 5.02),
 (7.9,  2.06, 1.80, 5.04),
 (8.2,  2.14, 1.86, 5.06),
 (8.55, 1.98, 1.74, 5.08),
 (8.9,  2.10, 1.84, 5.10),
 (9.3,  2.36, 2.04, 5.12)
]
neck_st = [(bx(x), bw(w), bh(h), cz) for (x, w, h, cz) in neck_st_raw]
neck = loft_stations(neck_st, 20) + " | smooth(38)" + matop("spine")

# ---------- eyes / ocelli ----------
def sphere(loc, r, segs=14, sq=(1,1,1.1), mat="eye"):
    return (f"sphere({f(r)}, segs={segs}) | scale({sq[0]}, {sq[1]}, {sq[2]})"
            f" | move({loc[0]}, {loc[1]}, {loc[2]})" + matop(mat))

def head_half_width(x, z):
    """头壳在 (x, z) 处的体侧半宽 y（椭圆截面求值，随品种缩放生效）。

    贴头壳表面的部件（复眼、眼缘）必须按真实表面定位：写死 y/z 常量时，
    tiger 与 assassin 的头型倍率不同，同一个常量会让眼珠陷进壳里或浮在半空。
    """
    st = head_st
    if x <= st[0][0]:
        w, h, cz = st[0][1], st[0][2], st[0][3]
    elif x >= st[-1][0]:
        w, h, cz = st[-1][1], st[-1][2], st[-1][3]
    else:
        w = h = cz = None
        for i in range(len(st) - 1):
            x0, w0, h0, c0 = st[i]
            x1, w1, h1, c1 = st[i + 1]
            if x0 <= x <= x1:
                t = (x - x0) / (x1 - x0) if x1 > x0 else 0.0
                w = w0 + (w1 - w0) * t
                h = h0 + (h1 - h0) * t
                cz = c0 + (c1 - c0) * t
                break
    k = (z - cz) / h if h else 0.0
    return w * math.sqrt(max(0.0, 1.0 - min(1.0, k * k)))


def head_top(x, y=0.0):
    """头壳在 (x, y) 处的顶面高度 z：按缩放后的 head 截面做椭圆求值。"""
    st = head_st
    if x <= st[0][0]:
        w, h, cz = st[0][1], st[0][2], st[0][3]
    elif x >= st[-1][0]:
        w, h, cz = st[-1][1], st[-1][2], st[-1][3]
    else:
        for i in range(len(st) - 1):
            x0, w0, h0, c0 = st[i]
            x1, w1, h1, c1 = st[i + 1]
            if x0 <= x <= x1:
                t = (x - x0) / (x1 - x0) if x1 > x0 else 0.0
                w = w0 + (w1 - w0) * t
                h = h0 + (h1 - h0) * t
                cz = c0 + (c1 - c0) * t
                break
    k = math.sqrt(max(0.0, 1.0 - (min(1.0, abs(y) / w)) ** 2)) if w else 0.0
    return cz + h * k


# 复眼：嵌进头壳侧面。球心放在表面**内部** 0.55r 处，露出的 0.45r 是
# "小豆眼"的凸起；不再整颗外挂（旧版）也不再整颗埋掉（上一版）。
# 位置放在头壳截面**最宽处**（x 往前一点，头两侧最鼓的地方）。放在截面收窄
# 的额角上时，球心 y=surf-0.55r 会把球体整个塞进壳里（assassin 的头细长，
# 实测整颗不可见），所以这里按 head_half_width 在若干候选中挑最宽的。
_eye_z = 5.30
_eye_r = 1.02 * ((VP["head_w"] + VP["head_h"]) / 2) ** 0.5
_best_x, _best_w = None, -1.0
for _i in range(25):
    _xq = bx(_hx0 + (12.0 + 1.2 * _i / 24.0 - _hx0) * VP["head_len"])
    _wq = head_half_width(_xq, _eye_z)
    if _wq > _best_w:
        _best_w, _best_x = _wq, _xq
_eye_x = _best_x
_eye_surf_y = _best_w
_eye_y = _eye_surf_y - 0.55 * _eye_r
eye_l = sphere((_eye_x, _eye_y, _eye_z), _eye_r, 20, (1.0, 1.0, 1.10))
eye_r = sphere((_eye_x, -_eye_y, _eye_z), _eye_r, 20, (1.0, 1.0, 1.10))

# 眼缘（corneal rim）：复眼与头壳的交界圈，用真环（torus）而不是再套一个球。
# 环落在球心外 0.55r 的切平面上，环半径 = 球体与表面交圆半径 sqrt(r²-d²)。
# torus 默认轴 +Z（环在 XY 平面）；rot(90,0,0) 把轴转到 +Y，环落到 XZ 平面
# ——对头侧的眼睛来说正是"贴着体侧的那圈边"。实测三种旋转的 bbox：
#   原样 [7.2,7.2,1.2] / rot(90,0,0) [7.2,1.2,7.2] / rot(0,90,0) [1.2,7.2,7.2]
# 只有中间那种在 Y 向薄，才是朝体侧的环；另两种都会变成"挡在眼前的圆盘"。
_rim_d = 0.55 * _eye_r
_rim_R = math.sqrt(max(1e-6, _eye_r * _eye_r - _rim_d * _rim_d))
_rim_t = 0.13 * _eye_r
def eye_rim(side):
    """眼缘环：眼珠与头壳的交界圈。

    不能用平整的 torus——环是平的、头壳是椭球面，环的外缘会被凸出的头壳
    吞掉（assassin 头更细长，整圈都看不见）。改成沿头壳表面走的**曲环**：
    每一点先在 (x,z) 平面取圆，再按该位置的椭圆截面求出真实体侧 y，
    于是整圈都贴着表面。外浮 0.05mm 保证不被平滑后的头壳吃掉。
    """
    pts = []
    N = 16
    for i in range(N):
        th = 2 * math.pi * i / N
        px = _eye_x + _rim_R * math.cos(th)
        pz = _eye_z + _rim_R * math.sin(th)
        py = head_half_width(px, pz) + 0.05
        pts.append((px, py * side, pz))
    return tube_of(pts + [pts[0]], _rim_t, 6) + " | smooth(50)" + matop("rim")
eye_rim_l = eye_rim(1)
eye_rim_r = eye_rim(-1)

# 角膜（cornea）：贴在复眼前上方的一层薄壳。
# 为什么需要它：eye 基色 near-black、无 envMap，ACES 曝光 0.66 下复眼在游戏
# 里是一颗纯黑洞（实拍 face 视角 q99 只有 68，整块看不出"眼睛"）。让眼睛
# 睁开最便宜的办法不是提亮眼珠（会变成灰球），而是给它一层壳：
#   - 壳比眼珠亮两档、粗糙度 0.08 → 方向光在壳面上留一个锐利高光点；
#   - 壳半径 = 眼珠 1.02 倍、只盖朝外的前半（球心沿外法线推 0.10r）→ 与眼珠
#     极近但不吞掉眼珠，边缘处形成一圈亮-暗-亮的层次；
#   - 壳用 sphere 而非半壳：sculta 没有布尔/z 切，整颗小球更保险，埋进头壳
#     的那一半也看不到。
# 位置与眼珠同心、沿 +y（体侧外法线）偏 0.12r，朝外的那半颗就会露出。
def cornea(side):
    """复眼外的角膜壳：眼珠同心的略大薄球，朝体外侧偏一点。

    用 sphere 而不是半球壳：sculta 没有布尔切/z 裁，整球靠着头壳把内半边
    遮掉更可靠（布尔与 z 裁剪在 0.4.x 都不稳）。球心沿体侧法线推 0.12r，
    露出的外半边正好包住眼珠朝外那面。
    """
    cr = 1.06 * _eye_r
    cy = _eye_y + 0.12 * _eye_r * side
    return sphere((_eye_x, cy, _eye_z), cr, 18, (1.0, 1.0, 1.02), mat="cornea")
cornea_l = cornea(1)
cornea_r = cornea(-1)

# 单眼（ocellus）：三颗小球按三角形排布——一对在额面两侧（触角基部之间
# 偏下），一颗在额中线上方。用 head_top 贴着头壳表面，只探出 1/3 球面。
_oc_side_x = bx(_hx0 + (12.75 - _hx0) * VP["head_len"])
_oc_side_y = 0.62 * VP["head_w"]
_oc_side_z = head_top(_oc_side_x, _oc_side_y)
ocellus_l = sphere((_oc_side_x, _oc_side_y, _oc_side_z - 0.10), 0.21, 8, (1,1,1))
ocellus_r = sphere((_oc_side_x, -_oc_side_y, _oc_side_z - 0.10), 0.21, 8, (1,1,1))
_oc_x = bx(_hx0 + (13.10 - _hx0) * VP["head_len"])
ocellus = sphere((_oc_x, 0.0, head_top(_oc_x, 0.0) - 0.14), 0.26, 8, (1,1,1))

# ---------- armor_horn（铁甲霜虬专属：一对甲质角突） ----------
# 品种参数表里写着「头顶前部有一对甲质角突」，本段就是它的实现。三款里
# 只有 ironfrost 生成（其余两款这里得到空列表），所以它是**品种专属特征**。
#
# 形状：两根粗短、逐段收细的锥管，从额冠左右两侧向上、略向外、略向后挑出。
#
# **粗细是这条特征能不能读出来的关键**：第一版把基部半径写成 0.44mm ——
# 与触角根部（ANT_PROF 里 0.44*cos/sin）一模一样，于是 face 视角下头顶那两根
# 细棍和触角同款，「角突」被读成第二对触角，品种差异反而变成混淆。实测
# 截图（洋红背景 + only=head|clypeus|horn）确认了这个误读。改法是直接拉开
# 量级：基部 0.88mm（= 触角的 2 倍），梢部 0.22mm，长度 3.0mm —— 长径比
# 从 6.5:1 降到 3.4:1，剪影上是一段粗锥而不是一根线。
# 外张 1.30mm 让两根从中间的「冠」向外分叉，正面看是一个明确的山字形顶点；
# 向后各倒 0.55mm 是为了不让粗角撞上触角窝（触角窝在 x≈12.9，角突根在 10.3）。
#
# 贴合（验收标准 #3）：根部**埋进头壳**，不是浮在表面。头壳表面按
# head_top(x, y) 的椭圆截面求值，每根角突的第一段从 surface - 0.30mm 出发，
# 第二段刚好切在 surface 上 —— 根部完全在壳内，整根与其交点处无缝隙。
# 不写死世界坐标的理由与复眼/眼缘相同：head_w/head_h/head_len 三款都不同，
# 同一个常量会让 tiger 的角突陷进壳里、assassin 的飘在半空（虽然另两款不生成，
# 但这套定位法留给了以后可能加角的品种）。
_HORN_ONLY = "ironfrost"
_HORN_ROOT_X = 10.30         # sculta 原始坐标（未按品种缩放），在额冠前半段（头顶前部）
_HORN_ROOT_Y = 1.50          # 体侧方向的偏移半值（根部分在额冠左右两侧）
_HORN_R0 = 0.88              # 基部半径（mm）—— 触角根部 0.44mm 的两倍，避免被读成触角
_HORN_R1 = 0.22              # 梢部半径（mm）
_HORN_LEN_Z = 5.00           # 向上挑出的高度（mm）—— 头壳顶面约 7.2~7.4mm，抬到约 12.3mm
                             # T11 原为 3.00mm 时角突只到 10.3mm；游戏真实机位（46°俯视
                             # 侧视、FOV36、dist0.155~0.24、RIM_Y 压住相机高度）下这对角突
                             # 只高出头壳约 14px（1440×900 截图的 1.6%），动态画面读不出。
                             # T12 实测：4.20mm 只到 17px（1.9%，差 1px 未过「占画面高 ≥2%」
                             # 门槛）；5.00mm 才能稳定过门槛并留余量（check-game-silhouette
                             # 量化，门槛取画面高的 2%）。根部埋深（surf-0.30）不变，贴合
                             # 自动保持。
_HORN_OUT_Y = 1.30           # 向上挑的过程中向外张开的量（mm）：两根从中间分叉
_HORN_BACK_X = 0.55          # 梢部相对根部向后（−X）倒的量（mm），避开触角窝
_SEG_R = (_HORN_R0 * 0.34,)  # 两段接缝处的半径（base 收 / tip 起，连续）


def armor_horn(side):
    """一根甲质角突：返回 (partName, expr) 列表；非 ironfrost 品种返回 []。

    路径四站：根部（壳内 surface-0.30）→ 穿出点（surface+0.14）→ 中段（爬到
    一半并外张）→ 梢部。半径由 0.88mm 收细到 0.22mm，分两段 sweep 拼（sweep 的
    scale_end 只能表达首尾比例，两段各收一档才能做出"先粗后细"的锥形）。
    """
    if VARIANT != _HORN_ONLY:
        return []
    hx = bx(_hx0 + (_HORN_ROOT_X - _hx0) * VP["head_len"])
    hy = _HORN_ROOT_Y * VP["head_w"] * side
    surf = head_top(hx, abs(hy))
    root = (hx, hy, surf - 0.30)
    pierce = (hx + 0.05, hy + 0.16 * side, surf + 0.14)
    mid = (hx - _HORN_BACK_X * 0.45, hy + _HORN_OUT_Y * 0.55 * side, surf + _HORN_LEN_Z * 0.55)
    tip = (hx - _HORN_BACK_X, hy + _HORN_OUT_Y * side, surf + _HORN_LEN_Z)
    name = f"horn_{'l' if side > 0 else 'r'}"
    base = sweep_seg(root, pierce, _HORN_R0, _SEG_R[0], n=10,
                     bend=blend_pts(root, pierce, 0.5), name=f"{name}_base")
    upper = sweep_seg(pierce, tip, _SEG_R[0], _HORN_R1, n=10, bend=mid,
                      name=f"{name}_tip")
    # 甲质硬壳：两条片段都挂 horn 材质（材质共享键会把它们并成一个实例）
    horn_mat = matop("horn")
    return [(f"{name}_base", base + " | smooth(36)" + horn_mat),
            (f"{name}_tip", upper + " | smooth(36)" + horn_mat)]


_HORN_L, _HORN_R = armor_horn(1), armor_horn(-1)

# 唇基（clypeus）：分前/后两片。后片贴着头前缘（大、横条），前片向下垂
# （小、上宽下窄），两片之间有 0.10mm 缝隙——正视图能看出"唇基缘"。
_cl_x = bx(_hx0 + (15.35 - _hx0) * VP["head_len"])
clypeus_post = (f'sphere(0.95, segs=12) | scale(0.5, {f(1.35*VP["head_w"])}, 1.05)'
                f' | move({f(_cl_x)}, 0.0, 4.10)' + matop("pron"))
clypeus_ant = (f'sphere(0.62, segs=10) | scale(0.44, {f(1.05*VP["head_w"])}, 0.66)'
               f' | move({f(_cl_x + 0.36)}, 0.0, {f(3.66)})' + matop("pron"))

# 上颚：钳口式双齿。每支两节——基部从唇基两侧**向外**伸出到眼前位置，
# 齿尖再从外侧向中线、向下收，末梢彼此分开 1.1mm。
# 关键在于"齿尖朝内"：上一版齿尖朝前（正对镜头），从正面只能看到两个方块
# 截面，看起来像两颗门牙而不是能开合的钳子。示意见 gen 注释下方 ASCII：
#
#      ┌─ base ─┐            ┌─ base ─┐
#   ───┘        ╲ tooth     ╱        └───
#                ╲________╱        ← 开口 1.1mm
_md_x = bx(_hx0 + (15.55 - _hx0) * VP["head_len"])
_md_y = 0.62 * VP["head_w"]
_mand_base_l = (_md_x + 0.20, _md_y, 3.42)
_mand_knuckle_l = (_md_x + 0.95, _md_y + 0.55, 3.46)
_mand_tip_l = (_md_x + 1.45, 0.62 * VP["head_w"], 2.92)

def mand_side(base, knuckle, tip, tag):
    """上颚：基节（粗、恒径）+ 齿尖（锥化到 0.16），返回 [(partName, expr)]。"""
    prof = "[" + ", ".join(f"({f(0.36*math.cos(2*math.pi*i/8))}, {f(0.36*math.sin(2*math.pi*i/8))})" for i in range(8)) + "]"
    mid = blend_pts(base, knuckle, 0.55)
    base_path = "[" + ", ".join("(" + ", ".join(f(c) for c in p) + ")" for p in (base, mid, knuckle)) + "]"
    tooth_path = "[" + ", ".join("(" + ", ".join(f(c) for c in p) + ")" for p in (knuckle, blend_pts(knuckle, tip, 0.5), tip)) + "]"
    return [
        (f"mand_{tag}_base", f"sweep({prof}, {base_path}, scale_end=1.05) | smooth(40)" + matop("spine")),
        (f"mand_{tag}_tooth", f"sweep({prof}, {tooth_path}, scale_end=0.38) | smooth(40)" + matop("tooth")),
    ]

MAND_L = mand_side(_mand_base_l, _mand_knuckle_l, _mand_tip_l, "l")
MAND_R = mand_side(
    (_mand_base_l[0], -_mand_base_l[1], _mand_base_l[2]),
    (_mand_knuckle_l[0], -_mand_knuckle_l[1], _mand_knuckle_l[2]),
    (_mand_tip_l[0], -_mand_tip_l[1], _mand_tip_l[2]),
    "r",
)

# 下颚须：分 2 节 + 端节。之前是一整根 sweep，看不出分节。
_pl_x = bx(_hx0 + (15.2 - _hx0) * VP["head_len"])
_pl_y = 1.1 * VP["head_w"]
_pl_b = (_pl_x - 0.06, _pl_y, 3.28)
_pl_mid = (_pl_x + 0.62 * VP["head_len"], _pl_y + 0.42 * VP["head_w"], 2.92)
_pl_end = (_pl_x + 1.16 * VP["head_len"], _pl_y + 0.62 * VP["head_w"], 2.62)
_pl_tip = (_pl_x + 1.44 * VP["head_len"], _pl_y + 0.74 * VP["head_w"], 2.46)

# 下唇须：比下颚须更靠内、更短，端节最小。
_lb_b = (_pl_x - 0.24, 0.62 * VP["head_w"], 3.16)
_lb_m = (_pl_x + 0.52 * VP["head_len"], 0.46 * VP["head_w"], 2.80)
_lb_e = (_pl_x + 1.02 * VP["head_len"], 0.38 * VP["head_w"], 2.52)
_lb_tip = (_pl_x + 1.24 * VP["head_len"], 0.34 * VP["head_w"], 2.40)

def palp_side(b, m, e, tip, tag):
    """下颚须：2 节管 + 端节，返回 [(partName, expr)]。"""
    return [
        (f"palp_{tag}_b", tube_of([b, m], 0.30, 8) + " | smooth(45)" + matop("antenna")),
        (f"palp_{tag}_c", tube_of([m, e], 0.25, 8) + " | smooth(45)" + matop("antenna")),
        (f"palp_{tag}_tip", tube_of([e, tip], 0.19, 8) + " | smooth(45)" + matop("antenna")),
    ]

def labial_side(b, m, e, tip, tag):
    """下唇须：2 节 + 端节。"""
    return [
        (f"lab_{tag}_b", tube_of([b, m], 0.25, 7) + " | smooth(45)" + matop("antenna")),
        (f"lab_{tag}_c", tube_of([m, e], 0.20, 7) + " | smooth(45)" + matop("antenna")),
        (f"lab_{tag}_tip", tube_of([e, tip], 0.16, 7) + " | smooth(45)" + matop("antenna")),
    ]

PALP_L = palp_side(_pl_b, _pl_mid, _pl_end, _pl_tip, "l")
PALP_R = palp_side(
    (_pl_b[0], -_pl_b[1], _pl_b[2]),
    (_pl_mid[0], -_pl_mid[1], _pl_mid[2]),
    (_pl_end[0], -_pl_end[1], _pl_end[2]),
    (_pl_tip[0], -_pl_tip[1], _pl_tip[2]),
    "r",
)
LAB_L = labial_side(_lb_b, _lb_m, _lb_e, _lb_tip, "l")
LAB_R = labial_side(
    (_lb_b[0], -_lb_b[1], _lb_b[2]),
    (_lb_m[0], -_lb_m[1], _lb_m[2]),
    (_lb_e[0], -_lb_e[1], _lb_e[2]),
    (_lb_tip[0], -_lb_tip[1], _lb_tip[2]),
    "r",
)

# ---------- legs ----------
# 每条腿：基节(coxa)→股节(femur)→胫节(tibia)→跗节(tarsus)
# 关节位置(mm)。左脚在 +Y（sculta 中 +Y 指向观察者的"左"；模型里左右只影响对称性）
LEGS_raw = [
  # name, coxa(体侧起点), knee, ankle, toe, r_coxa, r_femur, r_tibia
  # 前腿短，向前外下垂；中腿向两侧摊开；后腿是跳跃腿，股节抬到背部高度
  ("fore", (10.2,  2.80, 2.55), (13.8,  5.00, 3.10), (16.6,  6.10, 0.70), (17.4,  6.55, 0.14), 0.74, 0.86, 0.32),
  ("mid",  ( 2.4,  4.30, 2.40), ( 3.0,  8.20, 2.90), ( 1.6,  9.70, 0.66), ( 1.5, 10.20, 0.14), 0.82, 0.96, 0.34),
  ("hind", (-7.2,  4.40, 4.20), (-14.4,  5.00, 5.30), (-12.6,  6.10, 0.66), (-12.0,  6.55, 0.14), 0.96, 1.20, 0.32),
]

def scale_leg_pt(p, spread=1.0):
    """腿坐标：X 随体长缩放，Y 随躯干宽度外移，末端再按 leg_spread 外展。"""
    return (bx(p[0]), p[1] * VP["body_w"] * (VP["leg_spread"] * spread), p[2])

LEGS = [
    (nm,
     scale_leg_pt(coxa, 0.9), scale_leg_pt(knee), scale_leg_pt(ankle, 1.05), scale_leg_pt(toe, 1.08),
     lr(rc), lr(rf) * (VP["hind_bulge"] if nm == "hind" else 1.0), lr(rt))
    for (nm, coxa, knee, ankle, toe, rc, rf, rt) in LEGS_raw
]

leg_parts = []

def bez(p0, pc, p1, t):
    a = (1-t)*(1-t); b = 2*(1-t)*t; c = t*t
    return (a*p0[0]+b*pc[0]+c*p1[0], a*p0[1]+b*pc[1]+c*p1[1], a*p0[2]+b*pc[2]+c*p1[2])

def bend_ctrl(p0, p1, out, extra_up=0.0):
    """控制点：中点沿"背离身体轴"方向外推，形成弯曲的股/胫。"""
    mx = (p0[0]+p1[0])*0.5; my = (p0[1]+p1[1])*0.5; mz = (p0[2]+p1[2])*0.5
    L = ((p1[0]-p0[0])**2+(p1[1]-p0[1])**2+(p1[2]-p0[2])**2) ** 0.5 or 1.0
    # 腿的弯曲方向：垂直腿轴、略向外上
    dx, dy, dz = p1[0]-p0[0], p1[1]-p0[1], p1[2]-p0[2]
    nx, ny, nz = -dy, dx, 0.0
    ln = (nx*nx+ny*ny+nz*nz) ** 0.5 or 1.0
    sx = 1 if mx >= 0 else -1
    return (mx + nx/ln*L*out*sx, my + ny/ln*L*out*sx, mz + extra_up + 0.0)

def tube_path(pts, r, segs=9, n=10):
    path = "[" + ", ".join("(" + ", ".join(f(c) for c in p) + ")" for p in pts) + "]"
    return f"tube({path}, r={f(r)}, segs={segs})"

def limb_segment(name, p0, p1, r, matname="leg", out=0.20, up=0.0, segs=9, n=11):
    pc = bend_ctrl(p0, p1, out, up)
    pts = [bez(p0, pc, p1, i/(n-1)) for i in range(n)]
    expr = tube_path(pts, r, segs, n) + " | smooth(45)"
    c, ro, me = MAT[matname]
    expr += f' | mat("{matname}", color={c}, roughness={ro}, metallic={me})'
    return (name, expr)
leg_parts = []

def vseg_parts(name, pts, radii, segs=12):
    """沿一条折线做变径管，返回 [(partName, expr)]。
    不做布尔 union：等径段共用端点 + 半径相近，视觉上连续，且完全避开
    细管上的近似布尔不稳定问题（两者都是水密体，只是互相套接）。"""
    out = []
    n = len(pts) - 1
    for i in range(n):
        sub = f"{name}_{chr(97+i)}" if n > 1 else name
        out.append((sub, tube_of([pts[i], pts[i + 1]], radii[i], segs) + " | smooth(50)" + matop("leg")))
    return out


for (nm, coxa, knee, ankle, toe, rc, rf, rt) in LEGS:
    for side, sname in ((1, "l"), (-1, "r")):
        c = mirror(coxa, side); k = mirror(knee, side); a = mirror(ankle, side); t = mirror(toe, side)
        is_hind = (nm == "hind")
        r_f = rf             # 股节最大半径（重型后腿会更粗）
        r_t = rf * 0.52      # 胫节半径
        r_s = max(rt * 0.70, 0.18)

        # 关节处取一个"公共点"，两段都从这里起/终，半径接近 → 弯折连续、无球体
        k_hip = blend_pts(k, a, 0.10)   # 膝后一点点
        a_hip = blend_pts(k, a, 0.92)   # 踝前一点点

        # 股节：hip -> (肌腹鼓起) -> 膝 -> 略过膝
        femur_pts = [c, blend_pts(c, k, 0.30), blend_pts(c, k, 0.62), k, k_hip]
        femur_rad = [r_f * 0.80, r_f * 1.06, r_f * 1.04, r_f * 0.88, r_t]

        # 胫节：膝前重叠 -> 膝 -> 踝 -> 略过踝
        tibia_pts = [blend_pts(c, k, 0.86), k, blend_pts(k, a, 0.40), blend_pts(k, a, 0.72), a, a_hip]
        tibia_rad = [r_f * 0.90, r_t * 1.10, r_t, r_t * 0.92, r_t * 0.86, r_s]

        # 跗节：踝前重叠 -> 足尖（细）
        tars_pts = [blend_pts(k, a, 0.94), t]
        tars_rad = [r_s, r_s * 0.75]

        leg_parts.extend(vseg_parts(f"femur_{nm}_{sname}", femur_pts, femur_rad, 12))
        leg_parts.extend(vseg_parts(f"tibia_{nm}_{sname}", tibia_pts, tibia_rad, 12))
        leg_parts.extend(vseg_parts(f"tarsus_{nm}_{sname}", tars_pts, tars_rad, 9))

        if is_hind:
            spur_a = (a[0] - 1.0 * VP["spur_len"], a[1] + 1.6 * side * VP["spur_len"], a[2] + 0.35 * VP["spur_len"])
            leg_parts.append((f"spur_{nm}_{sname}", tube_of([a, spur_a], r_s * 0.62, 8) + " | smooth(40)" + matop("leg")))

        # 胫节端部距刺（tibial spurs）：真实蟋蟀每条胫节末端都有 2~3 对可动的
        # 距刺，是跳跃/攀附时的抓地钩。这里每腿加 2 根斜向后方的小刺。
        #
        # 镜像必须**严格**（criterion #4：左右包围盒侧向轴互为相反数 ±0.001mm）。
        # 关键坑：`a`/`k` 本身已经是按 side 镜像过的坐标，右侧的 y 是负的。
        # 所以不能拿它再取负"镜像"一次（那会变成 double negation，右刺跑到
        # 离中线很近的地方，偏差 1.4cm）。正确做法是取绝对值还原成左翼几何，
        # 在左空间里算，最后整体按 side 镜像 —— 与 claw 的写法一致。
        a_l = (a[0], abs(a[1]), a[2])
        k_l = (k[0], abs(k[1]), k[2])
        leg_dir = (a_l[0] - k_l[0], a_l[1] - k_l[1], a_l[2] - k_l[2])
        dln = math.hypot(*leg_dir) or 1.0
        ux, uy, uz = leg_dir[0]/dln, leg_dir[1]/dln, leg_dir[2]/dln
        for _si, (_t0, _len, _dy, _dz) in enumerate(((0.80, 1.30, 0.55, 0.20), (0.92, 1.05, 0.85, -0.10))):
            _bx_ = a_l[0] - leg_dir[0] * (1.0 - _t0)
            _by_l = a_l[1] - leg_dir[1] * (1.0 - _t0) + _dy * r_t
            _bz = a_l[2] - leg_dir[2] * (1.0 - _t0) + _dz * r_t
            _tx = _bx_ + _len * r_t * 0.9 * ux
            _ty_l = _by_l + _len * r_t * 0.9 * uy
            _tz = _bz + _len * r_t * 0.9 * uz - _len * r_t * 0.55
            _p0 = (_bx_, _by_l, _bz)
            _p1 = (_tx, _ty_l, _tz)
            if side < 0:
                _p0 = (_p0[0], -_p0[1], _p0[2])
                _p1 = (_p1[0], -_p1[1], _p1[2])
            leg_parts.append((
                f"tspur_{nm}_{sname}_{_si}",
                tube_of([_p0, _p1], r_s * 0.34, 7) + " | smooth(42)" + matop("leg"),
            ))

        # 跗节末端双爪（tarsal claws）：真实蟋蟀跗节末端有两枚弯钩爪，
        # 用于扒住地面/对手甲壳。左右各一枚，互相对称。
        _cx, _cy, _cz = t
        _claw_len = r_s * 1.9
        for _ci, _cv in enumerate((0.42, -0.42)):
            _cpx = _cx + _claw_len * 0.80
            _cpy = _cy + _claw_len * _cv * side
            _cpz = _cz - _claw_len * 0.72
            _mid = blend_pts((_cx, _cy, _cz), (_cpx, _cpy, _cpz), 0.42)
            leg_parts.append((
                f"claw_{nm}_{sname}_{_ci}",
                tube_of([(_cx, _cy, _cz), _mid, (_cpx, _cpy, _cpz)], r_s * 0.30, 6)
                + " | smooth(45)" + matop("leg"),
            ))

# ---------- wings (tegmina) ----------
# 两片翅覆盖腹部：用曲面 sheet 或 loft 扁截面。用 loft 扁椭圆更可控。
# 世界坐标系直接映射：loft 环点 (px,py) 经 rot(0,90,0) 后 -> 世界 (X=-px?, Y=py, Z=?)
# 已实测：世界 X = loft 轴 +X，Y = py，Z = -px。下面的 wing 直接按此构造。

def body_profile(x):
    """线性插值躯干在该 X 处的 (半宽, 半高, z中心)"""
    for i in range(len(body_st) - 1):
        x0, w0, h0, c0 = body_st[i]
        x1, w1, h1, c1 = body_st[i + 1]
        if x0 <= x <= x1:
            t = (x - x0) / (x1 - x0) if x1 > x0 else 0.0
            return (w0 + (w1-w0)*t, h0 + (h1-h0)*t, c0 + (c1-c0)*t)
    if x <= body_st[0][0]:
        return (body_st[0][1], body_st[0][2], body_st[0][3])
    last = body_st[-1]
    return (last[1], last[2], last[3])

# ---------- abdominal segment ridges ----------
# 真实蟋蟀的腹节：平滑腹面上、每节后缘有一圈**硬化棱线**，凸起约 0.1~0.2mm。
# 这是剖面线级别的特征：900px 检视图上刚好 1~2px 宽，读起来是"体节分界"。
# 生成方式：在节边界 x 处沿躯干截面取一圈点，用闭合 tube 扫出一圈细棱。
def abd_ridge(x, r=0.085, lift=0.09, span=0.44, n=22):
    """在 x 处生成**左右各一段**腹节棱线，只覆盖翅下可见的腹侧弧。
    翅盖从背中斜坡下包到体侧中部，把腹节线上半圈挡住；真实蟋蟀能看见的也
    只是翅下缘到腹底这一小段。所以按 ±Y 分两侧各扫一条弧，不跨腹底中线
    （那里被腹垫/腿挡住，而且闭合一圈会有 2/3 埋在翅下）。"""
    w, h, cz = body_profile(x)
    if w <= 0.35 or h <= 0.35:
        return None
    a = span * math.pi          # 弧半角（相对腹底 th=pi）
    parts = []
    for side in (1, -1):
        arc = [math.pi - a + (2 * a) * i / (n - 1) for i in range(n)]
        if side < 0:
            arc = list(reversed(arc))
        pts = []
        for th in arc:
            base_y = w * math.sin(th) * side
            base_z = cz + h * math.cos(th)
            # 椭圆在该点的切向 -> 转 90° 得法线；取朝外那个
            ty, tz = -h * math.sin(th) * side, w * math.cos(th)
            ln = math.hypot(ty, tz) or 1.0
            ny, nz = tz / ln, -ty / ln
            if ny * base_y + nz * (base_z - cz) < 0:
                ny, nz = -ny, -nz
            pts.append((x, base_y + lift * ny, base_z + lift * nz))
        parts.append(tube_of(pts, r, 6) + " | smooth(45)" + matop("spine"))
    return parts

abd_rings = []
# 最前一条棱线会顶到翅根，要略过。阈值必须按体长缩放（bx(-1.2)），
# 不能写死绝对 mm：体长倍率 0.84 时同一条硬阈值会让最前一条整段消失，
# ironfrost 因此比另两款少一对棱线（8 条 vs 9 条）。
_abd_front_limit = bx(-1.2)
for _k in range(1, ABD_N):
    _x = ABD_X0 + ABD_PITCH * _k
    if _x > _abd_front_limit:      # 太靠前的会顶到翅根
        continue
    _parts = abd_ridge(_x)
    if _parts:
        abd_rings.append((f"abd_ring_{_k}_l", _parts[0]))
        abd_rings.append((f"abd_ring_{_k}_r", _parts[1]))

def wing(name, side, x0, x1, span0, span1, lift, thick, tip_lift):
    """翅盖（tegmen）：贴着腹部的一层"帐篷面"，但这次是**折叠**过的。

    真实蟋蟀的覆翅不是一块光滑的薄壳，而是：
      · 从背中线斜向外下包住体侧（弧长覆盖 ~85°，不是之前的 ~60°）；
      · 沿一条折线（claval suture）把"背面"和"侧板"折成两段，折线是小尺度下
        最容易被认出来的特征；
      · 翅脉是一组**脊-沟交替**的纵脉（脊凸起、脉间是浅沟），不是同向的凸包；
      · 两片翅盖在中线合拢，留一道细缝（缝本身也是一条视觉参照）。

    几何仍是「外弧 + 内弧」拼成的薄环（loft 截面），所以批量看还是水密实体；
    折点与翅脉都做在截面里，不额外拼部件——翅盖在游戏里只占几十像素，
    多个部件反而会互相穿插出一堆黑边。
    """
    n = 17          # 沿体轴（X）分段：以前 15 段不足以表现腹节方向的起伏
    k_arc = 17      # 弧向分段：多出来的点用于把折线与翅脉撑出棱角
    # 折线：u（弧向归一位置）→ 弧角比例。折点精确落在 k=10（u=10/16=0.625），
    # 前段缓（贴背），后段陡（下折包体侧），折点处切线不连续 → 形成视觉折痕。
    FOLD_U = 10 / (k_arc - 1)
    FOLD_FRAC = 0.54
    stations = []
    for i in range(n):
        t = i / (n - 1)
        x = x0 + (x1 - x0) * t
        w, h, cz = body_profile(x)
        env = math.sin(math.pi * (0.10 + 0.80 * t)) ** 0.55
        frac = span0 + (span1 - span0) * (1 - t)
        frac *= (0.42 + 0.58 * env)
        arc_len = frac * math.pi / 2
        lift_here = lift + tip_lift * (t ** 1.5)
        # 沿体轴的浅浅波浪：翅面不是绝对平的，顺着腹节方向有起伏
        wave = 0.055 * math.sin(t * 5.0 * math.pi + 0.4)
        outer = []
        inner = []
        for k in range(k_arc):
            u = k / (k_arc - 1)
            # 分段角度映射（折点在 u=FOLD_U）
            if u <= FOLD_U:
                th = arc_len * (FOLD_FRAC * u / FOLD_U)
            else:
                th = arc_len * (FOLD_FRAC + (1.0 - FOLD_FRAC) * (u - FOLD_U) / (1.0 - FOLD_U))
            # 叶片形厚度：弧两端收薄但不为零（否则内外表面重合导致自交）
            edge = math.sin(math.pi * (0.03 + 0.94 * u)) ** 0.6
            # 中缝：两片翅盖在背中线合拢时留一道细缝（外侧抬高一点点形成缝沿）
            seam = 0.0
            if u < 0.06:
                seam = 0.045 * (1.0 - u / 0.06)
            # 纵脉：7 条，脊-沟交替（amps 有正有负），沿弧向等距分布
            vein = 0.0
            for vk, amp in (
                (0.13, 0.55), (0.24, -0.42), (0.35, 0.95), (0.47, -0.38),
                (0.60, 1.10), (0.74, -0.36), (0.87, 0.80),
            ):
                d = u - vk
                vein += amp * math.exp(-(d * d) / (2 * 0.00075))
            # 横向浅沟：与纵脉正交的短槽，让翅面看起来有"膜"的质感
            groove = 0.010 * (0.5 + 0.5 * math.cos(u * 8.0 * math.pi))
            off = thick * (0.02 + 0.98 * edge) * (1.0 + 0.30 * vein + wave) - groove
            off += thick * seam
            # 径向外浮：翅盖不能完全贴死在体表。贴在体表时翼缘只是一条无厚度的线，
            # 拉开 0.4~0.9mm 的外浮后，翅缘会盖在腹部上方，形成真实覆翅的"边缘线"，
            # 而外浮量沿弧向递增（背中线处为 0，翼缘最大）保证两片翅能在中缝合拢。
            standoff = 0.010 + 0.020 * (u ** 1.6)
            sy = math.sin(th) * (w + off + standoff)
            sz = cz + math.cos(th) * (h + off + standoff) + lift_here
            sy2 = math.sin(th) * w
            sz2 = cz + math.cos(th) * h + lift_here
            outer.append((-sz, -sy * side))
            inner.append((-sz2, -sy2 * side))
        ring = outer + list(reversed(inner))
        stations.append((x, ring))
    return "loft([" + ",\n    ".join(
        "(" + f(x) + ", [" + ", ".join(f"({f(a)}, {f(b)})" for a, b in pts) + "])" for x, pts in stations
    ) + "]) | smooth(44)" + matop("wing")

wing_l = wing("wing_l", 1, bx(-19.9), bx(3.6), 0.95 * VP["wing_span"], 0.88 * VP["wing_span"], 0.06, 0.34, 0.10)
wing_r = wing("wing_r", -1, bx(-19.9), bx(3.6), 0.95 * VP["wing_span"], 0.88 * VP["wing_span"], 0.06, 0.34, 0.10)

# ---------- cerci ----------
CER_PROF = "[(0.52*cos(i*2*pi/7), 0.52*sin(i*2*pi/7)) for i in range(7)]"
def cer_parts(sign, suffix):
    """尾须：4 节短管，节间留 0.14mm 的收缩，形成分节。"""
    ctrl = [(-20.6, 1.35, 4.95), (-25.5, 2.5, 5.5), (-30.5, 3.4, 5.2), (-34.0, 3.9, 4.6)]
    out = []
    N = 4
    for i in range(N):
        t0, t1 = i / N, (i + 1) / N
        p0 = ctrl[0] if i == 0 else catmull(ctrl, t0)
        p1 = catmull(ctrl, t1)
        r = 0.52 * (1 - 0.16 * i)
        out.append((f"cer_{suffix}_{i}",
                    tube_of([p0, p1], r, 7) + " | smooth(40)" + matop("cerci")))
    return out

def catmull(ctrl, t):
    """在 4 点折线上按 t(0..1) 取点（Catmull-Rom 近似）。"""
    n = len(ctrl) - 1
    fpos = t * n
    i = min(int(fpos), n - 1)
    u = fpos - i
    p0 = ctrl[max(i - 1, 0)]; p1 = ctrl[i]; p2 = ctrl[i + 1]; p3 = ctrl[min(i + 2, n)]
    def mix(a, b, c, d):
        return 0.5 * ((2*b) + (-a + c) * u + (2*a - 5*b + 4*c - d) * u*u + (-a + 3*b - 3*c + d) * u*u*u)
    return tuple(mix(p0[k], p1[k], p2[k], p3[k]) for k in range(3))

_CER_L = cer_parts(1, "l")
_CER_R = cer_parts(-1, "r")
cer_l = _CER_L
cer_r = _CER_R

# ---------- antennae ----------
ANT_PROF = "[(0.44*cos(i*2*pi/8), 0.44*sin(i*2*pi/8)) for i in range(8)]"
# ---------- 触角基部（梗节 + 柄节） ----------
# 真实蛐蛐：触角从头顶两个小窝伸出，先有一节粗短的梗节(scapus)朝向斜上，
# 接一节更粗的柄节(pedicel)，然后才是细长的鞭节。之前触角直接从头顶冒出，缺结构。
def antenna_base(name, side):
    """返回 (partName, expr)：梗节锥台 + 柄节球 + 头顶触角窝。"""
    _bx = _hx0 + (13.55 - _hx0) * VP["head_len"]
    _by = 1.50 * VP["head_w"] * side
    # 触角窝贴在头壳表面：按 (x,y) 求头壳半宽/半高，才不会被缩放后的头型埋掉
    _bz = head_top(_bx, abs(_by)) - 0.10

    # 触角窝：头表面一处小凹（用一个深色小盘暗示孔洞）
    socket = (f"sphere({f(0.42*VP['head_w'])}, segs=10, rings=6) | scale(1, 1, 0.45)"
              f" | move({f(_bx)}, {f(_by)}, {f(_bz-0.05)})" + matop("spine"))

    # 梗节：短而粗的锥台，斜向前上
    sc_p1 = (_bx, _by, _bz)
    sc_p2 = (_bx + 0.30, 1.72 * side * VP["head_w"], _bz + 0.52)
    _mid = blend_pts(sc_p1, sc_p2, 0.5)
    scape = tube_of([sc_p1, _mid, sc_p2], 0.30 * VP["head_w"] * 1.6, 9) + matop("antenna")

    # 柄节：比梗节更粗一点的小球/短柱
    pd_c = (sc_p2[0] + 0.18, sc_p2[1] + 0.10 * side, sc_p2[2] + 0.30)
    pedicel = (f"sphere({f(0.30*VP['head_w'])}, segs=10, rings=7) | scale(1.20, 1.0, 0.85)"
               f" | move({f(pd_c[0])}, {f(pd_c[1])}, {f(pd_c[2])})" + matop("antenna"))
    return [(f"{name}_socket", socket), (f"{name}_scape", scape), (f"{name}_pedicel", pedicel)], pd_c

ANT_BASE_L, ANT_START_L = antenna_base("antbase_l", 1)
ANT_BASE_R, ANT_START_R = antenna_base("antbase_r", -1)

def ant_path(sign):
    """触角控制点：从柄节末端出发，长度按品种缩放（首点固定，其余按倍率外推）。"""
    sx, sy, sz = (ANT_START_L if sign > 0 else ANT_START_R)
    base = [(sx, sy, sz), (19.5, 4.5, 9.6), (25.0, 7.5, 12.0), (31.0, 9.0, 12.8), (36.0, 8.6, 11.6)]
    k = VP["antenna"]
    pts = [base[0]]
    for (x, y, z) in base[1:]:
        pts.append((base[0][0] + (bx(x) - base[0][0]) * k, y * k * sign, base[0][2] + (z - base[0][2]) * k))
    return "[" + ", ".join("(" + ", ".join(f(c) for c in p) + ")" for p in pts) + "]"

ant_l = f'sweep({ANT_PROF}, bezier({ant_path(1)}, segs=32), scale_end=0.10) | smooth(55)' + matop("antenna")
ant_r = f'sweep({ANT_PROF}, bezier({ant_path(-1)}, segs=32), scale_end=0.10) | smooth(55)' + matop("antenna")

# ---------- assemble ----------
body = body + ' | rot(0, 90, 0)'

# ── 腹部节间棱线：三条细环模拟分节
# 腹节凹陷已直接建进 body 的 loft 截面（见 body_st 的收缩站），不再额外贴环

# ── 逐顶点色（COLOR_0）烘焙 ──
#
# 为什么需要它：GLB 每个部件只带一个 uniform 的 mat() 颜色，前端把 palette 染上去
# 之后所有部件就变成同一片色，部件内部完全没有明暗。逐顶点色才能表达「背板平顶
# 比体侧亮」「腹节下缘的缝比节面暗」这种层次。
#
# ⚠ 实测（2026-12-26，sculta-3d 0.4.7）——三条被验证过的语义：
#
#   1) vcolor(ao=k) 不是几何凹角 AO，而是**沿部件自身局部 Y 轴的归一化渐变**：
#      顶点越低越暗、越高越亮。球/方盒/水平细管/竖直管/圆环用同一参数，分位数
#      几乎相同（球 r=6 与 r=1 也一致），所以它只看包围盒高度，不看凹槽。
#      实测曲线（球面顶点亮度分位）：
#          ao=0.10 → p0 .86 / p50 .93     ao=0.20 → p0 .60 / p50 .82
#          ao=0.30 → p0 .45 / p50 .73     ao=0.40 → p0 .32 / p50 .65
#          ao=0.50 → p0 .21 / p50 .58     ao=0.60 → p0 .13 / p50 .51
#      也就是说 ao 值 ≈「底部保留的亮度的补」，越大渐变越强、底越暗。
#
#   2) vcolor(color=(c,c,c)) 是**整体乘数，且 c 走 sRGB→linear**：
#      color=(0.6,0.6,0.6) 输出 p100=0.32（即 linear(0.6)=0.3185），不是 0.6。
#      因此想要"不压暗"必须写 (1,1,1)；想整体压暗到 0.5 要写 (0.73,0.73,0.73)。
#      本文件全部用 (1,1,1)：部件间的明暗差异仍归前端 MATERIAL_RULES 的 shade，
#      否则会与 shade 双重压暗，调起来两处打架。
#
#   3) ambient 单独使用时**完全无效**（只给 ao=0 时恒为 1.0）；sun/shadow/
#      axis/low/high 实测都不改变输出。所以只给 ao，不给别的参数。
#
# 另一个实测事实：sculta 会把**左右镜像后几何完全相同**的部件合并成一个 mesh
# （tiger 84 个 mesh 对应 151 个节点，其中 66 个 mesh 被两个节点共用）。合并后
# COLOR_0 由两侧共享 —— 因为渐变是在部件局部坐标里算的，左右对称部件共享同一
# 张渐变完全正确，不影响渲染。所以别拿"mesh 数带 COLOR_0 的比例"当覆盖率指标。
#
# 注意：vcolor 是烘焙指令，必须挂在部件表达式**末尾**（管道末端），不能放前面。
#
# 强度取舍（T7 实测后用截图回归校准过）：全量渐变（ao≥0.35，底部只剩 ~0.38）
# 会把整只蛐蛐压暗一半 —— 因为 COLOR_0 是**线性空间乘在基色上**，而基色本身
# 已经是偏暗的 palette 色。截图对比 tiger top 差异一度到 57%、铁甲侧面整只
# 黑成剪影。所以这里只给"柔和塑形"级别的 ao（底部保留 55%~82%），让背亮腹暗
# 读得出来，又不吞掉本来的色相与高光。
_VCOLOR = {
    # 大块平滑面：背亮腹暗要能看出来，但底不能黑
    "body":     "vcolor(ao=0.19, color=(1.00,1.00,1.00))",
    # 前胸背板是"鞍"，本身已经很亮，渐变再弱一档避免顶面一片死白
    "pronotum": "vcolor(ao=0.16, color=(1.00,1.00,1.00))",
    "head":     "vcolor(ao=0.17, color=(1.00,1.00,1.00))",
    # 颈膜：细窄，需要更深的底才看得出"脖子"这一圈
    "neck":     "vcolor(ao=0.24, color=(1.00,1.00,1.00))",
    # 翅：最平最亮的一块，渐变最弱（强渐变会在翅面拉出假光带）
    "wing":     "vcolor(ao=0.10, color=(1.00,1.00,1.00))",
    # 腹节棱线：细管，圆周方向渐变本身就够
    "abd_ring": "vcolor(ao=0.17, color=(1.00,1.00,1.00))",
    # 细长附肢：膝部亮、远端暗 —— 这正是"腿从近端到远端渐暗"的正确观感
    "antenna":  "vcolor(ao=0.24, color=(1.00,1.00,1.00))",
    "cerci":    "vcolor(ao=0.24, color=(1.00,1.00,1.00))",
    "leg":      "vcolor(ao=0.21, color=(1.00,1.00,1.00))",
    # 口器硬片与齿：小件，渐变稍强，齿尖自然压成深色
    "tooth":    "vcolor(ao=0.27, color=(1.00,1.00,1.00))",
    # 眼缘环：要亮，才能在高光下勾出眼眶
    "rim":      "vcolor(ao=0.09, color=(1.00,1.00,1.00))",
    # 复眼：基色已经是 near-black，只保留一档弱渐变让球面不生硬
    "eye":      "vcolor(ao=0.12, color=(1.00,1.00,1.00))",
    # T11 甲质角突：最亮的位置在梢部（朝上看光），根部埋在壳里本来就看不清，
    # 所以渐变要**弱**（ao 0.10，底保留 88%）—— 角突要读成"硬壳"，不能像腿那样
    # 从根到梢暗下去，否则会被误读成一截细腿。
    "horn":     "vcolor(ao=0.10, color=(1.00,1.00,1.00))",
}
# 部件名 → 语义名。gen 出来的名字是工程化的（ant_l / femur_fore_l_a / cer_l_0 …），
# 与 _VCOLOR 的语义键不是一套词，必须显式映射；前缀猜测不可靠。
_VCOLOR_ROLE = [
    ("body", "body"),
    ("pronotum", "pronotum"),
    ("head", "head"),
    ("neck", "neck"),
    ("wing_l", "wing"), ("wing_r", "wing"),
] + [(n, "abd_ring") for n in [f"abd_ring_{i}_{s}" for i in range(1, 10) for s in "lr"]] + [
    ("ant_l", "antenna"), ("ant_r", "antenna"),
    ("ocellus", "eye"), ("ocellus_l", "eye"), ("ocellus_r", "eye"),
    ("eye_l", "eye"), ("eye_r", "eye"),
    ("eye_rim_l", "rim"), ("eye_rim_r", "rim"),
    # T8 角膜：与眼缘同属"亮环"语义（ao 0.09，要亮）
    ("cornea_l", "rim"), ("cornea_r", "rim"),
    ("clypeus", "pronotum"), ("clypeus_ant", "pronotum"),
] + [(n, "cerci") for n in [f"cer_{s}_{i}" for s in "lr" for i in range(4)]] + [
    ("mand_l_tooth", "tooth"), ("mand_r_tooth", "tooth"),
    ("mand_l_base", "neck"), ("mand_r_base", "neck"),
] + [(n, "horn") for n in ("horn_l_base", "horn_l_tip", "horn_r_base", "horn_r_tip")]
_VCOLOR_ROLE = dict(_VCOLOR_ROLE)
_ANT_BASE_SEGS = ("socket", "scape", "pedicel")
for _s in _ANT_BASE_SEGS:
    _VCOLOR_ROLE[f"antbase_l_{_s}"] = "antenna"
    _VCOLOR_ROLE[f"antbase_r_{_s}"] = "antenna"
for _seg in ("b", "c", "tip"):
    for _tag in ("l", "r"):
        _VCOLOR_ROLE[f"palp_{_tag}_{_seg}"] = "antenna"
        _VCOLOR_ROLE[f"lab_{_tag}_{_seg}"] = "antenna"
for _pos in ("fore", "mid", "hind"):
    for _side in ("l", "r"):
        for _suf in ("a", "b", "c", "d"):
            _VCOLOR_ROLE[f"femur_{_pos}_{_side}_{_suf}"] = "leg"
        for _suf in ("a", "b", "c", "d", "e"):
            _VCOLOR_ROLE[f"tibia_{_pos}_{_side}_{_suf}"] = "leg"
        _VCOLOR_ROLE[f"tarsus_{_pos}_{_side}"] = "leg"
        for _suf in ("0", "1"):
            _VCOLOR_ROLE[f"tspur_{_pos}_{_side}_{_suf}"] = "leg"
            _VCOLOR_ROLE[f"claw_{_pos}_{_side}_{_suf}"] = "leg"
    _VCOLOR_ROLE[f"spur_{_pos}_l"] = "leg"
    _VCOLOR_ROLE[f"spur_{_pos}_r"] = "leg"

# T10：只为「主力外壳」部件做 LSCM UV unwrap（同时自动发 MikkTSpace TANGENT）。
# 不做的部件：腿/触角/尾须/口器这些细长附肢 —— 它们的 UV 在屏幕上只有几像素宽，
# 贴图细节读不出来，unwrap 却同样要涨顶点数与索引；全量 unwrap 实测体积 +111%，
# 远超 25% 预算。这里只挑占屏幕面积最大的 6 类。
_UNWRAP_PARTS = {"body", "pronotum", "head", "neck", "wing_l", "wing_r",
                 # T11：角突是贴在额冠最高处的甲质块，正对 key 光、在屏幕上
                 # 稳定占 1500+ 像素；给它同样的凹凸纹理，才不会在一整片
                 # 带绒纹的头壳上读成"两块光滑塑料"。
                 "horn_l_base", "horn_l_tip", "horn_r_base", "horn_r_tip"}

def vcolor_for(name):
    role = _VCOLOR_ROLE.get(name)
    if role is None:
        # 宁可整批生成失败，也不静默漏掉一个部件的色层 —— 漏掉的后果是那个部件
        # 在前端变成纯色块，肉眼很难定位到是哪一块
        raise SystemExit(f"vcolor: 部件 {name} 没有登记语义角色（见 _VCOLOR_ROLE）")
    return " | " + _VCOLOR[role]

parts = []
# body 已在 X 轴；其余的 loft/sweep 都按世界坐标直接构建
def add(name, expr):
    tail = vcolor_for(name)
    if name in _UNWRAP_PARTS:
        # 顺序：先 vcolor 烘焙（COLOR_0 按几何位置算），再 unwrap（加 TEXCOORD_0/TANGENT）。
        # unwrap 只加属性、不改几何，放最后不影响顶点色。
        tail += " | unwrap(angle=45, margin=0.01)"
    parts.append((name, expr + tail))

add("body", body)
for _nm, _expr in abd_rings:
    add(_nm, _expr)
add("pronotum", pron + " | rot(0, 90, 0)")
add("neck", neck + " | rot(0, 90, 0)")
add("head", head + " | rot(0, 90, 0)")
add("eye_l", eye_l)
add("eye_r", eye_r)
add("eye_rim_l", eye_rim_l)
add("eye_rim_r", eye_rim_r)
add("cornea_l", cornea_l)
add("cornea_r", cornea_r)
add("ocellus", ocellus)
add("ocellus_l", ocellus_l)
add("ocellus_r", ocellus_r)
# T11 甲质角突：只有 ironfrost 会拿到部件（armor_horn 对 else 返回 []）
for _nm, _expr in (_HORN_L + _HORN_R):
    add(_nm, _expr)

add("clypeus", clypeus_post)
add("clypeus_ant", clypeus_ant)
for _nm, _expr in MAND_L + MAND_R + PALP_L + PALP_R + LAB_L + LAB_R:
    add(_nm, _expr)
add("wing_l", wing_l + " | rot(0, 90, 0)")
add("wing_r", wing_r + " | rot(0, 90, 0)")
add("ant_l", ant_l)
add("ant_r", ant_r)
for _nm, _expr in (ANT_BASE_L + ANT_BASE_R):
    add(_nm, _expr)
for _nm, _expr in (cer_l + cer_r):
    add(_nm, _expr)
for (nm, expr) in leg_parts:
    add(nm, expr)

lines = ['units("mm")', '# auto-generated by gen.py — do not edit by hand']
for (nm, expr) in parts:
    lines.append(f"{nm} = {expr}")
open(f'cricket_{VARIANT}.sculta','w').write("\n".join(lines) + "\n")
print(f"written {len(parts)} parts -> cricket_{VARIANT}.sculta")
