import * as THREE from 'three';
import {
  BASE_POS,
  BUILDINGS,
  CELL,
  GRID_H,
  GRID_W,
  HSCALE,
  MID_X,
  TEAMS,
  TOOLS,
  UNITS,
  WORLD_H,
  WORLD_W
} from './config';
import type { Game } from './game';
import type { Building, Marker, Unit } from './types';
import { clamp, lerp } from './utils';

const BASE_VIEW = 780;
const CAM_DIST = 1150;
const SKIRT_BOTTOM = -72;

const VW = GRID_W + 1;
const VH = GRID_H + 1;

interface DragBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface BuildingVisual {
  group: THREE.Group;
  body: THREE.Group;
  ring: THREE.Mesh;
}

interface UnitVisual {
  group: THREE.Group;
  ring: THREE.Mesh;
  workRing: THREE.Mesh;
}

interface PaintVisual {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
}

interface WorkAreaVisual {
  group: THREE.Group;
  disc: THREE.Mesh;
  ring: THREE.Mesh;
  targetRing: THREE.Mesh;
  mats: THREE.MeshBasicMaterial[];
}

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  readonly overlay: HTMLCanvasElement;
  game: Game;

  w = 800;
  h = 600;
  dpr = 1;

  dragBox: DragBox | null = null;

  private three: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.OrthographicCamera;
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private overlayCtx: CanvasRenderingContext2D;
  private pointerNdc = new THREE.Vector2();
  private planeHit = new THREE.Vector3();
  private projectVec = new THREE.Vector3();

  private terrainMesh: THREE.Mesh | null = null;
  private terrainGeo: THREE.BufferGeometry | null = null;
  private terrainPositions: Float32Array | null = null;
  private terrainColors: Float32Array | null = null;
  private terrainRef: unknown = null;
  private vertexHeights = new Float32Array(VW * VH);

  private zeroPoints: THREE.Points | null = null;
  private zeroGeo: THREE.BufferGeometry | null = null;
  private zeroPositions: Float32Array | null = null;
  private zeroColors: Float32Array | null = null;

  private boundary: THREE.Line | null = null;
  private skirt: THREE.Mesh | null = null;
  private skirtMat: THREE.MeshStandardMaterial;

  private terrainMat: THREE.MeshStandardMaterial;
  private zeroMat: THREE.PointsMaterial;
  private hullMat: THREE.MeshStandardMaterial;
  private glassMat: THREE.MeshStandardMaterial;
  private teamMats: THREE.MeshStandardMaterial[] = [];
  private teamDarkMats: THREE.MeshStandardMaterial[] = [];
  private teamRingMats: THREE.MeshBasicMaterial[] = [];
  private glowMats: THREE.MeshBasicMaterial[] = [];
  private typeMats = new Map<string, THREE.MeshStandardMaterial>();
  private selectMat: THREE.MeshBasicMaterial;
  private workMats = new Map<string, THREE.MeshBasicMaterial>();
  private markMatBase: THREE.MeshBasicMaterial;

  private buildingVisuals = new Map<number, BuildingVisual>();
  private unitVisuals = new Map<number, UnitVisual>();
  private projectileVisuals = new Map<number, THREE.Group>();
  private markerVisuals = new Map<Marker, THREE.Mesh>();
  private paintVisuals = new Map<number, PaintVisual>();
  private meteorVisuals = new Map<number, THREE.Group>();
  private meteorGeo: THREE.IcosahedronGeometry;
  private meteorMat: THREE.MeshBasicMaterial;
  private crackGeo: THREE.BufferGeometry | null = null;
  private crackMesh: THREE.Mesh | null = null;
  private crackPositions: Float32Array | null = null;
  private lastCrackVisual = -1;
  private workAreaVisuals = new Map<number, WorkAreaVisual>();
  private particleGeo: THREE.BufferGeometry;
  private particlePoints: THREE.Points;
  private particlePos: Float32Array;
  private particleCol: Float32Array;
  private particleCapacity = 800;

  private brushGroup!: THREE.Group;
  private brushFillMat!: THREE.MeshBasicMaterial;
  private brushRingMat!: THREE.MeshBasicMaterial;

  private ghostGroup!: THREE.Group;
  private ghostFill!: THREE.Mesh;
  private ghostEdges!: THREE.LineSegments;
  private ghostRing!: THREE.Mesh;
  private ghostFillMat!: THREE.MeshBasicMaterial;
  private ghostEdgeMat!: THREE.LineBasicMaterial;
  private ghostRingMat!: THREE.MeshBasicMaterial;

  private glowTexture: THREE.CanvasTexture;
  private projectileCoreGeo: THREE.SphereGeometry;
  private projectileCoreMat: THREE.MeshBasicMaterial;
  private projectileSpriteMat: THREE.SpriteMaterial;
  private sharedGeos = new Set<THREE.BufferGeometry>();

  private teamRgb: Array<[number, number, number]> = [];
  private teamLinear: THREE.Color[] = [];

  private miniCanvas: HTMLCanvasElement;
  private miniCtx: CanvasRenderingContext2D;
  private miniImage: ImageData;

  private colorCache = new Map<string, THREE.Color>();
  private srgbLut = new Float32Array(256);

  constructor(canvas: HTMLCanvasElement, game: Game) {
    this.canvas = canvas;
    this.game = game;
    const overlay = document.getElementById('overlay') as HTMLCanvasElement | null;
    if (!overlay) throw new Error('Overlay canvas missing');
    this.overlay = overlay;
    const octx = overlay.getContext('2d');
    if (!octx) throw new Error('Overlay 2D context unavailable');
    this.overlayCtx = octx;

    for (let i = 0; i < 256; i++) {
      const c = i / 255;
      this.srgbLut[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    }
    for (const team of TEAMS) {
      const hex = parseInt(team.color.replace('#', ''), 16);
      this.teamRgb.push([(hex >> 16) & 255, (hex >> 8) & 255, hex & 255]);
      this.teamLinear.push(new THREE.Color(team.color));
    }

    this.three = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    this.three.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.three.shadowMap.enabled = true;
    this.three.shadowMap.type = THREE.PCFSoftShadowMap;
    this.three.toneMapping = THREE.ACESFilmicToneMapping;
    this.three.toneMappingExposure = 1.25;
    this.three.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#050a0b');
    this.scene.fog = new THREE.FogExp2(0x050a0b, 0.00022);

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 4000);

    this.terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.98,
      metalness: 0.03,
      emissive: new THREE.Color(0x0a1816),
      emissiveIntensity: 0.12
    });
    this.zeroMat = new THREE.PointsMaterial({
      size: 2.9,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      depthWrite: false
    });
    this.hullMat = new THREE.MeshStandardMaterial({
      color: 0x2a4042,
      roughness: 0.7,
      metalness: 0.3
    });
    this.glassMat = new THREE.MeshStandardMaterial({
      color: 0x0e2428,
      roughness: 0.18,
      metalness: 0.75
    });
    this.skirtMat = new THREE.MeshStandardMaterial({
      color: 0x081214,
      roughness: 1,
      metalness: 0.05,
      side: THREE.DoubleSide
    });

    for (const team of TEAMS) {
      this.teamMats.push(
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(team.color),
          emissive: new THREE.Color(team.color),
          emissiveIntensity: 0.16,
          roughness: 0.5,
          metalness: 0.4
        })
      );
      this.glowMats.push(
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(team.color),
          transparent: true,
          opacity: 0.55,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      this.teamRingMats.push(
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(team.color).multiplyScalar(0.7),
          transparent: true,
          opacity: 0.78,
          depthWrite: false,
          side: THREE.DoubleSide
        })
      );
      this.teamDarkMats.push(
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(team.color).multiplyScalar(0.32),
          emissive: new THREE.Color(team.color),
          emissiveIntensity: 0.08,
          roughness: 0.6,
          metalness: 0.35
        })
      );
    }

    for (const key of Object.keys(UNITS) as Array<keyof typeof UNITS>) {
      const def = UNITS[key];
      this.typeMats.set(
        key,
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(def.color),
          emissive: new THREE.Color(def.color),
          emissiveIntensity: 0.22,
          roughness: 0.55,
          metalness: 0.3
        })
      );
      this.workMats.set(
        key,
        new THREE.MeshBasicMaterial({
          color: new THREE.Color(def.color),
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
    }

    this.selectMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    this.markMatBase = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    });

    this.glowTexture = this.makeGlowTexture();
    this.projectileCoreGeo = new THREE.SphereGeometry(2.6, 10, 10);
    this.sharedGeos.add(this.projectileCoreGeo);
    this.projectileCoreMat = new THREE.MeshBasicMaterial({ color: 0xffe3b0 });
    this.projectileSpriteMat = new THREE.SpriteMaterial({
      map: this.glowTexture,
      color: 0xffc26a,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.meteorGeo = new THREE.IcosahedronGeometry(1, 1);
    this.sharedGeos.add(this.meteorGeo);
    this.meteorMat = new THREE.MeshBasicMaterial({ color: 0xffd28a });

    this.setupLights();
    this.setupGround();
    this.createBrush();
    this.createGhost();

    this.particleGeo = new THREE.BufferGeometry();
    this.particlePos = new Float32Array(this.particleCapacity * 3);
    this.particleCol = new Float32Array(this.particleCapacity * 3);
    this.particleGeo.setAttribute('position', new THREE.BufferAttribute(this.particlePos, 3));
    this.particleGeo.setAttribute('color', new THREE.BufferAttribute(this.particleCol, 3));
    this.particleGeo.setDrawRange(0, 0);
    this.particlePoints = new THREE.Points(
      this.particleGeo,
      new THREE.PointsMaterial({
        size: 3.2,
        sizeAttenuation: false,
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    this.particlePoints.frustumCulled = false;
    this.scene.add(this.particlePoints);

    this.miniCanvas = document.createElement('canvas');
    this.miniCanvas.width = GRID_W;
    this.miniCanvas.height = GRID_H;
    const mctx = this.miniCanvas.getContext('2d');
    if (!mctx) throw new Error('Minimap context unavailable');
    this.miniCtx = mctx;
    this.miniImage = this.miniCtx.createImageData(GRID_W, GRID_H);

    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.ensureTerrain();
  }

  /* -------------------------------- setup -------------------------------- */

  private setupLights(): void {
    const hemi = new THREE.HemisphereLight(0x93dfe4, 0x081012, 0.72);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff0d8, 4);
    sun.position.set(-480, 760, -360);
    sun.target.position.set(WORLD_W / 2, 0, WORLD_H / 2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -820;
    sun.shadow.camera.right = 820;
    sun.shadow.camera.top = 820;
    sun.shadow.camera.bottom = -820;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 2400;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.7;
    this.scene.add(sun);
    this.scene.add(sun.target);

    const fill = new THREE.DirectionalLight(0x4fa3b3, 0.55);
    fill.position.set(620, 320, 720);
    this.scene.add(fill);
    this.scene.add(fill.target);
  }

  private setupGround(): void {
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(4200, 4200),
      new THREE.MeshStandardMaterial({ color: 0x030708, roughness: 1, metalness: 0 })
    );
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(WORLD_W / 2, -74, WORLD_H / 2);
    plane.receiveShadow = true;
    this.scene.add(plane);

    const grid = new THREE.GridHelper(4200, 105, 0x155048, 0x0b2a27);
    const gridMat = grid.material as THREE.Material;
    gridMat.transparent = true;
    gridMat.opacity = 0.22;
    gridMat.depthWrite = false;
    grid.position.set(WORLD_W / 2, -73.5, WORLD_H / 2);
    this.scene.add(grid);
  }

  private createBrush(): void {
    this.brushFillMat = new THREE.MeshBasicMaterial({
      color: 0x6ff5ff,
      transparent: true,
      opacity: 0.075,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide
    });
    this.brushRingMat = new THREE.MeshBasicMaterial({
      color: 0x6ff5ff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide
    });
    const fill = new THREE.Mesh(new THREE.CircleGeometry(1, 48), this.brushFillMat);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 64), this.brushRingMat);
    fill.rotation.x = -Math.PI / 2;
    ring.rotation.x = -Math.PI / 2;
    this.brushGroup = new THREE.Group();
    this.brushGroup.add(fill);
    this.brushGroup.add(ring);
    this.brushGroup.renderOrder = 50;
    this.brushGroup.visible = false;
    this.scene.add(this.brushGroup);
  }

  private createGhost(): void {
    this.ghostFillMat = new THREE.MeshBasicMaterial({
      color: 0x3ef0c5,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide
    });
    this.ghostEdgeMat = new THREE.LineBasicMaterial({
      color: 0x3ef0c5,
      transparent: true,
      opacity: 0.95,
      depthTest: false
    });
    this.ghostRingMat = new THREE.MeshBasicMaterial({
      color: 0x3ef0c5,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide
    });
    this.ghostFill = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      this.ghostFillMat
    );
    this.ghostEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      this.ghostEdgeMat
    );
    this.ghostRing = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 48), this.ghostRingMat);
    this.ghostRing.rotation.x = -Math.PI / 2;
    this.ghostGroup = new THREE.Group();
    this.ghostGroup.add(this.ghostFill);
    this.ghostGroup.add(this.ghostEdges);
    this.ghostGroup.add(this.ghostRing);
    this.ghostGroup.renderOrder = 40;
    this.ghostGroup.visible = false;
    this.scene.add(this.ghostGroup);
  }

  private makeGlowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    if (ctx) {
      const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 32);
      g.addColorStop(0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.25, 'rgba(255,230,180,0.55)');
      g.addColorStop(0.65, 'rgba(255,170,90,0.14)');
      g.addColorStop(1, 'rgba(255,150,80,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /* -------------------------------- camera ------------------------------- */

  onGameReset(): void {
    this.clearEntities();
    this.disposeTerrain();
    this.terrainRef = null;
    this.dragBox = null;
    this.ensureTerrain();
    this.fitCamera();
  }

  resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.three.setPixelRatio(this.dpr);
    this.three.setSize(this.w, this.h, false);
    this.overlay.width = Math.floor(this.w * this.dpr);
    this.overlay.height = Math.floor(this.h * this.dpr);
    this.clampCamera();
    this.updateCamera();
  }

  fitCamera(): void {
    const cam = this.game.camera;
    cam.zoom = 1.45;
    cam.yaw = 0;
    cam.pitch = 0.8;
    cam.x = BASE_POS[0].x + 200;
    cam.y = WORLD_H / 2;
    this.clampCamera();
  }

  clampCamera(): void {
    const cam = this.game.camera;
    cam.zoom = clamp(cam.zoom, 0.55, 3.2);
    cam.pitch = clamp(cam.pitch, 0.52, 1.3);
    // камера может смотреть за край карты — это лучше, чем рывок при повороте
    cam.x = clamp(cam.x, 0, WORLD_W);
    cam.y = clamp(cam.y, 0, WORLD_H);
  }

  private updateCamera(): void {
    const cam = this.game.camera;
    cam.pitch = clamp(cam.pitch, 0.52, 1.3);
    const aspect = this.w / Math.max(1, this.h);
    const viewH = BASE_VIEW / cam.zoom;
    const viewW = viewH * aspect;
    const camera = this.camera;
    camera.left = -viewW / 2;
    camera.right = viewW / 2;
    camera.top = viewH / 2;
    camera.bottom = -viewH / 2;
    camera.near = 1;
    camera.far = 4000;
    camera.updateProjectionMatrix();

    const shake = this.game.shake;
    const sx = shake > 0 ? Math.sin(this.game.time * 63 + 1.7) * shake * 0.7 : 0;
    const sz = shake > 0 ? Math.cos(this.game.time * 57 + 0.4) * shake * 0.7 : 0;
    const tx = cam.x + sx;
    const tz = cam.y + sz;
    const horiz = Math.cos(cam.pitch) * CAM_DIST;
    camera.position.set(
      tx + Math.sin(cam.yaw) * horiz,
      Math.sin(cam.pitch) * CAM_DIST,
      tz + Math.cos(cam.yaw) * horiz
    );
    camera.lookAt(tx, 0, tz);
    camera.updateMatrixWorld();
  }

  screenToWorld(sx: number, sy: number): { x: number; y: number } {
    this.updateCamera();
    this.pointerNdc.set((sx / this.w) * 2 - 1, -(sy / this.h) * 2 + 1);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    if (this.terrainMesh) {
      const hits = this.raycaster.intersectObject(this.terrainMesh, false);
      if (hits.length > 0) {
        return { x: hits[0].point.x, y: hits[0].point.z };
      }
    }
    const target = this.planeHit.set(0, 0, 0);
    const hit = this.raycaster.ray.intersectPlane(this.groundPlane, target);
    if (hit) return { x: hit.x, y: hit.z };
    return { x: this.game.camera.x, y: this.game.camera.y };
  }

  worldToScreen(wx: number, wy: number): { x: number; y: number } {
    this.updateCamera();
    const h = this.game.terrain.heightAt(wx, wy) * HSCALE;
    const p = this.projectPoint(wx, wy, h);
    return { x: p.x, y: p.y };
  }

  private projectPoint(wx: number, wy: number, y: number): { x: number; y: number; z: number } {
    this.projectVec.set(wx, y, wy).project(this.camera);
    return {
      x: (this.projectVec.x * 0.5 + 0.5) * this.w,
      y: (-this.projectVec.y * 0.5 + 0.5) * this.h,
      z: this.projectVec.z
    };
  }

  /* ------------------------------- terrain ------------------------------- */

  private ensureTerrain(): void {
    const t = this.game.terrain;
    if (this.terrainRef === t && this.terrainMesh) return;
    this.disposeTerrain();
    this.terrainRef = t;

    const geo = new THREE.BufferGeometry();
    this.terrainPositions = new Float32Array(VW * VH * 3);
    this.terrainColors = new Float32Array(VW * VH * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(this.terrainPositions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.terrainColors, 3));

    const indices = new Uint32Array(GRID_W * GRID_H * 6);
    let k = 0;
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        const a = y * VW + x;
        const b = a + 1;
        const c = a + VW;
        const d = c + 1;
        indices[k++] = a;
        indices[k++] = c;
        indices[k++] = b;
        indices[k++] = b;
        indices[k++] = c;
        indices[k++] = d;
      }
    }
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    geo.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(WORLD_W / 2, 0, WORLD_H / 2),
      2200
    );

    this.terrainGeo = geo;
    const mesh = new THREE.Mesh(geo, this.terrainMat);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.terrainMesh = mesh;
    this.scene.add(mesh);

    const zgeo = new THREE.BufferGeometry();
    this.zeroPositions = new Float32Array(GRID_W * GRID_H * 3);
    this.zeroColors = new Float32Array(GRID_W * GRID_H * 3);
    zgeo.setAttribute('position', new THREE.BufferAttribute(this.zeroPositions, 3));
    zgeo.setAttribute('color', new THREE.BufferAttribute(this.zeroColors, 3));
    zgeo.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(WORLD_W / 2, 0, WORLD_H / 2),
      2200
    );
    this.zeroGeo = zgeo;
    const points = new THREE.Points(zgeo, this.zeroMat);
    points.frustumCulled = false;
    points.renderOrder = 2;
    this.zeroPoints = points;
    this.scene.add(points);

    const bgeo = new THREE.BufferGeometry();
    bgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
    const line = new THREE.Line(
      bgeo,
      new THREE.LineBasicMaterial({
        color: 0x5cf5d2,
        transparent: true,
        opacity: 0.3,
        depthWrite: false
      })
    );
    this.boundary = line;
    this.scene.add(line);

    const cgeo = new THREE.BufferGeometry();
    this.crackPositions = new Float32Array(9000 * 9);
    cgeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.crackPositions, 3)
    );
    cgeo.setDrawRange(0, 0);
    this.crackGeo = cgeo;
    const cracks = new THREE.Mesh(
      cgeo,
      new THREE.MeshBasicMaterial({
        color: 0x0d120f,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    cracks.frustumCulled = false;
    cracks.renderOrder = 3;
    this.crackMesh = cracks;
    this.scene.add(cracks);
    this.lastCrackVisual = -1;

    this.updateTerrainMesh();
  }

  private disposeTerrain(): void {
    if (this.terrainMesh) {
      this.scene.remove(this.terrainMesh);
      this.terrainMesh.geometry.dispose();
      this.terrainMesh = null;
    }
    this.terrainGeo = null;
    this.terrainPositions = null;
    this.terrainColors = null;

    if (this.zeroPoints) {
      this.scene.remove(this.zeroPoints);
      this.zeroPoints.geometry.dispose();
      this.zeroPoints = null;
    }
    this.zeroGeo = null;
    this.zeroPositions = null;
    this.zeroColors = null;

    if (this.boundary) {
      this.scene.remove(this.boundary);
      this.boundary.geometry.dispose();
      (this.boundary.material as THREE.Material).dispose();
      this.boundary = null;
    }
    if (this.skirt) {
      this.scene.remove(this.skirt);
      this.skirt.geometry.dispose();
      this.skirt = null;
    }
    if (this.crackMesh) {
      this.scene.remove(this.crackMesh);
      this.crackMesh.geometry.dispose();
      (this.crackMesh.material as THREE.Material).dispose();
      this.crackMesh = null;
    }
    this.crackGeo = null;
    this.crackPositions = null;
  }

  private updateTerrainMesh(): void {
    const t = this.game.terrain;
    const pos = this.terrainPositions;
    const col = this.terrainColors;
    if (!pos || !col || !this.terrainGeo) return;

    for (let j = 0; j < VH; j++) {
      for (let i = 0; i < VW; i++) {
        let sum = 0;
        let n = 0;
        for (let dy = -1; dy <= 0; dy++) {
          for (let dx = -1; dx <= 0; dx++) {
            const cx = i + dx;
            const cy = j + dy;
            if (cx >= 0 && cy >= 0 && cx < GRID_W && cy < GRID_H) {
              sum += t.get(cx, cy);
              n++;
            }
          }
        }
        const h = n > 0 ? sum / n : 0;
        this.vertexHeights[j * VW + i] = h;
        const p = (j * VW + i) * 3;
        pos[p] = i * CELL;
        pos[p + 1] = h * HSCALE;
        pos[p + 2] = j * CELL;
      }
    }

    const half = GRID_W / 2;
    for (let j = 0; j < VH; j++) {
      for (let i = 0; i < VW; i++) {
        const idx = j * VW + i;
        const h = this.vertexHeights[idx];
        const hq = Math.round(h * 2) / 2;
        let r: number;
        let g: number;
        let b: number;
        if (hq <= 0) {
          const u = clamp((hq + 2.2) / 2.2, 0, 1);
          r = lerp(12, 48, u);
          g = lerp(20, 66, u);
          b = lerp(27, 66, u);
        } else {
          const u = clamp(hq / 2.2, 0, 1);
          r = lerp(48, 170, u);
          g = lerp(66, 166, u);
          b = lerp(66, 133, u);
        }

        const rightHalf = i > half;
        const tint = rightHalf ? [1.1, 0.93, 0.86] : [0.9, 1.03, 1.05];
        r *= tint[0];
        g *= tint[1];
        b *= tint[2];

        let zeroN = 0;
        let cellN = 0;
        for (let dy = -1; dy <= 0; dy++) {
          for (let dx = -1; dx <= 0; dx++) {
            const cx = i + dx;
            const cy = j + dy;
            if (cx < 0 || cy < 0 || cx >= GRID_W || cy >= GRID_H) continue;
            cellN++;
            if (t.zero[cy * GRID_W + cx]) zeroN++;
          }
        }
        const zf = cellN > 0 ? zeroN / cellN : 0;
        if (zf > 0) {
          const zc = this.teamRgb[rightHalf ? 1 : 0];
          r = lerp(r, zc[0], zf * 0.26);
          g = lerp(g, zc[1], zf * 0.26);
          b = lerp(b, zc[2], zf * 0.26);
        }

        col[idx * 3] = this.srgbLut[clamp(Math.round(r), 0, 255)];
        col[idx * 3 + 1] = this.srgbLut[clamp(Math.round(g), 0, 255)];
        col[idx * 3 + 2] = this.srgbLut[clamp(Math.round(b), 0, 255)];
      }
    }

    this.terrainGeo.attributes.position.needsUpdate = true;
    this.terrainGeo.attributes.color.needsUpdate = true;
    this.terrainGeo.computeVertexNormals();

    this.updateZeroPoints(t);
    this.updateBoundary(t);
    this.updateSkirt();
    this.paintMinimap(t);
  }

  private updateZeroPoints(t: Game['terrain']): void {
    const pos = this.zeroPositions;
    const col = this.zeroColors;
    if (!pos || !col || !this.zeroGeo) return;

    let n = 0;
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        const i = y * GRID_W + x;
        if (!t.zero[i]) continue;
        const h = t.get(x, y);
        pos[n * 3] = (x + 0.5) * CELL;
        pos[n * 3 + 1] = h * HSCALE + 1.6;
        pos[n * 3 + 2] = (y + 0.5) * CELL;
        const c = this.teamLinear[x < GRID_W / 2 ? 0 : 1];
        col[n * 3] = c.r;
        col[n * 3 + 1] = c.g;
        col[n * 3 + 2] = c.b;
        n++;
      }
    }
    this.zeroGeo.setDrawRange(0, n);
    this.zeroGeo.attributes.position.needsUpdate = true;
    this.zeroGeo.attributes.color.needsUpdate = true;
  }

  private updateBoundary(t: Game['terrain']): void {
    if (!this.boundary) return;
    const step = 8;
    const pts: number[] = [];
    for (let z = 0; z <= WORLD_H; z += step) {
      const h = t.heightAt(MID_X - 4, z);
      pts.push(MID_X, h * HSCALE + 4, z);
    }
    const geo = this.boundary.geometry;
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  }

  private updateSkirt(): void {
    if (this.skirt) {
      this.scene.remove(this.skirt);
      this.skirt.geometry.dispose();
      this.skirt = null;
    }
    const verts: number[] = [];
    const edgeHeight = (i: number, j: number): number => {
      return this.vertexHeights[j * VW + i] * HSCALE;
    };
    const pushQuad = (
      ax: number,
      az: number,
      bx: number,
      bz: number,
      ay: number,
      by: number
    ): void => {
      verts.push(ax, ay, az, bx, by, bz, ax, SKIRT_BOTTOM, az);
      verts.push(bx, by, bz, bx, SKIRT_BOTTOM, bz, ax, SKIRT_BOTTOM, az);
    };

    for (let i = 0; i < GRID_W; i++) {
      pushQuad(
        i * CELL,
        0,
        (i + 1) * CELL,
        0,
        edgeHeight(i, 0),
        edgeHeight(i + 1, 0)
      );
      pushQuad(
        i * CELL,
        WORLD_H,
        (i + 1) * CELL,
        WORLD_H,
        edgeHeight(i, GRID_H),
        edgeHeight(i + 1, GRID_H)
      );
    }
    for (let j = 0; j < GRID_H; j++) {
      pushQuad(
        0,
        j * CELL,
        0,
        (j + 1) * CELL,
        edgeHeight(0, j),
        edgeHeight(0, j + 1)
      );
      pushQuad(
        WORLD_W,
        j * CELL,
        WORLD_W,
        (j + 1) * CELL,
        edgeHeight(GRID_W, j),
        edgeHeight(GRID_W, j + 1)
      );
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, this.skirtMat);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.skirt = mesh;
    this.scene.add(mesh);
  }

  private paintMinimap(t: Game['terrain']): void {
    const data = this.miniImage.data;
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        const h = t.get(x, y);
        const zero = t.zero[y * GRID_W + x] === 1;
        let r: number;
        let g: number;
        let b: number;
        if (h <= 0) {
          const u = clamp((h + 2.2) / 2.2, 0, 1);
          r = lerp(9, 36, u);
          g = lerp(15, 48, u);
          b = lerp(21, 48, u);
        } else {
          const u = clamp(h / 2.2, 0, 1);
          r = lerp(36, 126, u);
          g = lerp(48, 124, u);
          b = lerp(48, 103, u);
        }
        if (zero) {
          const zc = this.teamRgb[x < GRID_W / 2 ? 0 : 1];
          r = lerp(r, zc[0], 0.6);
          g = lerp(g, zc[1], 0.6);
          b = lerp(b, zc[2], 0.6);
        }
        const i = (y * GRID_W + x) * 4;
        data[i] = clamp(Math.round(r), 0, 255);
        data[i + 1] = clamp(Math.round(g), 0, 255);
        data[i + 2] = clamp(Math.round(b), 0, 255);
        data[i + 3] = 255;
      }
    }
    this.miniCtx.putImageData(this.miniImage, 0, 0);
  }

  /* --------------------------------- draw -------------------------------- */

  draw(): void {
    this.ensureTerrain();
    if (this.game.terrain.takeDirty()) this.updateTerrainMesh();

    this.syncBuildings();
    this.syncUnits();
    this.syncProjectiles();
    this.syncParticles();
    this.syncMarkers();
    this.syncPaintMarks();
    this.syncMeteors();
    this.updateCrackVisual();
    this.syncWorkAreas();
    this.updateBrush();
    this.updateGhost();
    this.updateCamera();
    this.three.render(this.scene, this.camera);
    this.drawOverlay();
  }

  /* ------------------------------- buildings ----------------------------- */

  private syncBuildings(): void {
    const seen = new Set<number>();
    for (const b of this.game.buildings) {
      if (b.dead) continue;
      seen.add(b.id);
      let vis = this.buildingVisuals.get(b.id);
      if (!vis) {
        vis = this.createBuildingVisual(b);
        this.buildingVisuals.set(b.id, vis);
        this.scene.add(vis.group);
      }
      this.updateBuildingVisual(vis, b);
    }
    for (const [id, vis] of this.buildingVisuals) {
      if (!seen.has(id)) {
        this.removeObject(vis.group);
        this.buildingVisuals.delete(id);
      }
    }
  }

  private createBuildingVisual(b: Building): BuildingVisual {
    const group = new THREE.Group();
    const body = new THREE.Group();
    group.add(body);
    const teamMat = this.teamMats[b.owner];
    const teamDarkMat = this.teamDarkMats[b.owner];
    const ringMat = this.teamRingMats[b.owner];
    const glowMat = this.glowMats[b.owner];
    const hs = b.size / 2;

    const padMat = new THREE.MeshStandardMaterial({
      color: 0x182a2c,
      roughness: 0.9,
      metalness: 0.2
    });
    const foundation = new THREE.Mesh(
      b.kind === 'base'
        ? new THREE.CylinderGeometry(hs + 5, hs + 6, 5, 8)
        : new THREE.BoxGeometry(b.size + 8, 5, b.size + 8),
      padMat
    );
    foundation.position.y = 2.5;
    foundation.receiveShadow = true;
    foundation.castShadow = true;
    group.add(foundation);

    const padRing = new THREE.Mesh(
      new THREE.TorusGeometry(hs + 4.2, 0.8, 5, 48),
      ringMat
    );
    padRing.rotation.x = -Math.PI / 2;
    padRing.position.y = 5.5;
    group.add(padRing);

    if (b.kind === 'factory') {
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(b.size + 10, 1.2, b.size + 10)),
        new THREE.LineBasicMaterial({
          color: new THREE.Color(TEAMS[b.owner].color),
          transparent: true,
          opacity: 0.4
        })
      );
      edges.position.y = 5.4;
      group.add(edges);

      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const post = new THREE.Mesh(
            new THREE.CylinderGeometry(1.5, 2.1, 7, 5),
            teamMat
          );
          post.position.set(sx * (hs + 1.5), 5, sz * (hs + 1.5));
          post.castShadow = true;
          group.add(post);
        }
      }
    }

    if (b.kind === 'base') {
      const lower = new THREE.Mesh(new THREE.CylinderGeometry(hs * 0.86, hs * 0.94, 9, 6), this.hullMat);
      lower.position.y = 7;
      lower.castShadow = true;
      lower.receiveShadow = true;
      body.add(lower);

      const upper = new THREE.Mesh(new THREE.CylinderGeometry(hs * 0.64, hs * 0.74, 12, 6), teamDarkMat);
      upper.position.y = 16;
      upper.castShadow = true;
      upper.receiveShadow = true;
      body.add(upper);

      const core = new THREE.Mesh(new THREE.CylinderGeometry(hs * 0.22, hs * 0.28, 5, 6), teamMat);
      core.position.y = 23;
      body.add(core);

      for (let i = 0; i < 3; i++) {
        const a = (Math.PI * 2 * i) / 3 - Math.PI / 2;
        const px = Math.cos(a) * hs * 0.7;
        const pz = Math.sin(a) * hs * 0.7;
        const tower = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.2, 26, 6), this.hullMat);
        tower.position.set(px, 17, pz);
        tower.castShadow = true;
        body.add(tower);
        const cap = new THREE.Mesh(new THREE.SphereGeometry(3.2, 8, 8), teamMat);
        cap.position.set(px, 31, pz);
        body.add(cap);
      }

      const halo = new THREE.Mesh(new THREE.TorusGeometry(hs + 2.5, 1, 6, 48), ringMat);
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 6.3;
      body.add(halo);

      const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 18, 5), glowMat);
      antenna.position.y = 36;
      body.add(antenna);

    } else {
      const main = new THREE.Mesh(new THREE.BoxGeometry(b.size * 0.88, 15, b.size * 0.82), this.hullMat);
      main.position.y = 10;
      main.castShadow = true;
      main.receiveShadow = true;
      body.add(main);

      const roof = new THREE.Mesh(new THREE.BoxGeometry(b.size * 0.64, 6, b.size * 0.6), teamDarkMat);
      roof.position.y = 20;
      roof.castShadow = true;
      body.add(roof);

      const chimney = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 5.2, 18, 8), this.hullMat);
      chimney.position.set(-hs * 0.42, 26, -hs * 0.34);
      chimney.castShadow = true;
      body.add(chimney);

      const chimneyTop = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 4.8, 2, 8), teamMat);
      chimneyTop.position.set(-hs * 0.42, 35.5, -hs * 0.34);
      body.add(chimneyTop);

      const door = new THREE.Mesh(
        new THREE.BoxGeometry(b.size * 0.32, 8, 1.2),
        ringMat
      );
      door.position.set(0, 7, hs * 0.82);
      body.add(door);

      for (let i = 0; i < 3; i++) {
        const vent = new THREE.Mesh(
          new THREE.BoxGeometry(b.size * 0.24, 1.6, 1),
          ringMat
        );
        vent.position.set(-hs * 0.25, 12 + i * 4, hs * 0.83);
        body.add(vent);
      }

      const halo = new THREE.Mesh(new THREE.TorusGeometry(hs + 2.5, 0.9, 6, 40), ringMat);
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 6.3;
      body.add(halo);

    }

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(hs + 7, hs + 8.5, 48),
      this.selectMat
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.6;
    ring.visible = false;
    group.add(ring);

    return { group, body, ring };
  }

  private updateBuildingVisual(vis: BuildingVisual, b: Building): void {
    const h = this.game.terrain.heightAt(b.x, b.y) * HSCALE;
    vis.group.position.set(b.x, h + 0.2, b.y);
    const progress = b.progress >= 1 ? 1 : Math.max(0.12, b.progress);
    vis.body.scale.y = progress;
    vis.ring.visible = this.game.selectedBuildingId === b.id;
    if (vis.ring.visible) {
      const pulse = 1 + Math.sin(this.game.time * 2.5) * 0.03;
      vis.ring.scale.set(pulse, pulse, pulse);
    }
  }

  /* --------------------------------- units ------------------------------- */

  private syncUnits(): void {
    const seen = new Set<number>();
    for (const u of this.game.units) {
      if (u.dead) continue;
      seen.add(u.id);
      let vis = this.unitVisuals.get(u.id);
      if (!vis) {
        vis = this.createUnitVisual(u);
        this.unitVisuals.set(u.id, vis);
        this.scene.add(vis.group);
      }
      this.updateUnitVisual(vis, u);
    }
    for (const [id, vis] of this.unitVisuals) {
      if (!seen.has(id)) {
        this.removeObject(vis.group);
        this.unitVisuals.delete(id);
      }
    }
  }

  private createUnitVisual(u: Unit): UnitVisual {
    const group = new THREE.Group();
    const teamMat = this.teamMats[u.owner];
    const teamDarkMat = this.teamDarkMats[u.owner];
    const ringMat = this.teamRingMats[u.owner];
    const typeMat = this.typeMats.get(u.kind) ?? this.hullMat;
    const r = u.radius;

    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(r + 1.2, r + 1.8, 2.2, 8),
      teamDarkMat
    );
    base.position.y = 1.1;
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    const baseRing = new THREE.Mesh(
      new THREE.TorusGeometry(r + 1.3, 0.5, 5, 24),
      ringMat
    );
    baseRing.rotation.x = -Math.PI / 2;
    baseRing.position.y = 2.4;
    group.add(baseRing);

    // общее шасси
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(9, 3, 7.4), teamDarkMat);
    chassis.position.y = 3.5;
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    group.add(chassis);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(9.1, 0.45, 7.5), ringMat);
    stripe.position.y = 4.35;
    group.add(stripe);

    if (u.kind === 'digger') {
      for (const z of [-3.9, 3.9]) {
        const track = new THREE.Mesh(new THREE.BoxGeometry(9.6, 2.2, 2.3), this.hullMat);
        track.position.set(0, 2.2, z);
        track.castShadow = true;
        group.add(track);
      }
    } else {
      for (const x of [-2.7, 2.9]) {
        for (const z of [-3.9, 3.9]) {
          const wheel = new THREE.Mesh(
            new THREE.CylinderGeometry(1.8, 1.8, 1.7, 8),
            this.hullMat
          );
          wheel.rotation.x = Math.PI / 2;
          wheel.position.set(x, 2.1, z);
          wheel.castShadow = true;
          group.add(wheel);
        }
      }
    }

    const cab = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.4, 4.8), teamDarkMat);
    cab.position.set(-1.9, 6.1, 0);
    cab.castShadow = true;
    group.add(cab);

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.6, 3.8), this.glassMat);
    windshield.position.set(0.3, 6.6, 0);
    group.add(windshield);

    if (u.kind === 'rocket') {
      const turret = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.8, 1.8, 8), this.hullMat);
      turret.position.set(0.4, 5.6, 0);
      turret.castShadow = true;
      group.add(turret);
      for (const z of [-1.55, 1.55]) {
        const tube = new THREE.Mesh(new THREE.BoxGeometry(7.4, 1.9, 2), typeMat);
        tube.position.set(2.4, 6.7, z);
        tube.castShadow = true;
        group.add(tube);
        const rim = new THREE.Mesh(new THREE.BoxGeometry(0.8, 2.3, 2.4), this.hullMat);
        rim.position.set(6.2, 6.7, z);
        group.add(rim);
      }
      const radar = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 3.2, 5), typeMat);
      radar.position.set(-0.6, 8.9, -2.1);
      group.add(radar);
      const dish = new THREE.Mesh(new THREE.SphereGeometry(0.9, 6, 6), typeMat);
      dish.position.set(-0.6, 10.5, -2.1);
      group.add(dish);
    } else if (u.kind === 'digger') {
      const boom = new THREE.Mesh(new THREE.BoxGeometry(7.6, 1.15, 1.5), this.hullMat);
      boom.position.set(3.5, 5.4, 0);
      boom.rotation.z = -0.22;
      boom.castShadow = true;
      group.add(boom);
      const drill = new THREE.Mesh(new THREE.ConeGeometry(2.5, 6.4, 7), typeMat);
      drill.rotation.z = -Math.PI / 2;
      drill.position.set(7.9, 4.4, 0);
      drill.castShadow = true;
      group.add(drill);
      const chute = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.2, 4.6), typeMat);
      chute.position.set(-3.8, 5.4, 2.6);
      chute.castShadow = true;
      group.add(chute);
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 4.5, 8), typeMat);
      tank.rotation.x = Math.PI / 2;
      tank.position.set(-3.4, 6, -2);
      group.add(tank);
    } else if (u.kind === 'hill') {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(2.2, 3.6, 8.6), typeMat);
      blade.position.set(4.8, 3.4, 0);
      blade.rotation.z = -0.08;
      blade.castShadow = true;
      group.add(blade);
      const edge = new THREE.Mesh(new THREE.BoxGeometry(0.7, 3.8, 8.8), this.hullMat);
      edge.position.set(5.9, 3.1, 0);
      edge.castShadow = true;
      group.add(edge);
      for (const z of [-2, 2]) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.55, 0.8), this.hullMat);
        arm.position.set(1.7, 4.7, z);
        arm.rotation.z = 0.14;
        group.add(arm);
      }
      const hopper = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.8, 6), typeMat);
      hopper.position.set(-3.3, 6.1, 0);
      hopper.castShadow = true;
      group.add(hopper);
      const load = new THREE.Mesh(new THREE.ConeGeometry(2.7, 2.2, 7), typeMat);
      load.position.set(-3.3, 8.3, 0);
      group.add(load);
    } else {
      const drum = new THREE.Mesh(
        new THREE.CylinderGeometry(3.2, 3.2, 8.8, 12),
        typeMat
      );
      drum.rotation.x = Math.PI / 2;
      drum.position.set(4.3, 3.2, 0);
      drum.castShadow = true;
      group.add(drum);
      for (const z of [-3.2, 3.2]) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.7, 1), this.hullMat);
        arm.position.set(3.2, 4.4, z);
        group.add(arm);
      }
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 7.4, 6), this.hullMat);
      bar.rotation.x = Math.PI / 2;
      bar.position.set(-4.2, 4.8, 0);
      group.add(bar);
      const nozzle = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.8, 5.4), typeMat);
      nozzle.position.set(-4.6, 4.2, 0);
      group.add(nozzle);
    }

    for (const z of [-2.6, 2.6]) {
      const light = new THREE.Mesh(new THREE.SphereGeometry(0.45, 5, 5), ringMat);
      light.position.set(4.6, 5.5, z);
      group.add(light);
    }
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 3.4, 4), typeMat);
    antenna.position.set(-3.8, 8, -2.4);
    group.add(antenna);
    const antennaTip = new THREE.Mesh(new THREE.SphereGeometry(0.35, 5, 5), ringMat);
    antennaTip.position.set(-3.8, 9.7, -2.4);
    group.add(antennaTip);

    const lamp = new THREE.Mesh(new THREE.SphereGeometry(1.0, 6, 6), teamMat);
    lamp.position.y = 9.4;
    group.add(lamp);
    group.scale.setScalar(1.5);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(r + 3.5, 0.7, 6, 32), this.selectMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.4;
    ring.visible = false;
    group.add(ring);

    const workMat =
      this.workMats.get(u.kind) ??
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 });
    const workRing = new THREE.Mesh(
      new THREE.TorusGeometry(r + 2.5, 0.65, 6, 32),
      workMat
    );
    workRing.rotation.x = -Math.PI / 2;
    workRing.position.y = 0.5;
    workRing.visible = false;
    group.add(workRing);

    return { group, ring, workRing };
  }

  private updateUnitVisual(vis: UnitVisual, u: Unit): void {
    const h = this.game.terrain.heightAt(u.x, u.y) * HSCALE;
    const bob = Math.sin(this.game.time * 3 + u.bob) * 0.6;
    vis.group.position.set(u.x, h + bob + 0.2, u.y);
    vis.group.rotation.y = -u.facing;
    const selected = this.game.selectedUnits.includes(u.id);
    vis.ring.visible = selected;
    if (selected) {
      const pulse = 1 + Math.sin(this.game.time * 3.5) * 0.06;
      vis.ring.scale.set(pulse, 1, pulse);
    }
    vis.workRing.visible = u.working;
    if (u.working) {
      const pulse = 1 + Math.sin(u.workPulse) * 0.15;
      vis.workRing.scale.set(pulse, 1, pulse);
    }
  }

  /* ----------------------------- projectiles ----------------------------- */

  private syncProjectiles(): void {
    const seen = new Set<number>();
    for (const p of this.game.projectiles) {
      if (p.dead) continue;
      seen.add(p.id);
      let group = this.projectileVisuals.get(p.id);
      if (!group) {
        group = new THREE.Group();
        const core = new THREE.Mesh(this.projectileCoreGeo, this.projectileCoreMat);
        group.add(core);
        const sprite = new THREE.Sprite(this.projectileSpriteMat);
        sprite.scale.set(17, 17, 1);
        group.add(sprite);
        this.projectileVisuals.set(p.id, group);
        this.scene.add(group);
      }
      const h = this.game.terrain.heightAt(p.x, p.y) * HSCALE;
      group.position.set(p.x, h + 7, p.y);
    }
    for (const [id, group] of this.projectileVisuals) {
      if (!seen.has(id)) {
        this.removeObject(group);
        this.projectileVisuals.delete(id);
      }
    }
  }

  /* ------------------------------ particles ------------------------------ */

  private syncParticles(): void {
    const particles = this.game.particles;
    const count = Math.min(particles.length, this.particleCapacity);
    for (let i = 0; i < count; i++) {
      const p = particles[i];
      const h = this.game.terrain.heightAt(p.x, p.y) * HSCALE;
      const life = clamp(p.life / p.maxLife, 0, 1);
      this.particlePos[i * 3] = p.x;
      this.particlePos[i * 3 + 1] = h + 2 + (1 - life) * 14;
      this.particlePos[i * 3 + 2] = p.y;

      let c = this.colorCache.get(p.color);
      if (!c) {
        c = new THREE.Color(p.color);
        this.colorCache.set(p.color, c);
      }
      this.particleCol[i * 3] = c.r * life;
      this.particleCol[i * 3 + 1] = c.g * life;
      this.particleCol[i * 3 + 2] = c.b * life;
    }
    this.particleGeo.setDrawRange(0, count);
    this.particleGeo.attributes.position.needsUpdate = true;
    this.particleGeo.attributes.color.needsUpdate = true;
  }

  /* -------------------------------- markers ------------------------------ */

  private syncMarkers(): void {
    const markers = this.game.markers;
    const active = new Set(markers);
    for (const m of markers) {
      if (!this.markerVisuals.has(m)) {
        const mat = this.markMatBase.clone();
        mat.color.set(m.color);
        const mesh = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 40), mat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.renderOrder = 5;
        this.markerVisuals.set(m, mesh);
        this.scene.add(mesh);
      }
      const mesh = this.markerVisuals.get(m)!;
      const t = 1 - m.life / m.maxLife;
      const h = this.game.terrain.heightAt(m.x, m.y) * HSCALE;
      const radius = 6 + t * 18;
      mesh.position.set(m.x, h + 1.3, m.y);
      mesh.scale.set(radius, radius, radius);
      (mesh.material as THREE.MeshBasicMaterial).opacity = 1 - t;
    }
    for (const [m, mesh] of this.markerVisuals) {
      if (!active.has(m)) {
        this.removeObject(mesh);
        (mesh.material as THREE.Material).dispose();
        this.markerVisuals.delete(m);
      }
    }
  }

  /* ------------------------------ env visuals ---------------------------- */

  private updateCrackVisual(): void {
    if (this.game.time - this.lastCrackVisual < 0.12) return;
    this.lastCrackVisual = this.game.time;
    const pos = this.crackPositions;
    const geo = this.crackGeo;
    if (!pos || !geo) return;
    const t = this.game.terrain;
    const max = pos.length / 9;
    let n = 0;

    const putTri = (
      cx: number,
      cy: number,
      a: number,
      len: number,
      wid: number
    ): boolean => {
      if (n >= max) return false;
      const pts: Array<[number, number]> = [
        [cx + Math.cos(a) * len, cy + Math.sin(a) * len],
        [cx + Math.cos(a + 2.35) * wid, cy + Math.sin(a + 2.35) * wid],
        [cx + Math.cos(a - 2.35) * wid, cy + Math.sin(a - 2.35) * wid]
      ];
      for (let k = 0; k < 3; k++) {
        const [px, py] = pts[k];
        const b = n * 9 + k * 3;
        pos[b] = px;
        pos[b + 1] = t.heightAt(px, py) * HSCALE + 1.4;
        pos[b + 2] = py;
      }
      n++;
      return true;
    };

    for (let y = 0; y < GRID_H && n < max; y++) {
      for (let x = 0; x < GRID_W && n < max; x++) {
        const c = t.crack[y * GRID_W + x];
        if (c < 0.03) continue;
        const cx = (x + 0.5) * CELL;
        const cy = (y + 0.5) * CELL;
        const seed = ((x * 73856093) ^ (y * 19349663)) >>> 0;
        const a = (seed % 6283) / 1000;
        const deep = t.isDeepCrack(x, y);
        const len = deep ? 2.8 + c * 4 : 1.5 + c * 2.2;
        const wid = deep ? 1.6 + c * 2 : 1 + c * 1.2;
        putTri(cx, cy, a, len, wid);
        if (deep && c > 0.65 && (seed & 1) === 0) {
          putTri(
            cx + Math.cos(a + 2.6) * 2.4,
            cy + Math.sin(a + 2.6) * 2.4,
            a + 1.7,
            len * 0.55,
            wid * 0.55
          );
        }
      }
    }

    geo.setDrawRange(0, n * 3);
    geo.attributes.position.needsUpdate = true;
  }

  private syncMeteors(): void {
    const seen = new Set<number>();
    for (const m of this.game.meteors) {
      seen.add(m.id);
      let group = this.meteorVisuals.get(m.id);
      if (!group) {
        group = new THREE.Group();
        const core = new THREE.Mesh(this.meteorGeo, this.meteorMat);
        core.scale.set(10, 10, 10);
        group.add(core);
        const glow = new THREE.Sprite(this.projectileSpriteMat);
        glow.scale.set(62, 62, 1);
        group.add(glow);
        const trail = new THREE.Sprite(this.projectileSpriteMat);
        trail.scale.set(20, 110, 1);
        trail.position.y = 55;
        group.add(trail);
        this.meteorVisuals.set(m.id, group);
        this.scene.add(group);
      }
      const p = clamp(
        (this.game.time - m.startAt) / Math.max(0.01, m.impactAt - m.startAt),
        0,
        1
      );
      const drop = 480 * (1 - p) * (1 - p);
      group.position.set(m.x, 12 + drop, m.y);
      const scale = 0.8 + p * 0.6;
      group.scale.set(scale, scale, scale);
    }
    for (const [id, group] of this.meteorVisuals) {
      if (!seen.has(id)) {
        this.removeObject(group);
        this.meteorVisuals.delete(id);
      }
    }
  }

  /* ------------------------------ paint marks ---------------------------- */

  private syncPaintMarks(): void {
    const seen = new Set<number>();
    for (const m of this.game.paintMarks) {
      seen.add(m.id);
      let vis = this.paintVisuals.get(m.id);
      if (!vis) {
        const mat = new THREE.MeshBasicMaterial({
          color: new THREE.Color(m.color),
          transparent: true,
          opacity: 0.22,
          depthWrite: false,
          depthTest: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending
        });
        const mesh = new THREE.Mesh(new THREE.CircleGeometry(1, 48), mat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.renderOrder = 4;
        vis = { mesh, mat };
        this.paintVisuals.set(m.id, vis);
        this.scene.add(mesh);
      }
      const t = clamp(m.life / m.maxLife, 0, 1);
      const h = this.game.terrain.heightAt(m.x, m.y) * HSCALE;
      vis.mesh.position.set(m.x, h + 0.6, m.y);
      vis.mesh.scale.set(m.radius, m.radius, 1);
      vis.mat.color.set(m.color);
      vis.mat.opacity = 0.16 * t;
    }
    for (const [id, vis] of this.paintVisuals) {
      if (!seen.has(id)) {
        this.scene.remove(vis.mesh);
        vis.mesh.geometry.dispose();
        vis.mat.dispose();
        this.paintVisuals.delete(id);
      }
    }
  }

  private syncWorkAreas(): void {
    const seen = new Set<number>();
    for (const u of this.game.units) {
      if (u.dead || u.order?.type !== 'work') continue;
      const work = UNITS[u.kind].work;
      if (!work) continue;
      seen.add(u.id);
      let vis = this.workAreaVisuals.get(u.id);
      if (!vis) {
        vis = this.createWorkAreaVisual(u.owner);
        this.workAreaVisuals.set(u.id, vis);
        this.scene.add(vis.group);
      }
      const order = u.order;
      const h = this.game.terrain.heightAt(order.x, order.y) * HSCALE;
      const pulse = 0.6 + 0.4 * Math.sin(this.game.time * 3 + u.id);
      const active = u.working;
      vis.group.position.set(order.x, h + 1.7, order.y);
      vis.group.scale.set(work.radius, 1, work.radius);
      vis.targetRing.position.y = work.target * HSCALE - (h + 1.7) + 0.8;
      for (const mat of vis.mats) {
        if (mat === vis.disc.material) mat.opacity = (active ? 0.18 : 0.07) * pulse;
        else if (mat === vis.targetRing.material) mat.opacity = active ? 0.42 : 0.18;
        else mat.opacity = active ? 0.72 * pulse : 0.25;
      }
    }
    for (const [id, vis] of this.workAreaVisuals) {
      if (!seen.has(id)) {
        this.removeObject(vis.group);
        for (const m of vis.mats) m.dispose();
        this.workAreaVisuals.delete(id);
      }
    }
  }

  private createWorkAreaVisual(owner: 0 | 1): WorkAreaVisual {
    const color = new THREE.Color(TEAMS[owner].color);
    const discMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });
    const targetMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide
    });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(1, 48), discMat);
    disc.rotation.x = -Math.PI / 2;
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 48), ringMat);
    ring.rotation.x = -Math.PI / 2;
    const targetRing = new THREE.Mesh(new THREE.RingGeometry(0.74, 0.81, 40), targetMat);
    targetRing.rotation.x = -Math.PI / 2;
    const group = new THREE.Group();
    group.add(disc);
    group.add(ring);
    group.add(targetRing);
    group.renderOrder = 25;
    return { group, disc, ring, targetRing, mats: [discMat, ringMat, targetMat] };
  }

  /* ----------------------------- brush & ghost --------------------------- */

  private updateBrush(): void {
    const game = this.game;
    const tool = game.activeTool;
    if (!tool || !game.mouse.over || game.placement) {
      this.brushGroup.visible = false;
      return;
    }
    const def = TOOLS[tool];
    const ok = game.canUseToolAt(tool, game.mouse.wx, game.mouse.wy).ok;
    const b = game.brush;
    const active = b != null && b.tool === tool;
    const charge = active ? b.charge : 0;
    const paused = active && b.paused;
    const h = game.terrain.heightAt(game.mouse.wx, game.mouse.wy) * HSCALE;
    this.brushGroup.visible = true;
    this.brushGroup.position.set(game.mouse.wx, h + 1.5, game.mouse.wy);
    this.brushGroup.scale.set(def.radius, 1, def.radius);
    const color = !ok ? '#ff5f45' : paused ? '#ffb35a' : def.color;
    this.brushFillMat.color.set(color);
    this.brushRingMat.color.set(color);
    this.brushFillMat.opacity = !ok ? 0.12 : 0.05 + charge * 0.12;
    this.brushRingMat.opacity = !ok ? 0.9 : 0.45 + charge * 0.45;
  }

  private updateGhost(): void {
    const pl = this.game.placement;
    if (!pl) {
      this.ghostGroup.visible = false;
      return;
    }
    const size =
      pl.kind === 'base' ? BUILDINGS.base.size : BUILDINGS.factory.size;
    const h = this.game.terrain.heightAt(pl.x, pl.y) * HSCALE;
    this.ghostGroup.visible = true;
    this.ghostGroup.position.set(pl.x, h + 5, pl.y);
    this.ghostFill.scale.set(size, 10, size);
    this.ghostEdges.scale.set(size, 10, size);
    this.ghostRing.scale.set(size * 0.6, size * 0.6, 1);
    this.ghostRing.position.set(0, -4.7, 0);
    const quality = this.game.foundationQuality(pl.kind, pl.x, pl.y);
    const color = !pl.valid ? '#ff5f45' : quality.stable ? '#3ef0c5' : '#ffc857';
    this.ghostFillMat.color.set(color);
    this.ghostEdgeMat.color.set(color);
    this.ghostRingMat.color.set(color);
  }

  /* -------------------------------- overlay ------------------------------ */

  private drawOverlay(): void {
    const ctx = this.overlayCtx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);

    const game = this.game;

    for (const u of game.units) {
      if (u.dead) continue;
      const selected = game.selectedUnits.includes(u.id);
      if (!selected && u.hp >= u.maxHp - 0.5) continue;
      const h = game.terrain.heightAt(u.x, u.y) * HSCALE;
      const p = this.projectPoint(u.x, u.y, h + 27);
      if (p.x < -50 || p.y < -50 || p.x > this.w + 50 || p.y > this.h + 50) continue;
      this.drawBar(
        p.x,
        p.y,
        26,
        u.hp / u.maxHp,
        TEAMS[u.owner].color,
        4
      );
    }

    for (const b of game.buildings) {
      if (b.dead) continue;
      const selected = game.selectedBuildingId === b.id;
      if (!selected && b.hp >= b.maxHp - 0.5 && b.progress >= 1 && b.stress <= 0.5) {
        continue;
      }
      const h = game.terrain.heightAt(b.x, b.y) * HSCALE;
      const p = this.projectPoint(b.x, b.y, h + (b.kind === 'base' ? 52 : 45));
      if (p.x < -80 || p.y < -80 || p.x > this.w + 80 || p.y > this.h + 80) continue;
      this.drawBar(p.x, p.y, 52, b.hp / b.maxHp, TEAMS[b.owner].color, 5);
      if (b.progress < 1) {
        this.drawBar(p.x, p.y + 7, 52, b.progress, '#ffd27a', 3);
      }
      if (b.stress > 0.5) {
        this.drawLabel(p.x, p.y - 25, `⚠ −${b.stress.toFixed(0)} HP/с`, '#ff9a6b');
      }
    }

    for (const m of game.meteors) {
      const h = game.terrain.heightAt(m.x, m.y) * HSCALE;
      const p = this.projectPoint(m.x, m.y, h + 2);
      if (p.x < -80 || p.y < -80 || p.x > this.w + 80 || p.y > this.h + 80) continue;
      const prog = clamp(
        (game.time - m.startAt) / Math.max(0.01, m.impactAt - m.startAt),
        0,
        1
      );
      ctx.strokeStyle = 'rgba(255,150,80,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 12 + prog * 22, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,210,140,0.45)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 18 + prog * 26, 0, Math.PI * 2);
      ctx.stroke();
      this.drawLabel(p.x, p.y - 30, 'МЕТЕОРИТ', '#ffb35a');
    }

    if (this.dragBox) {
      const b = this.dragBox;
      const x = Math.min(b.x0, b.x1);
      const y = Math.min(b.y0, b.y1);
      const w = Math.abs(b.x1 - b.x0);
      const h = Math.abs(b.y1 - b.y0);
      ctx.fillStyle = 'rgba(62,240,197,0.07)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = 'rgba(120,255,220,0.75)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
    }

    if (game.mouse.over && !game.placement) {
      const tool = game.activeTool;
      const worker = game.getSelectedUnits().find((u) => u.kind !== 'rocket');
      const steep = game.isSteepAt(game.mouse.wx, game.mouse.wy);
      const anySelected = game.selectedUnits.length > 0;
      if (tool || worker || (steep && anySelected)) {
        const h = game.terrain.heightAt(game.mouse.wx, game.mouse.wy);
        const zero = game.terrain.zeroWorldCell(game.mouse.wx, game.mouse.wy);
        let text = zero ? 'ЗЕРОСЛОЙ' : `H ${h >= 0 ? '+' : ''}${h.toFixed(2)}`;
        let color = zero ? '#3ef0c5' : '#a9c2bc';
        if (steep && !tool) {
          text = 'КРУТОЙ СКЛОН · юниты не проедут';
          color = '#ff8a68';
        }
        if (tool) {
          const def = TOOLS[tool];
          const check = game.canUseToolAt(tool, game.mouse.wx, game.mouse.wy);
          if (tool === 'erase') {
            text = 'ЛАСТИК · ЛКМ отменить работу юнитов';
          } else {
            text = `${def.name.toUpperCase()} · ЛКМ рисовать · ${def.costPerSecond} E/с · ${text}`;
            const b = game.brush;
            if (b && b.tool === tool) {
              text = b.paused
                ? `${def.name.toUpperCase()} · ПАУЗА · не хватает энергии`
                : `${def.name.toUpperCase()} · ×${(0.55 + 1.65 * b.charge).toFixed(1)} · ${text.split(' · ').slice(1).join(' · ')}`;
            }
          }
          if (!check.ok) {
            text = check.reason;
            color = '#ff8a68';
          } else {
            color = def.color;
          }
        }
        this.drawLabel(game.mouse.sx + 16, game.mouse.sy - 28, text, color);
      }
    }
  }

  private drawBar(
    x: number,
    y: number,
    w: number,
    frac: number,
    color: string,
    h: number
  ): void {
    const ctx = this.overlayCtx;
    const f = clamp(frac, 0, 1);
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(x - w / 2, y - h / 2, w, h);
    ctx.fillStyle = f > 0.45 ? color : '#ff7a52';
    ctx.fillRect(x - w / 2 + 1, y - h / 2 + 1, (w - 2) * f, h - 2);
  }

  private drawLabel(x: number, y: number, text: string, color: string): void {
    const ctx = this.overlayCtx;
    ctx.font = '10px Consolas, monospace';
    const tw = ctx.measureText(text).width;
    const bx = clamp(x, 8, this.w - tw - 18);
    const by = clamp(y, 8, this.h - 24);
    ctx.fillStyle = 'rgba(4,10,11,0.82)';
    ctx.fillRect(bx, by, tw + 12, 17);
    ctx.strokeStyle = 'rgba(120,240,210,0.18)';
    ctx.strokeRect(bx + 0.5, by + 0.5, tw + 11, 16);
    ctx.fillStyle = color;
    ctx.fillText(text, bx + 6, by + 12);
  }

  /* -------------------------------- minimap ------------------------------ */

  drawMinimap(canvas: HTMLCanvasElement): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const mw = canvas.width;
    const mh = canvas.height;
    const sx = mw / WORLD_W;
    const sy = mh / WORLD_H;

    ctx.clearRect(0, 0, mw, mh);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.miniCanvas, 0, 0, mw, mh);
    ctx.fillStyle = 'rgba(3,8,9,0.16)';
    ctx.fillRect(0, 0, mw, mh);

    ctx.strokeStyle = 'rgba(190,255,235,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(MID_X * sx, 0);
    ctx.lineTo(MID_X * sx, mh);
    ctx.stroke();

    for (const b of this.game.buildings) {
      if (b.dead) continue;
      const size = b.kind === 'base' ? 7 : 5;
      ctx.fillStyle = TEAMS[b.owner].color;
      ctx.fillRect(b.x * sx - size / 2, b.y * sy - size / 2, size, size);
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.strokeRect(b.x * sx - size / 2, b.y * sy - size / 2, size, size);
    }
    for (const u of this.game.units) {
      if (u.dead) continue;
      ctx.fillStyle = TEAMS[u.owner].color;
      ctx.globalAlpha = 0.9;
      ctx.fillRect(u.x * sx - 1.2, u.y * sy - 1.2, 2.4, 2.4);
    }
    ctx.globalAlpha = 1;

    for (const m of this.game.paintMarks) {
      ctx.strokeStyle = m.color;
      ctx.fillStyle = m.color;
      const fade = Math.max(0, m.life / m.maxLife);
      ctx.globalAlpha = 0.16 * fade;
      ctx.beginPath();
      ctx.arc(m.x * sx, m.y * sy, m.radius * sx, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.6 * fade;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    this.updateCamera();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, mw, mh);
    ctx.clip();
    ctx.beginPath();
    const corners: Array<[number, number]> = [
      [0, 0],
      [this.w, 0],
      [this.w, this.h],
      [0, this.h]
    ];
    let started = false;
    for (const [px, py] of corners) {
      this.pointerNdc.set((px / this.w) * 2 - 1, -(py / this.h) * 2 + 1);
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      const hit = this.raycaster.ray.intersectPlane(
        this.groundPlane,
        this.planeHit.set(0, 0, 0)
      );
      if (!hit) continue;
      const x = hit.x * sx;
      const y = hit.z * sy;
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    if (started) {
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
  }

  /* -------------------------------- helpers ------------------------------ */

  private removeObject(obj: THREE.Object3D): void {
    this.scene.remove(obj);
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
        const geo = child.geometry;
        if (geo && !this.sharedGeos.has(geo)) geo.dispose();
      }
    });
  }

  private clearEntities(): void {
    for (const vis of this.buildingVisuals.values()) this.removeObject(vis.group);
    this.buildingVisuals.clear();
    for (const vis of this.unitVisuals.values()) this.removeObject(vis.group);
    this.unitVisuals.clear();
    for (const group of this.projectileVisuals.values()) this.removeObject(group);
    this.projectileVisuals.clear();
    for (const mesh of this.markerVisuals.values()) {
      this.removeObject(mesh);
      (mesh.material as THREE.Material).dispose();
    }
    this.markerVisuals.clear();
    for (const vis of this.paintVisuals.values()) {
      this.scene.remove(vis.mesh);
      vis.mesh.geometry.dispose();
      vis.mat.dispose();
    }
    this.paintVisuals.clear();
    for (const group of this.meteorVisuals.values()) this.removeObject(group);
    this.meteorVisuals.clear();
    for (const vis of this.workAreaVisuals.values()) {
      this.removeObject(vis.group);
      for (const m of vis.mats) m.dispose();
    }
    this.workAreaVisuals.clear();
    this.game.particles.length = 0;
  }
}
