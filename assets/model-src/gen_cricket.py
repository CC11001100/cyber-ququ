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

def ring(w, h, cz, n=24, cy=0.0):
    """sculta loft 环：rings live in XY, lofted along +Z, then rot(0,90,0) maps Z->X.
    rot(0,90,0): (px,py,pz) -> (pz, py, -px). So px -> -Z, py -> Y."""
    pts = []
    for i in range(n):
        th = 2*math.pi*i/n
        # rot(0,90,0) 把 loft 的 +Z 映射到 +X，环的 px 映射到 -Z：
        # 所以 px 取负、py 也取负（整体 180° 旋转，保持法线朝向）
        px = -(cz + h*math.cos(th))
        py = -(cy + w*math.sin(th))
        pts.append((px, py))
    return pts

def loft_stations(stations, n=24, cy=0.0):
    """stations: list of (x, w, h, cz). Returns the loft(...) expression body."""
    parts = []
    for (x,w,h,cz) in stations:
        pts = ring(w,h,cz,n,cy)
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
 "antenna":("(0.44,0.42,0.40)", "0.74", "0.03"),
 "wing":   ("(0.78,0.76,0.72)", "0.40", "0.26"),
 "leg":    ("(0.48,0.46,0.44)", "0.76", "0.03"),
 "spine":  ("(0.30,0.28,0.26)", "0.80", "0.02"),
 "cerci":  ("(0.36,0.34,0.32)", "0.76", "0.03"),
}
def matop(name):
    c,r,m = MAT[name]
    return f' | mat("{name}", color={c}, roughness={r}, metallic={m})'

# ---------- 品种参数 ----------
# 重型 = 宽厚、腿粗、触角短、头方；轻量 = 窄扁、腿细长、触角长、头小
# 用 python3 gen_cricket.py [tiger|assassin] 选择，默认 tiger。
VARIANTS = {
    "tiger": dict(
        body_w=1.16, body_h=1.08,      # 躯干宽度 / 高度倍率（粗壮、敦实）
        leg_r=1.20,                    # 腿半径倍率
        leg_spread=0.94,               # 腿外展距离倍率（重装：腿短而收）
        head_w=1.10, head_h=1.06, head_len=0.96,
        antenna=0.86,                  # 触角长度倍率
        wing_span=1.03,
        hind_bulge=1.28,               # 后腿股节加粗（顶翻型的发力腿）
        spur_len=1.20,
    ),
    "assassin": dict(
        body_w=0.86, body_h=0.92,
        leg_r=0.84,
        leg_spread=1.10,               # 轻装：腿细长、外展更大
        head_w=0.92, head_h=0.95, head_len=1.04,
        antenna=1.26,
        wing_span=0.95,
        hind_bulge=0.88,
        spur_len=0.88,
    ),
}
import sys
VARIANT = "tiger"
for a in sys.argv[1:]:
    if a in VARIANTS:
        VARIANT = a
VP = VARIANTS[VARIANT]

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
body_st = [(x, bw(w), bh(h), cz) for (x, w, h, cz) in body_st_raw]
body = loft_stations(body_st, 24) + " | smooth(40)" + matop("body")

# ---------- pronotum (saddle plate over thorax) ----------
pron_st = [
 (2.0, 4.30, 3.70, 4.62),
 (3.6, 4.72, 4.05, 4.60),
 (5.2, 4.72, 4.08, 4.66),
 (6.8, 4.30, 3.75, 4.85),
 (8.2, 3.72, 3.28, 5.10),
 (9.0, 3.30, 2.85, 5.30)
]
pron_st = [(x, bw(w), bh(h), cz) for (x, w, h, cz) in pron_st]
pron = loft_stations(pron_st, 22) + " | smooth(40)" + matop("pron")

# ---------- head ----------
head_st_raw = [
 ( 8.2, 2.10, 1.90, 5.15),
 ( 9.4, 3.05, 2.75, 5.20),
 (10.6, 3.55, 3.15, 5.10),
 (12.0, 3.65, 3.20, 4.90),
 (13.3, 3.35, 2.90, 4.70),
 (14.4, 2.55, 2.15, 4.50),
 (15.2, 1.55, 1.25, 4.30),
 (15.7, 0.55, 0.45, 4.15)
]
# 头：以胸部连接处 x=8.2 为基准做长度缩放，宽/高分别缩放
_hx0 = 8.2
head_st = [(_hx0 + (x - _hx0) * VP["head_len"], hw(w), hh(h), cz) for (x, w, h, cz) in head_st_raw]
head = loft_stations(head_st, 20) + " | smooth(45)" + matop("head")

# ---------- eyes / ocelli ----------
def sphere(loc, r, segs=14, sq=(1,1,1.1), mat="eye"):
    return (f"sphere({f(r)}, segs={segs}) | scale({sq[0]}, {sq[1]}, {sq[2]})"
            f" | move({loc[0]}, {loc[1]}, {loc[2]})" + matop(mat))

_eye_x = _hx0 + (12.55 - _hx0) * VP["head_len"]
_eye_y = 3.10 * VP["head_w"]
_eye_r = 1.28 * ((VP["head_w"] + VP["head_h"]) / 2) ** 0.5
eye_l = sphere((_eye_x, _eye_y, 5.35), _eye_r, 20)
eye_r = sphere((_eye_x, -_eye_y, 5.35), _eye_r, 20)
_oc_x = _hx0 + (13.20 - _hx0) * VP["head_len"]
ocellus = sphere((_oc_x, 0.0, 6.10), 0.30, 8, (1,1,1))
# 唇基：头前的方形小片
_cl_x = _hx0 + (15.35 - _hx0) * VP["head_len"]
clypeus = f'sphere(0.95, segs=12) | scale(0.5, {f(1.35*VP["head_w"])}, 1.05) | move({f(_cl_x)}, 0.0, 4.10)' + matop("pron")
# 上颚：左右各一颗短尖齿，向前下方
_md_x = _hx0 + (15.55 - _hx0) * VP["head_len"]
_md_y = 0.62 * VP["head_w"]
mand_l = f'cone(0.34, 0.06, 1.15, segs=7) | rot(0, 90, 0) | rot(0, 0, -22) | move({f(_md_x)}, {f(_md_y)}, 3.50)' + matop("spine")
mand_r = f'cone(0.34, 0.06, 1.15, segs=7) | rot(0, 90, 0) | rot(0, 0, 22) | move({f(_md_x)}, {f(-_md_y)}, 3.50)' + matop("spine")
# 触须（口的附肢，四根短棒）
_pl_x = _hx0 + (15.2 - _hx0) * VP["head_len"]
_pl_y = 1.1 * VP["head_w"]
palp_l = f"sweep([(0.30*cos(i*2*pi/7), 0.30*sin(i*2*pi/7)) for i in range(7)], [({f(_pl_x)}, {f(_pl_y)}, 3.35), ({f(_pl_x+1.4*VP['head_len'])}, {f(_pl_y+0.6*VP['head_w'])}, 3.05), ({f(_pl_x+2.3*VP['head_len'])}, {f(_pl_y+0.9*VP['head_w'])}, 2.75)], scale_end=0.55) | smooth(40)" + matop("antenna")
palp_r = f"sweep([(0.30*cos(i*2*pi/7), 0.30*sin(i*2*pi/7)) for i in range(7)], [({f(_pl_x)}, {f(-_pl_y)}, 3.35), ({f(_pl_x+1.4*VP['head_len'])}, {f(-_pl_y-0.6*VP['head_w'])}, 3.05), ({f(_pl_x+2.3*VP['head_len'])}, {f(-_pl_y-0.9*VP['head_w'])}, 2.75)], scale_end=0.55) | smooth(40)" + matop("antenna")

# ---------- legs ----------
# 每条腿：基节(coxa)→股节(femur)→胫节(tibia)→跗节(tarsus)
# 关节位置(mm)。左脚在 +Y（sculta 中 +Y 指向观察者的"左"；模型里左右只影响对称性）
LEGS_raw = [
  # name, coxa(体侧起点), knee, ankle, toe, r_coxa, r_femur, r_tibia
  # 前腿短，向前外下垂；中腿向两侧摊开；后腿是跳跃腿，股节抬到背部高度
  ("fore", (10.2,  2.70, 2.70), (13.8,  6.20, 2.90), (16.8,  8.60, 0.85), (17.8,  9.20, 0.16), 0.78, 0.92, 0.34),
  ("mid",  ( 2.4,  4.35, 2.70), ( 2.6, 10.80, 3.00), ( 1.4, 13.00, 0.85), ( 1.3, 13.60, 0.16), 0.86, 1.04, 0.36),
  ("hind", (-7.4,  4.30, 4.60), (-14.2,  6.20, 7.00), (-12.2,  7.30, 0.90), (-11.6,  7.90, 0.16), 1.00, 1.28, 0.34),
]

def scale_leg_pt(p, spread=1.0):
    """腿坐标：Y 随躯干宽度外移，末端再按 leg_spread 外展。"""
    return (p[0], p[1] * VP["body_w"] * (VP["leg_spread"] * spread), p[2])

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
JOINT_R = {"fore": 0.56, "mid": 0.60, "hind": 0.72}
for (nm, coxa, knee, ankle, toe, rc, rf, rt) in LEGS:
    for side, sname in ((1, "l"), (-1, "r")):
        c = mirror(coxa, side); k = mirror(knee, side); a = mirror(ankle, side); t = mirror(toe, side)
        c2 = midpoint(c, k, 0.20 if nm == 'hind' else 0.30)
        is_hind = (nm == "hind")
        leg_parts.append(limb_segment(f"coxa_{nm}_{sname}", c, c2, rc*0.86, out=0.04, segs=10, n=8))
        leg_parts.append((f"hip_{nm}_{sname}",
            f"sphere({f(rc*0.92)}, segs=12, rings=8) | scale(1.0, 0.75, 1.0) | move({f(c[0])}, {f(c[1])}, {f(c[2])})" + matop("leg")))
        leg_parts.append(limb_segment(f"femur_{nm}_{sname}", c2, k, (rf*0.62 if is_hind else rf*0.55),
                                      out=0.07, segs=9, n=13))
        jr = JOINT_R[nm]
        leg_parts.append((f"knee_{nm}_{sname}",
            f"sphere({f(jr)}, segs=12, rings=8) | scale(1.15, 1.0, 1.0) | move({f(k[0])}, {f(k[1])}, {f(k[2])})" + matop("leg")))
        leg_parts.append(limb_segment(f"tibia_{nm}_{sname}", k, a, rf*0.28, out=0.04, segs=8, n=11))
        leg_parts.append((f"ankle_{nm}_{sname}",
            f"sphere({f(rt*1.10)}, segs=10, rings=6) | move({f(a[0])}, {f(a[1])}, {f(a[2])})" + matop("leg")))
        leg_parts.append(limb_segment(f"tarsus_{nm}_{sname}", a, t, rt*0.62, out=0.02, segs=7, n=7))
        # 胫节末端的距刺（跳跃腿特征）
        if is_hind:
            spur_a = (a[0]-1.0*VP["spur_len"], a[1]+1.6*side*VP["spur_len"], a[2]+0.35*VP["spur_len"])
            leg_parts.append(limb_segment(f"spur_{nm}_{sname}", a, spur_a, rt*0.35, out=0.0, segs=6, n=5))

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

def wing(name, side, x0, x1, span0, span1, lift, thick, tip_lift):
    """翅盖（tegmen）：贴着腹部的一层"帐篷面"。
    横截面是一条从背中线斜向体侧的弧，厚度在弧两端收细（叶片形），
    这样边缘不是刀口，而是自然收薄的翅缘。"""
    n = 15
    k_arc = 13
    stations = []
    for i in range(n):
        t = i / (n - 1)
        x = x0 + (x1 - x0) * t
        w, h, cz = body_profile(x)
        env = math.sin(math.pi * (0.06 + 0.94 * t)) ** 0.45
        frac = span0 + (span1 - span0) * (1 - t)
        frac *= (0.30 + 0.70 * env)
        arc_len = frac * math.pi / 2
        lift_here = lift + tip_lift * (t ** 1.5)
        outer = []
        inner = []
        for k in range(k_arc):
            th = arc_len * (k / (k_arc - 1))
            # 叶片形厚度：弧两端收薄但不为零（否则内外表面重合导致自交）
            edge = math.sin(math.pi * (0.03 + 0.94 * k / (k_arc - 1))) ** 0.6
            off = thick * (0.02 + 0.98 * edge)
            sy = math.sin(th) * (w + off)
            sz = cz + math.cos(th) * (h + off) + lift_here
            sy2 = math.sin(th) * w
            sz2 = cz + math.cos(th) * h + lift_here
            outer.append((-sz, -sy * side))
            inner.append((-sz2, -sy2 * side))
        ring = outer + list(reversed(inner))
        stations.append((x, ring))
    return "loft([" + ",\n    ".join(
        "(" + f(x) + ", [" + ", ".join(f"({f(a)}, {f(b)})" for a, b in pts) + "])" for x, pts in stations
    ) + "]) | smooth(55)" + matop("wing")

wing_l = wing("wing_l", 1, -19.8, 4.6, 0.96 * VP["wing_span"], 0.93 * VP["wing_span"], 0.10, 0.40, 0.12)
wing_r = wing("wing_r", -1, -19.8, 4.6, 0.96 * VP["wing_span"], 0.93 * VP["wing_span"], 0.10, 0.40, 0.12)

# ---------- cerci ----------
CER_PROF = "[(0.52*cos(i*2*pi/7), 0.52*sin(i*2*pi/7)) for i in range(7)]"
cer_l = f'sweep({CER_PROF}, bezier([(-20.6, 1.35, 4.95), (-25.5, 2.5, 5.5), (-30.5, 3.4, 5.2), (-34.0, 3.9, 4.6)], segs=20), scale_end=0.32) | smooth(40)' + matop("cerci")
cer_r = f'sweep({CER_PROF}, bezier([(-20.6, -1.35, 4.95), (-25.5, -2.5, 5.5), (-30.5, -3.4, 5.2), (-34.0, -3.9, 4.6)], segs=20), scale_end=0.32) | smooth(40)' + matop("cerci")

# ---------- antennae ----------
ANT_PROF = "[(0.44*cos(i*2*pi/8), 0.44*sin(i*2*pi/8)) for i in range(8)]"
def ant_path(sign):
    """触角控制点：从头部末端出发，长度按品种缩放（首点固定，其余按倍率外推）。"""
    base = [(14.0, 1.20, 6.20), (19.5, 4.5, 9.6), (25.0, 7.5, 12.0), (31.0, 9.0, 12.8), (36.0, 8.6, 11.6)]
    k = VP["antenna"]
    pts = [base[0]]
    for (x, y, z) in base[1:]:
        pts.append((14.0 + (x - 14.0) * k, y * k * sign, 6.20 + (z - 6.20) * k))
    return "[" + ", ".join("(" + ", ".join(f(c) for c in p) + ")" for p in pts) + "]"

ant_l = f'sweep({ANT_PROF}, bezier({ant_path(1)}, segs=32), scale_end=0.10) | smooth(55)' + matop("antenna")
ant_r = f'sweep({ANT_PROF}, bezier({ant_path(-1)}, segs=32), scale_end=0.10) | smooth(55)' + matop("antenna")

# ---------- assemble ----------
body = body + ' | rot(0, 90, 0)'

# ── 腹部节间棱线：三条细环模拟分节
abd_ring_a = "torus(4.06, 0.055, segs=30, rings=5) | scale(1, 1, 0.86) | rot(0, 90, 0) | move(-9.4, 0, 4.72)" + matop("spine")
abd_ring_b = "torus(4.62, 0.055, segs=30, rings=5) | scale(1, 1, 0.86) | rot(0, 90, 0) | move(-6.3, 0, 4.72)" + matop("spine")
abd_ring_c = "torus(4.72, 0.055, segs=30, rings=5) | scale(1, 1, 0.86) | rot(0, 90, 0) | move(-3.4, 0, 4.72)" + matop("spine")

parts = []
# body 已在 X 轴；其余的 loft/sweep 都按世界坐标直接构建
def add(name, expr):
    parts.append((name, expr))

add("body", body)
add("pronotum", pron + " | rot(0, 90, 0)")
add("head", head + " | rot(0, 90, 0)")
add("eye_l", eye_l)
add("eye_r", eye_r)
add("ocellus", ocellus)
add("abd_ring_a", abd_ring_a)
add("abd_ring_b", abd_ring_b)
add("abd_ring_c", abd_ring_c)
add("clypeus", clypeus)
add("mand_l", mand_l)
add("mand_r", mand_r)
add("palp_l", palp_l)
add("palp_r", palp_r)
add("wing_l", wing_l + " | rot(0, 90, 0)")
add("wing_r", wing_r + " | rot(0, 90, 0)")
add("ant_l", ant_l)
add("ant_r", ant_r)
add("cer_l", cer_l)
add("cer_r", cer_r)
for (nm, expr) in leg_parts:
    add(nm, expr)

lines = ['units("mm")', '# auto-generated by gen.py — do not edit by hand']
for (nm, expr) in parts:
    lines.append(f"{nm} = {expr}")
open(f'cricket_{VARIANT}.sculta','w').write("\n".join(lines) + "\n")
print(f"written {len(parts)} parts -> cricket_{VARIANT}.sculta")
