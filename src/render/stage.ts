// 渲染器、相机与灯光。相机自动把两块棋盘框进 HUD 留出的安全区。
import * as THREE from 'three';
import { BASE_HEX } from '../core/palette';
import { SIDE_Z } from './layout';

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const ELEVATION = (55 * Math.PI) / 180;
const FOV = 30;
/** 安全区四周再留一圈边距，避免棋盘贴到 HUD 边缘 */
const SAFE_PAD = 14;
/** 安全区再缩一圈：镜头略微拉远，给场边环境留出画面 */
const ZOOM_OUT = 0.9;
const BG = parseInt(BASE_HEX.bg.slice(1), 16);
/** 镜头呼吸：水平与垂直方向的漂移幅度（世界单位） */
const BREATH_X = 0.16;
const BREATH_Y = 0.09;

function fitPoints(): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (const z of [SIDE_Z + 2.95, SIDE_Z - 2.95, -SIDE_Z + 2.95, -SIDE_Z - 2.95]) {
    for (const x of [-4.05, 4.05]) {
      pts.push(new THREE.Vector3(x, 0, z));
      pts.push(new THREE.Vector3(x, 1.5, z));
    }
  }
  // 出生门上沿与近侧门柱顶端
  pts.push(new THREE.Vector3(-1.5, 2.1, SIDE_Z + 2.5));
  pts.push(new THREE.Vector3(-1.5, 2.1, -SIDE_Z - 2.5));
  pts.push(new THREE.Vector3(-1.5, 1.9, SIDE_Z + 3.25));
  pts.push(new THREE.Vector3(-1.5, 1.9, -SIDE_Z - 3.25));
  return pts;
}

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 1, 200);
  width = 1;
  height = 1;
  insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  shakeEnabled = true;
  /** 相机到注视点的距离 */
  distance = 30;

  private readonly canvas: HTMLCanvasElement;
  private readonly points = fitPoints();
  private readonly basePos = new THREE.Vector3();
  private readonly dir = new THREE.Vector3(0, Math.sin(ELEVATION), Math.cos(ELEVATION));
  private readonly ray = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly tmp = new THREE.Vector3();
  private shakeAmp = 0;
  private shakeT = 0;
  private dirty = true;
  /** 手动镜头（陈列页的自由镜头）：不叠加呼吸与自动对准 */
  manualCamera = false;
  private breathT = 0;
  private readonly home = new THREE.Vector3();

  /**
   * 探测是否为软件渲染（微信开发者工具模拟器走 SwiftShader 软渲染）：
   * MSAA、PCFSoft 阴影与 DPR 2 在软渲染下会把帧率压到个位数，
   * 高频发光脉冲采样成频闪——探测命中时直接低配启动，
   * 之后再靠运行时帧率自适应继续降质（见 render 里的 adaptiveQuality）。
   */
  private static probeSoftwareRenderer(): boolean {
    try {
      const probe = document.createElement('canvas');
      const gl = probe.getContext('webgl2') ?? probe.getContext('webgl');
      if (!gl) return false;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const text = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '') : '';
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /swiftshader|llvmpipe|software|angle \(google/i.test(text);
    } catch {
      return false;
    }
  }

  /** 当前像素比上限：桌面 2，软件渲染强制 1，后续可被自适应降质继续下调 */
  private pixelRatioCap = 2;
  /** 帧时 EMA（毫秒）与自适应降质的累计检查窗口 */
  private frameEmaMs = 16.7;
  private qualityClock = 0;
  private qualityStep = 0;
  readonly lowPower: boolean;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.lowPower = Stage.probeSoftwareRenderer();
    if (this.lowPower) this.pixelRatioCap = 1;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.lowPower, powerPreference: 'high-performance' });
    this.renderer.setClearColor(BG, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.3;
    this.renderer.shadowMap.enabled = !this.lowPower;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene.background = new THREE.Color(BG);
    this.scene.fog = new THREE.Fog(BG, 40, 80);

    const hemi = new THREE.HemisphereLight(0xcfd8ff, 0x141833, 1.2);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff1dc, 2.2);
    key.position.set(-7, 16, 9);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const sc = key.shadow.camera;
    sc.left = -9;
    sc.right = 9;
    sc.top = 12;
    sc.bottom = -12;
    sc.near = 1;
    sc.far = 50;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.03;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x8f7bff, 1.45);
    rim.position.set(8, 6, -10);
    this.scene.add(rim);

    this.resize();
  }

  setInsets(insets: Insets): void {
    const cur = this.insets;
    if (cur.top === insets.top && cur.right === insets.right && cur.bottom === insets.bottom && cur.left === insets.left) return;
    this.insets = { ...insets };
    this.dirty = true;
  }

  /** 画布尺寸或安全区变化后重新摆放相机 */
  resize(): void {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    if (!this.dirty && w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.dirty = false;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.pixelRatioCap));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.fit(w, h);
  }

  private place(dist: number): void {
    this.camera.position.copy(this.dir).multiplyScalar(dist);
    this.home.copy(this.camera.position);
    this.camera.lookAt(0, 0, 0);
    this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
  }

  /** 关键点在屏幕上的包围盒（像素） */
  private bounds(w: number, h: number): { x0: number; y0: number; x1: number; y1: number } {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of this.points) {
      this.tmp.copy(p).project(this.camera);
      const x = (this.tmp.x * 0.5 + 0.5) * w;
      const y = (-this.tmp.y * 0.5 + 0.5) * h;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    return { x0, y0, x1, y1 };
  }

  private fit(w: number, h: number): void {
    const ins = this.insets;
    const freeW = Math.max(40, (w - ins.left - ins.right - SAFE_PAD * 2) * ZOOM_OUT);
    const freeH = Math.max(40, (h - ins.top - ins.bottom - SAFE_PAD * 2) * ZOOM_OUT);
    let lo = 6;
    let hi = 160;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      this.place(mid);
      const bb = this.bounds(w, h);
      if (bb.x1 - bb.x0 <= freeW && bb.y1 - bb.y0 <= freeH) hi = mid;
      else lo = mid;
    }
    this.distance = hi;
    this.place(hi);
    const bb = this.bounds(w, h);
    const dx = (ins.left + (w - ins.right)) / 2 - (bb.x0 + bb.x1) / 2;
    const dy = (ins.top + (h - ins.bottom)) / 2 - (bb.y0 + bb.y1) / 2;
    // 视口平移：让内容在安全区里居中，而不是在整块画布上居中
    this.camera.setViewOffset(w, h, -dx, -dy, w, h);
    this.camera.updateProjectionMatrix();
    const fog = this.scene.fog as THREE.Fog;
    fog.near = hi + 6;
    fog.far = hi + 46;
  }

  /** 触发一次屏幕震动（幅度为世界单位） */
  shake(amount: number): void {
    if (!this.shakeEnabled) return;
    this.shakeAmp = Math.max(this.shakeAmp, amount);
  }

  /**
   * 自适应降质：每 1.5 秒按帧时 EMA 检查一次，帧时 > 28ms 就降一档
   * （像素比 2 → 1.5 → 1.25 → 1 → 关阴影），只降不升，避免升降横跳本身造成闪烁。
   * 动态画布尺寸在降像素比时以当前 CSS 尺寸重设缓冲（setSize 同值但像素比已变）。
   */
  private adaptiveQuality(dtMs: number): void {
    this.frameEmaMs += (dtMs - this.frameEmaMs) * 0.06;
    this.qualityClock += dtMs / 1000;
    if (this.qualityClock < 1.5) return;
    this.qualityClock = 0;
    if (this.frameEmaMs <= 28) return;
    const ratios = [1.5, 1.25, 1];
    if (this.qualityStep < ratios.length) {
      const cap = ratios[this.qualityStep];
      this.qualityStep += 1;
      if (cap < this.pixelRatioCap) {
        this.pixelRatioCap = cap;
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
        this.renderer.setSize(this.width, this.height, false);
      }
      return;
    }
    if (this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.enabled = false;
      // 关阴影后已编译的材质程序仍带阴影采样：逐材质标记重编译
      const seen = new Set<THREE.Material>();
      this.scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        const mat = (mesh as { material?: THREE.Material | THREE.Material[] }).material;
        const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
        for (const m of mats) {
          if (!seen.has(m)) {
            seen.add(m);
            m.needsUpdate = true;
          }
        }
      });
      this.qualityStep += 1;
    }
  }

  render(dt: number): void {
    this.adaptiveQuality(dt * 1000);
    // 镜头呼吸：位置不回退，拾取与投影始终和画面一致
    if (!this.manualCamera) {
      this.breathT += dt;
      this.camera.position.set(
        this.home.x + Math.sin(this.breathT * 0.33) * BREATH_X,
        this.home.y + Math.sin(this.breathT * 0.21 + 1.7) * BREATH_Y,
        this.home.z,
      );
      this.camera.lookAt(0, 0, 0);
      this.camera.updateMatrixWorld(true);
    }
    if (this.shakeAmp > 0.0005) {
      this.shakeT += dt * 46;
      this.basePos.copy(this.camera.position);
      this.camera.position.x += Math.sin(this.shakeT * 1.3) * this.shakeAmp;
      this.camera.position.y += Math.cos(this.shakeT * 1.7) * this.shakeAmp;
      this.camera.updateMatrixWorld(true);
      this.renderer.render(this.scene, this.camera);
      this.camera.position.copy(this.basePos);
      this.shakeAmp *= Math.exp(-dt * 9);
    } else {
      this.shakeAmp = 0;
      this.renderer.render(this.scene, this.camera);
    }
  }

  /** 世界坐标 → 画布像素坐标 */
  project(world: THREE.Vector3, out: { x: number; y: number; visible: boolean }): void {
    this.tmp.copy(world).project(this.camera);
    out.x = (this.tmp.x * 0.5 + 0.5) * this.width;
    out.y = (-this.tmp.y * 0.5 + 0.5) * this.height;
    out.visible = this.tmp.z > -1 && this.tmp.z < 1;
  }

  /** 屏幕坐标 → 高度为 planeY 的水平面上的点；命中返回 true */
  pick(clientX: number, clientY: number, planeY: number, out: THREE.Vector3): boolean {
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
    this.plane.constant = -planeY;
    return this.ray.ray.intersectPlane(this.plane, out) !== null;
  }
}
