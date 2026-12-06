import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { FM1_GLB_URL, proxyAssetUrl } from '../fm1/catalog';

const ENCS = ['select', 'presets', 'algorithm', 'knob1', 'knob2', 'knob3', 'knob4'] as const;
const BUTTONS = [
  'oct_down',
  'oct_up',
  'fx',
  'sel',
  'env',
  'lfo',
  'edit',
  'glo',
  'home',
  'save',
  'arp',
  'seq',
  'play_stop',
  'rec',
] as const;
const WHITES = [0, 2, 4, 6, 7, 9, 11, 12, 14, 16, 18, 19, 21, 23, 24, 26];
const BLACKS = [1, 3, 5, 8, 10, 13, 15, 17, 20, 22, 25];
const AMBER = 0xf2a33a;
const GREEN = 0x62d36e;

export type CameraPreset = 'studio' | 'fm1' | 'kaoss' | 'lcd' | 'top';

export interface ThreeStageHandle {
  updateLcd: (rgb565: Uint16Array) => void;
  updateState: (params: {
    down: Uint8Array;
    leds: Float32Array | null;
    encClicks: Int32Array;
    pot: number;
    xyActive: boolean;
    xyX: number;
    xyY: number;
    fm1Bypassed?: boolean;
    kaossBypassed?: boolean;
  }) => void;
}

interface Fm1ThreeStageProps {
  cameraPreset: CameraPreset;
  fm1Bypassed?: boolean;
  kaossBypassed?: boolean;
  onFm1Key: (matrixId: number, down: boolean) => void;
  onFm1Encoder: (encIndex: number, deltaClicks: number) => void;
  onFm1Pot: (potValue: number) => void;
  onLcdTouch: () => void;
  onXyPad: (phase: 'start' | 'move' | 'end', x: number, y: number, pressure: number) => void;
  stageRef: React.MutableRefObject<ThreeStageHandle | null>;
}

interface PartInfo {
  node: THREE.Object3D;
  rest: number;
  rot: number;
  mat?: THREE.MeshStandardMaterial;
  tint?: THREE.Color;
  led?: THREE.MeshStandardMaterial;
  ledOff?: THREE.Color;
}

const _vec2 = new THREE.Vector2();
const _vec3 = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function Fm1ThreeStage({
  cameraPreset,
  fm1Bypassed = false,
  kaossBypassed = false,
  onFm1Key,
  onFm1Encoder,
  onFm1Pot,
  onLcdTouch,
  onXyPad,
  stageRef,
}: Fm1ThreeStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const presetRef = useRef<CameraPreset>(cameraPreset);
  const bypassRef = useRef({ fm1: fm1Bypassed, kaoss: kaossBypassed });
  const callbacksRef = useRef({ onFm1Key, onFm1Encoder, onFm1Pot, onLcdTouch, onXyPad });

  useEffect(() => {
    presetRef.current = cameraPreset;
  }, [cameraPreset]);

  useEffect(() => {
    bypassRef.current = { fm1: fm1Bypassed, kaoss: kaossBypassed };
  }, [fm1Bypassed, kaossBypassed]);

  useEffect(() => {
    callbacksRef.current = { onFm1Key, onFm1Encoder, onFm1Pot, onLcdTouch, onXyPad };
  }, [onFm1Key, onFm1Encoder, onFm1Pot, onLcdTouch, onXyPad]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0c10);
    scene.fog = new THREE.FogExp2(0x0b0c10, 1.35);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.38;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(28, 16 / 9, 0.005, 5);

    // 3-Point Studio Lighting Rig
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e1b18, 0.45);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff3e7, 2.0);
    sun.position.set(-0.22, 0.28, 0.42);
    sun.castShadow = !isSoftwareGl;
    sun.shadow.camera.left = -0.32;
    sun.shadow.camera.right = 0.32;
    sun.shadow.camera.top = 0.25;
    sun.shadow.camera.bottom = -0.25;
    sun.shadow.camera.near = 0.01;
    sun.shadow.camera.far = 1.4;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.00015;
    sun.shadow.normalBias = 0.00015;
    sun.shadow.radius = 3;
    scene.add(sun);

    const fill = new THREE.DirectionalLight(0xc9d9ff, 0.85);
    fill.position.set(0.28, -0.05, 0.3);
    scene.add(fill);

    const rim = new THREE.DirectionalLight(0xfef3c7, 1.1);
    rim.position.set(0.08, 0.34, -0.18);
    scene.add(rim);

    // Ground Studio Desk Plane + Contact Shadow
    const deskGeo = new THREE.PlaneGeometry(2.4, 1.6);
    const deskMat = new THREE.MeshStandardMaterial({
      color: 0x101217,
      roughness: 0.78,
      metalness: 0.15,
    });
    const desk = new THREE.Mesh(deskGeo, deskMat);
    desk.position.set(0, 0, -0.018);
    desk.receiveShadow = true;
    scene.add(desk);

    // Subtle studio grid lines on desk
    const gridCanvas = document.createElement('canvas');
    gridCanvas.width = 512;
    gridCanvas.height = 512;
    const gctx = gridCanvas.getContext('2d');
    if (gctx) {
      gctx.fillStyle = '#101217';
      gctx.fillRect(0, 0, 512, 512);
      gctx.strokeStyle = 'rgba(255,255,255,0.035)';
      gctx.lineWidth = 1;
      for (let i = 0; i <= 512; i += 32) {
        gctx.beginPath();
        gctx.moveTo(i, 0);
        gctx.lineTo(i, 512);
        gctx.stroke();
        gctx.beginPath();
        gctx.moveTo(0, i);
        gctx.lineTo(512, i);
        gctx.stroke();
      }
      const gridTex = new THREE.CanvasTexture(gridCanvas);
      gridTex.colorSpace = THREE.SRGBColorSpace;
      gridTex.wrapS = THREE.RepeatWrapping;
      gridTex.wrapT = THREE.RepeatWrapping;
      gridTex.repeat.set(6, 4);
      gridTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      deskMat.map = gridTex;
      deskMat.needsUpdate = true;
    }

    // 240x240 RGB565 LCD CanvasTexture for the FM-1 Screen
    const lcdCanvas = document.createElement('canvas');
    lcdCanvas.width = 240;
    lcdCanvas.height = 240;
    const lcdCtx = lcdCanvas.getContext('2d')!;
    const lcdImg = lcdCtx.createImageData(240, 240);
    const lcdPx = new Uint32Array(lcdImg.data.buffer);
    const lcdTex = new THREE.CanvasTexture(lcdCanvas);
    lcdTex.flipY = false;
    lcdTex.magFilter = THREE.NearestFilter;
    lcdTex.minFilter = THREE.LinearFilter;
    lcdTex.generateMipmaps = false;
    lcdTex.colorSpace = THREE.SRGBColorSpace;

    // Initial boot splash drawn onto 3D LCD before WASM starts
    const drawBootSplash = () => {
      lcdCtx.fillStyle = '#090b0f';
      lcdCtx.fillRect(0, 0, 240, 240);
      lcdCtx.strokeStyle = '#ef4444';
      lcdCtx.lineWidth = 3;
      lcdCtx.strokeRect(8, 8, 224, 224);
      lcdCtx.fillStyle = '#facc15';
      lcdCtx.font = 'bold 20px monospace';
      lcdCtx.fillText('KAOSS-FM1', 56, 78);
      lcdCtx.fillStyle = '#e2e8f0';
      lcdCtx.font = '12px monospace';
      lcdCtx.fillText('M-VAVE FM-1 + KO-1 XY', 42, 108);
      lcdCtx.fillStyle = '#22c55e';
      lcdCtx.fillText('TOUCH SCREEN READY', 48, 146);
      lcdCtx.fillStyle = '#94a3b8';
      lcdCtx.font = '11px monospace';
      lcdCtx.fillText('TOQUE PARA CONFIGS / BOOT', 34, 182);
      lcdTex.needsUpdate = true;
    };
    drawBootSplash();

    const rgbaLut = new Uint32Array(65536);
    for (let p = 0; p < 65536; p++) {
      const r = Math.round(((p >> 11) * 255) / 31);
      const g = Math.round((((p >> 5) & 63) * 255) / 63);
      const b = Math.round(((p & 31) * 255) / 31);
      rgbaLut[p] = 0xff000000 | (b << 16) | (g << 8) | r;
    }

    // ---------------------------------------------------------
    // SINGLE UNIFIED WORKSTATION UNIBODY CHASSIS (FM-1 + XY PAD)
    // ---------------------------------------------------------
    const workstationGroup = new THREE.Group();
    scene.add(workstationGroup);

    const chassisMat = new THREE.MeshStandardMaterial({
      color: 0x1b1e26,
      roughness: 0.42,
      metalness: 0.72,
    });
    const innerDeckMat = new THREE.MeshStandardMaterial({
      color: 0x12141a,
      roughness: 0.52,
      metalness: 0.45,
    });
    const trimRedMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      roughness: 0.34,
      metalness: 0.45,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xeab308,
      roughness: 0.25,
      metalness: 0.85,
    });
    const bezelMat = new THREE.MeshStandardMaterial({
      color: 0x0b0c10,
      roughness: 0.55,
      metalness: 0.32,
    });

    // Unified main anodized aluminum unibody base spanning both sections
    const unibodyBase = new THREE.Mesh(new THREE.BoxGeometry(0.326, 0.114, 0.022), chassisMat);
    unibodyBase.position.set(0.032, 0, -0.0085);
    unibodyBase.castShadow = true;
    unibodyBase.receiveShadow = true;
    workstationGroup.add(unibodyBase);

    // Top-edge full-width signature crimson bar
    const topCrimsonBar = new THREE.Mesh(new THREE.BoxGeometry(0.326, 0.0055, 0.003), trimRedMat);
    topCrimsonBar.position.set(0.032, 0.053, 0.0035);
    workstationGroup.add(topCrimsonBar);

    // Front angled wrist/palm trim & recessed deck plate
    const frontLip = new THREE.Mesh(new THREE.BoxGeometry(0.328, 0.007, 0.012), innerDeckMat);
    frontLip.position.set(0.032, -0.056, -0.011);
    workstationGroup.add(frontLip);

    // Center divider bridge between FM-1 and XY Pad bay
    const bridgeRail = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.098, 0.004), goldMat);
    bridgeRail.position.set(0.068, -0.001, 0.0025);
    workstationGroup.add(bridgeRail);

    // Dual hardware Bypass/Active status LEDs on bridge top
    const fm1StatusLedMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: new THREE.Color(0xfacc15),
      emissiveIntensity: 1.5,
      roughness: 0.2,
    });
    const kaossStatusLedMat = new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: new THREE.Color(0x34d399),
      emissiveIntensity: 1.5,
      roughness: 0.2,
    });
    const statusLedGeo = new THREE.CylinderGeometry(0.0022, 0.0022, 0.0025, 16);
    statusLedGeo.rotateX(Math.PI / 2);

    const fm1LedMesh = new THREE.Mesh(statusLedGeo, fm1StatusLedMat);
    fm1LedMesh.position.set(0.068, 0.038, 0.0045);
    workstationGroup.add(fm1LedMesh);

    const kaossLedMesh = new THREE.Mesh(statusLedGeo, kaossStatusLedMat);
    kaossLedMesh.position.set(0.068, 0.028, 0.0045);
    workstationGroup.add(kaossLedMesh);

    // 4 Corner standoff screws on the outer unibody frame
    const screwGeo = new THREE.CylinderGeometry(0.0018, 0.0018, 0.003, 12);
    screwGeo.rotateX(Math.PI / 2);
    for (const [sx, sy] of [
      [-0.125, 0.047],
      [0.189, 0.047],
      [-0.125, -0.049],
      [0.189, -0.049],
    ]) {
      const s = new THREE.Mesh(screwGeo, goldMat);
      s.position.set(sx, sy, 0.003);
      workstationGroup.add(s);
    }

    // ---------------------------------------------------------
    // INTEGRATED RIGHT BAY: KAOSSILATOR XY PAD
    // ---------------------------------------------------------
    const kaossGroup = new THREE.Group();
    kaossGroup.position.set(0.132, -0.002, 0.002);
    workstationGroup.add(kaossGroup);

    const koBezel = new THREE.Mesh(new THREE.BoxGeometry(0.106, 0.09, 0.004), bezelMat);
    koBezel.position.set(0, 0, 0.0005);
    kaossGroup.add(koBezel);

    // 3D XY Pad Interactive CanvasTexture
    const xyCanvas = document.createElement('canvas');
    xyCanvas.width = 256;
    xyCanvas.height = 256;
    const xyCtx = xyCanvas.getContext('2d')!;
    const xyTex = new THREE.CanvasTexture(xyCanvas);
    xyTex.colorSpace = THREE.SRGBColorSpace;
    xyTex.anisotropy = renderer.capabilities.getMaxAnisotropy();

    const xySurfaceMat = new THREE.MeshStandardMaterial({
      map: xyTex,
      emissiveMap: xyTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.85,
      roughness: 0.18,
      metalness: 0.1,
    });
    const xySurface = new THREE.Mesh(new THREE.PlaneGeometry(0.098, 0.082), xySurfaceMat);
    xySurface.position.set(0, 0, 0.003);
    xySurface.name = 'kaoss_xy_pad';
    kaossGroup.add(xySurface);

    let xyActiveState = false;
    let xyXState = 0.5;
    let xyYState = 0.5;
    const trail: { x: number; y: number; life: number }[] = [];

    const drawXyTexture = () => {
      const kaossOff = bypassRef.current.kaoss;
      xyCtx.fillStyle = kaossOff ? '#0b0c10' : '#090a0e';
      xyCtx.fillRect(0, 0, 256, 256);

      // Quantized grid
      xyCtx.strokeStyle = kaossOff ? 'rgba(100, 116, 139, 0.16)' : 'rgba(239, 68, 68, 0.18)';
      xyCtx.lineWidth = 1;
      for (let i = 1; i < 8; i++) {
        const p = (i / 8) * 256;
        xyCtx.beginPath();
        xyCtx.moveTo(p, 0);
        xyCtx.lineTo(p, 256);
        xyCtx.stroke();
        xyCtx.beginPath();
        xyCtx.moveTo(0, p);
        xyCtx.lineTo(256, p);
        xyCtx.stroke();
      }

      if (xyActiveState && !kaossOff) {
        trail.push({ x: xyXState * 256, y: (1 - xyYState) * 256, life: 1 });
        if (trail.length > 24) trail.shift();
      }
      for (let i = trail.length - 1; i >= 0; i--) {
        const pt = trail[i];
        pt.life -= 0.05;
        if (pt.life <= 0) {
          trail.splice(i, 1);
          continue;
        }
        const grad = xyCtx.createRadialGradient(pt.x, pt.y, 1, pt.x, pt.y, 26 * pt.life);
        grad.addColorStop(0, `rgba(250, 204, 21, ${0.85 * pt.life})`);
        grad.addColorStop(0.5, `rgba(239, 68, 68, ${0.45 * pt.life})`);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        xyCtx.fillStyle = grad;
        xyCtx.beginPath();
        xyCtx.arc(pt.x, pt.y, 26 * pt.life, 0, Math.PI * 2);
        xyCtx.fill();
      }

      if (kaossOff) {
        xyCtx.fillStyle = 'rgba(148, 163, 184, 0.72)';
        xyCtx.font = 'bold 14px monospace';
        xyCtx.fillText('KAOSS BYPASSED', 64, 124);
        xyCtx.fillStyle = 'rgba(245, 158, 11, 0.65)';
        xyCtx.font = '11px monospace';
        xyCtx.fillText('SOMENTE FM-1 ATIVO', 58, 146);
      } else if (xyActiveState) {
        const cx = xyXState * 256;
        const cy = (1 - xyYState) * 256;
        xyCtx.strokeStyle = 'rgba(250, 204, 21, 0.65)';
        xyCtx.lineWidth = 1.5;
        xyCtx.beginPath();
        xyCtx.moveTo(cx, 0);
        xyCtx.lineTo(cx, 256);
        xyCtx.moveTo(0, cy);
        xyCtx.lineTo(256, cy);
        xyCtx.stroke();

        xyCtx.fillStyle = '#fef08a';
        xyCtx.beginPath();
        xyCtx.arc(cx, cy, 6, 0, Math.PI * 2);
        xyCtx.fill();
      } else {
        xyCtx.fillStyle = 'rgba(248, 113, 113, 0.62)';
        xyCtx.font = 'bold 14px monospace';
        xyCtx.fillText('KAOSS XY PAD', 72, 126);
        xyCtx.fillStyle = 'rgba(148, 163, 184, 0.58)';
        xyCtx.font = '11px monospace';
        xyCtx.fillText('TOUCH / STYLUS', 74, 148);
      }

      xyTex.needsUpdate = true;
    };
    drawXyTexture();

    // ---------------------------------------------------------
    // INTEGRATED LEFT BAY: FM-1 HARDWARE + 27-KEY MINI KEYBOARD
    // ---------------------------------------------------------
    const fm1Anchor = new THREE.Group();
    fm1Anchor.position.set(-0.042, -0.002, 0.003);
    workstationGroup.add(fm1Anchor);

    const parts = new Map<THREE.Object3D, number>();
    const byId = new Map<number, PartInfo>();
    let lcdMesh: THREE.Object3D | null = null;
    let lcdCenterX = -0.068;
    let lcdCenterY = 0.016;
    let dirty = true;

    const buildProceduralFallbackFm1 = () => {
      const grp = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(0.168, 0.094, 0.012),
        new THREE.MeshStandardMaterial({ color: 0x161922, roughness: 0.48, metalness: 0.5 }),
      );
      body.position.set(0, 0, -0.003);
      body.castShadow = true;
      body.receiveShadow = true;
      grp.add(body);

      const lcd = new THREE.Mesh(
        new THREE.PlaneGeometry(0.038, 0.038),
        new THREE.MeshBasicMaterial({ map: lcdTex }),
      );
      lcd.name = 'lcd';
      lcd.position.set(-0.036, 0.018, 0.0038);
      grp.add(lcd);
      lcdMesh = lcd;
      lcdCenterX = fm1Anchor.position.x + lcd.position.x;
      lcdCenterY = fm1Anchor.position.y + lcd.position.y;

      const knobGeo = new THREE.CylinderGeometry(0.0056, 0.0062, 0.008, 20);
      knobGeo.rotateX(Math.PI / 2);
      const knobMat = new THREE.MeshStandardMaterial({ color: 0x3b404d, roughness: 0.35, metalness: 0.75 });
      const indicatorGeo = new THREE.BoxGeometry(0.0014, 0.0042, 0.002);
      const indicatorMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.3 });

      const knobPositions: [string, number, number, number][] = [
        ['select', 0, -0.069, 0.029],
        ['presets', 1, -0.069, 0.013],
        ['algorithm', 2, -0.069, -0.003],
        ['knob1', 3, -0.004, 0.028],
        ['knob2', 4, 0.016, 0.028],
        ['knob3', 5, 0.036, 0.028],
        ['knob4', 6, 0.056, 0.028],
        ['master', 7, -0.069, -0.023],
      ];

      for (const [kName, id, kx, ky] of knobPositions) {
        const kg = new THREE.Group();
        kg.name = `knob_${kName}`;
        kg.position.set(kx, ky, 0.005);
        const km = new THREE.Mesh(knobGeo, knobMat);
        km.castShadow = true;
        const ind = new THREE.Mesh(indicatorGeo, indicatorMat);
        ind.position.set(0, 0.0028, 0.0045);
        kg.add(km, ind);
        grp.add(kg);
        parts.set(kg, id);
        parts.set(km, id);
        byId.set(id, { node: kg, rest: kg.position.z, rot: kg.rotation.z });
      }

      // 14 silicone function buttons
      const btnGeo = new THREE.BoxGeometry(0.0085, 0.006, 0.0035);
      for (let i = 0; i < BUTTONS.length; i++) {
        const id = 100 + i;
        const row = Math.floor(i / 7);
        const col = i % 7;
        const mat = new THREE.MeshStandardMaterial({
          color: i === 12 ? 0x166534 : i === 13 ? 0x991b1b : 0x2a2f3b,
          roughness: 0.45,
          metalness: 0.25,
        });
        const btnMesh = new THREE.Mesh(btnGeo, mat);
        btnMesh.position.set(-0.004 + col * 0.0115, 0.009 - row * 0.009, 0.004);
        grp.add(btnMesh);
        parts.set(btnMesh, id);
        byId.set(id, {
          node: btnMesh,
          rest: btnMesh.position.z,
          rot: 0,
          mat,
          tint: new THREE.Color(i === 12 ? GREEN : AMBER),
        });
      }

      // 27 Keys (16 white lower + 11 black upper)
      const whiteGeo = new THREE.BoxGeometry(0.0078, 0.022, 0.004);
      const blackGeo = new THREE.BoxGeometry(0.0052, 0.014, 0.005);
      const whiteXBySemi = new Map<number, number>();
      for (let i = 0; i < WHITES.length; i++) {
        const semi = WHITES[i];
        const id = 100 + 14 + semi;
        const xPos = -0.056 + i * 0.0088;
        whiteXBySemi.set(semi, xPos);
        const mat = new THREE.MeshStandardMaterial({ color: 0xd9dde6, roughness: 0.35, metalness: 0.08 });
        const keyMesh = new THREE.Mesh(whiteGeo, mat);
        keyMesh.position.set(xPos, -0.029, 0.004);
        keyMesh.castShadow = true;
        grp.add(keyMesh);
        parts.set(keyMesh, id);
        byId.set(id, { node: keyMesh, rest: keyMesh.position.z, rot: 0, mat, tint: new THREE.Color(AMBER) });
      }
      for (let i = 0; i < BLACKS.length; i++) {
        const semi = BLACKS[i];
        const id = 100 + 14 + semi;
        const prevWhiteX = whiteXBySemi.get(semi - 1) ?? -0.056;
        const nextWhiteX = whiteXBySemi.get(semi + 1) ?? prevWhiteX + 0.0088;
        const xPos = (prevWhiteX + nextWhiteX) * 0.5;
        const mat = new THREE.MeshStandardMaterial({ color: 0x1e222b, roughness: 0.38, metalness: 0.2 });
        const keyMesh = new THREE.Mesh(blackGeo, mat);
        keyMesh.position.set(xPos, -0.0235, 0.0062);
        keyMesh.castShadow = true;
        grp.add(keyMesh);
        parts.set(keyMesh, id);
        byId.set(id, { node: keyMesh, rest: keyMesh.position.z, rot: 0, mat, tint: new THREE.Color(AMBER) });
      }
      fm1Anchor.add(grp);
      dirty = true;
    };

    let disposed = false;

    const loadFm1Model = async () => {
      const loader = new GLTFLoader();
      const urls = [proxyAssetUrl(FM1_GLB_URL), FM1_GLB_URL];
      for (const url of urls) {
        try {
          const gltf = await loader.loadAsync(url);
          if (disposed) return;
          const root = gltf.scene;
          root.traverse((o) => {
            if ((o as THREE.Mesh).isMesh) {
              const m = o as THREE.Mesh;
              m.castShadow = m.name !== 'lcd';
              m.receiveShadow = true;
            }
          });

          const registerPart = (name: string, id: number) => {
            const node = root.getObjectByName(name);
            if (!node) return;
            parts.set(node, id);
            byId.set(id, { node, rest: node.position.z, rot: node.rotation.z });
          };

          ENCS.forEach((n, i) => registerPart(`knob_${n}`, i));
          registerPart('knob_master', 7);

          BUTTONS.forEach((n, id) => {
            registerPart(`button_${n}`, 100 + id);
            const p = byId.get(100 + id);
            const cap = (root.getObjectByName(`button_${n}_top`) as THREE.Mesh | undefined) || (p?.node as THREE.Mesh | undefined);
            if (p && cap?.material) {
              const cloned = (cap.material as THREE.MeshStandardMaterial).clone();
              cap.material = cloned;
              p.mat = cloned;
              p.tint = new THREE.Color(id === 12 ? GREEN : AMBER);
            }
          });

          const registerKey = (name: string, id: number) => {
            registerPart(name, 100 + id);
            const p = byId.get(100 + id);
            const led = root.getObjectByName(`${name}_led`) as THREE.Mesh | undefined;
            if (p && led?.material) {
              const cloned = (led.material as THREE.MeshStandardMaterial).clone();
              led.material = cloned;
              p.led = cloned;
              p.ledOff = cloned.color.clone();
              cloned.emissive = new THREE.Color(AMBER);
              cloned.emissiveIntensity = 0;
            }
          };

          WHITES.forEach((n, i) => registerKey(`key_lower_${String(i).padStart(2, '0')}`, 14 + n));
          BLACKS.forEach((n, i) => registerKey(`key_upper_${String(i).padStart(2, '0')}`, 14 + n));

          fm1Anchor.add(root);

          const lcd = root.getObjectByName('lcd') as THREE.Mesh | undefined;
          if (lcd) {
            lcd.material = new THREE.MeshBasicMaterial({ map: lcdTex });
            lcdMesh = lcd;
            const wp = new THREE.Vector3();
            lcd.updateWorldMatrix(true, false);
            lcd.getWorldPosition(wp);
            lcdCenterX = wp.x;
            lcdCenterY = wp.y;
          }

          dirty = true;
          return;
        } catch {
          // try next url
        }
      }
      if (!disposed) buildProceduralFallbackFm1();
    };

    void loadFm1Model();

    // Camera Rig with Smooth Exponential Damping
    const camState = {
      tilt: 0.28,
      turn: 0,
      zoom: 1.0,
      x: 0.032,
      y: 0,
      targetTilt: 0.28,
      targetTurn: 0,
      targetZoom: 1.0,
      targetX: 0.032,
      targetY: 0,
    };

    const applyPresetTargets = (preset: CameraPreset) => {
      if (preset === 'studio') {
        camState.targetX = 0.032;
        camState.targetY = 0;
        camState.targetZoom = 1.02;
        camState.targetTilt = 0.3;
        camState.targetTurn = -0.04;
      } else if (preset === 'fm1') {
        camState.targetX = -0.044;
        camState.targetY = -0.002;
        camState.targetZoom = 0.64;
        camState.targetTilt = 0.22;
        camState.targetTurn = 0;
      } else if (preset === 'kaoss') {
        camState.targetX = 0.132;
        camState.targetY = -0.002;
        camState.targetZoom = 0.52;
        camState.targetTilt = 0.2;
        camState.targetTurn = 0.03;
      } else if (preset === 'lcd') {
        camState.targetX = lcdCenterX;
        camState.targetY = lcdCenterY;
        camState.targetZoom = 0.3;
        camState.targetTilt = 0.05;
        camState.targetTurn = 0;
      } else {
        camState.targetX = 0.032;
        camState.targetY = 0;
        camState.targetZoom = 0.98;
        camState.targetTilt = 0.02;
        camState.targetTurn = 0;
      }
    };

    applyPresetTargets(presetRef.current);

    // Raycasting & Pointer Interactions
    const ray = new THREE.Raycaster();
    const updateNdc = (cx: number, cy: number) => {
      const r = renderer.domElement.getBoundingClientRect();
      _vec2.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    };

    const hitTest = (cx: number, cy: number): { type: 'part'; id: number } | { type: 'lcd' } | { type: 'xy'; u: number; v: number } | null => {
      updateNdc(cx, cy);
      ray.setFromCamera(_vec2, camera);
      const hits = ray.intersectObjects([workstationGroup], true);
      for (const h of hits) {
        if (h.object === xySurface && h.uv) {
          return { type: 'xy', u: THREE.MathUtils.clamp(h.uv.x, 0, 1), v: THREE.MathUtils.clamp(h.uv.y, 0, 1) };
        }
        if (h.object === lcdMesh) {
          return { type: 'lcd' };
        }
        for (let o: THREE.Object3D | null = h.object; o; o = o.parent) {
          if (parts.has(o)) return { type: 'part', id: parts.get(o)! };
        }
      }
      return null;
    };

    interface ActivePointer {
      mode: 'part' | 'xy' | 'orbit';
      partId: number;
      lastX: number;
      lastY: number;
      acc: number;
      heldKey: number;
    }

    const activePointers = new Map<number, ActivePointer>();
    let currentPot = 820;

    const onPointerDown = (e: PointerEvent) => {
      const target = hitTest(e.clientX, e.clientY);
      renderer.domElement.setPointerCapture(e.pointerId);

      if (!target) {
        activePointers.set(e.pointerId, { mode: 'orbit', partId: -1, lastX: e.clientX, lastY: e.clientY, acc: 0, heldKey: -1 });
        return;
      }

      if (target.type === 'lcd') {
        callbacksRef.current.onLcdTouch();
        return;
      }

      if (target.type === 'xy') {
        activePointers.set(e.pointerId, { mode: 'xy', partId: -1, lastX: e.clientX, lastY: e.clientY, acc: 0, heldKey: -1 });
        const pressure = e.pointerType === 'pen' ? e.pressure : 0.85;
        callbacksRef.current.onXyPad('start', target.u, target.v, pressure);
        return;
      }

      const id = target.id;
      const p: ActivePointer = {
        mode: 'part',
        partId: id,
        lastX: e.clientX,
        lastY: e.clientY,
        acc: 0,
        heldKey: id >= 100 ? id - 100 : -1,
      };
      activePointers.set(e.pointerId, p);
      if (p.heldKey >= 0) {
        callbacksRef.current.onFm1Key(p.heldKey, true);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const p = activePointers.get(e.pointerId);
      if (!p) return;

      if (p.mode === 'xy') {
        const target = hitTest(e.clientX, e.clientY);
        if (target?.type === 'xy') {
          const pressure = e.pointerType === 'pen' ? e.pressure : 0.85;
          callbacksRef.current.onXyPad('move', target.u, target.v, pressure);
        }
        return;
      }

      if (p.mode === 'orbit') {
        const dx = e.clientX - p.lastX;
        const dy = e.clientY - p.lastY;
        camState.targetTurn = THREE.MathUtils.clamp(camState.targetTurn - dx * 0.004, -0.45, 0.45);
        camState.targetTilt = THREE.MathUtils.clamp(camState.targetTilt + dy * 0.004, 0.02, 0.65);
        p.lastX = e.clientX;
        p.lastY = e.clientY;
        dirty = true;
        return;
      }

      const dy = p.lastY - e.clientY;
      p.lastY = e.clientY;

      if (p.partId >= 0 && p.partId < 7) {
        p.acc += dy;
        while (p.acc >= 10) {
          p.acc -= 10;
          callbacksRef.current.onFm1Encoder(p.partId, 1);
        }
        while (p.acc <= -10) {
          p.acc += 10;
          callbacksRef.current.onFm1Encoder(p.partId, -1);
        }
      } else if (p.partId === 7) {
        currentPot = THREE.MathUtils.clamp(currentPot + dy * 4, 0, 1023);
        callbacksRef.current.onFm1Pot(currentPot);
      } else if (p.heldKey >= 14) {
        const h = hitTest(e.clientX, e.clientY);
        if (h?.type === 'part' && h.id >= 114 && h.id - 100 !== p.heldKey) {
          callbacksRef.current.onFm1Key(p.heldKey, false);
          p.heldKey = h.id - 100;
          callbacksRef.current.onFm1Key(p.heldKey, true);
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const p = activePointers.get(e.pointerId);
      if (!p) return;
      if (p.mode === 'xy') {
        callbacksRef.current.onXyPad('end', xyXState, xyYState, 0);
      } else if (p.heldKey >= 0) {
        callbacksRef.current.onFm1Key(p.heldKey, false);
      }
      activePointers.delete(e.pointerId);
    };

    const onWheel = (e: WheelEvent) => {
      const target = hitTest(e.clientX, e.clientY);
      if (target?.type === 'part' && target.id <= 7) {
        e.preventDefault();
        if (target.id === 7) {
          currentPot = THREE.MathUtils.clamp(currentPot - e.deltaY * 0.6, 0, 1023);
          callbacksRef.current.onFm1Pot(currentPot);
        } else {
          callbacksRef.current.onFm1Encoder(target.id, e.deltaY < 0 ? 1 : -1);
        }
      } else if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        camState.targetZoom = THREE.MathUtils.clamp(camState.targetZoom * Math.exp(e.deltaY * 0.0015), 0.45, 1.45);
        dirty = true;
      }
    };

    const dom = renderer.domElement;
    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointercancel', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });

    const onContextLost = (e: Event) => {
      e.preventDefault();
    };
    dom.addEventListener('webglcontextlost', onContextLost);

    const resize = () => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      dirty = true;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(container);
    resize();

    // Imperative bridge exposed to parent
    const amberColor = new THREE.Color(AMBER);
    const shown = new Map<number, number>();
    const same = (k: number, v: number) => (shown.get(k) === v ? true : (shown.set(k, v), false));
    let lastBypassFm1 = bypassRef.current.fm1;
    let lastBypassKaoss = bypassRef.current.kaoss;

    stageRef.current = {
      updateLcd(px: Uint16Array) {
        for (let i = 0; i < 57600; i++) lcdPx[i] = rgbaLut[px[i]];
        lcdCtx.putImageData(lcdImg, 0, 0);
        lcdTex.needsUpdate = true;
        dirty = true;
      },
      updateState({ down, leds, encClicks, pot, xyActive, xyX, xyY, fm1Bypassed: fb, kaossBypassed: kb }) {
        currentPot = pot;
        if (typeof fb === 'boolean') bypassRef.current.fm1 = fb;
        if (typeof kb === 'boolean') bypassRef.current.kaoss = kb;

        if (xyActive || xyActiveState !== xyActive || xyXState !== xyX || xyYState !== xyY || lastBypassKaoss !== bypassRef.current.kaoss) {
          xyActiveState = xyActive;
          xyXState = xyX;
          xyYState = xyY;
          drawXyTexture();
          dirty = true;
        }
        for (const [id, p] of byId) {
          if (id === 7) {
            const a = ((-135 + (270 * pot) / 1023) * Math.PI) / 180;
            if (!same(7, a)) {
              p.node.rotation.z = p.rot - a;
              dirty = true;
            }
          } else if (id < 7) {
            const a = (encClicks[id] * 18 * Math.PI) / 180;
            if (!same(id, a)) {
              p.node.rotation.z = p.rot - a;
              dirty = true;
            }
          } else {
            const m = id - 100;
            const held = down[m] || 0;
            const led = Math.min(1, Math.max(0, leds?.[m] || 0));
            if (same(id, held * 2 + led)) continue;
            p.node.position.z = p.rest - (held ? (p.led ? 0.0004 : 0.001) : 0);
            if (p.led && p.ledOff) {
              const glow = held ? 1 : led;
              p.led.color.copy(p.ledOff).lerp(amberColor, glow);
              p.led.emissiveIntensity = glow * 2.2;
            }
            if (p.mat && p.tint) {
              p.mat.emissive = p.tint;
              p.mat.emissiveIntensity = led * 1.0;
            }
            dirty = true;
          }
        }
      },
    };

    // Track preset changes
    let lastPreset: CameraPreset = presetRef.current;
    let lastTime = performance.now();
    let frameId = 0;

    const tick = (now: number) => {
      if (disposed) return;
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (presetRef.current !== lastPreset) {
        lastPreset = presetRef.current;
        applyPresetTargets(lastPreset);
        dirty = true;
      }

      if (lastBypassFm1 !== bypassRef.current.fm1 || lastBypassKaoss !== bypassRef.current.kaoss) {
        lastBypassFm1 = bypassRef.current.fm1;
        lastBypassKaoss = bypassRef.current.kaoss;
        fm1StatusLedMat.emissiveIntensity = lastBypassFm1 ? 0.08 : 1.6;
        kaossStatusLedMat.emissiveIntensity = lastBypassKaoss ? 0.08 : 1.6;
        drawXyTexture();
        dirty = true;
      }

      const eps = 0.0004;
      const moving =
        Math.abs(camState.tilt - camState.targetTilt) > eps ||
        Math.abs(camState.turn - camState.targetTurn) > eps ||
        Math.abs(camState.zoom - camState.targetZoom) > eps ||
        Math.abs(camState.x - camState.targetX) > eps ||
        Math.abs(camState.y - camState.targetY) > eps;

      if (moving) {
        const lambda = 9;
        camState.tilt = THREE.MathUtils.damp(camState.tilt, camState.targetTilt, lambda, dt);
        camState.turn = THREE.MathUtils.damp(camState.turn, camState.targetTurn, lambda, dt);
        camState.zoom = THREE.MathUtils.damp(camState.zoom, camState.targetZoom, lambda, dt);
        camState.x = THREE.MathUtils.damp(camState.x, camState.targetX, lambda, dt);
        camState.y = THREE.MathUtils.damp(camState.y, camState.targetY, lambda, dt);
        dirty = true;
      }

      if (xyActiveState || trail.length > 0) {
        drawXyTexture();
        dirty = true;
      }

      if (dirty) {
        const fovRad = THREE.MathUtils.degToRad(camera.fov);
        const spanW = 0.34;
        const baseDist = (spanW / 2 / (Math.tan(fovRad / 2) * Math.max(0.8, camera.aspect))) * 1.05;
        const d = baseDist * camState.zoom;
        camera.position.set(
          camState.x + d * Math.sin(camState.turn) * Math.cos(camState.tilt),
          camState.y - d * Math.sin(camState.tilt),
          d * Math.cos(camState.turn) * Math.cos(camState.tilt),
        );
        camera.up.set(0, 1, 0);
        _vec3.set(camState.x, camState.y, 0);
        camera.lookAt(_vec3);
        renderer.render(scene, camera);
        dirty = false;
      }

      if (isSoftwareGl) {
        frameId = window.setTimeout(() => tick(performance.now()), 50);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    frameId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('pointercancel', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('webglcontextlost', onContextLost);
      stageRef.current = null;
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        if (mesh.material) {
          if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
          else mesh.material.dispose();
        }
      });
      lcdTex.dispose();
      xyTex.dispose();
      renderer.dispose();
      dom.remove();
    };
  }, [stageRef]);

  return <div ref={mountRef} className="w-full h-full relative select-none" />;
}
