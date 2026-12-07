/**
 * Grille adaptative infinie (plan XY du SCU), rendue entièrement dans le shader :
 *  - deux niveaux (mineur / majeur ×10) dont le pas suit la distance caméra en puissances de 10,
 *    avec fondu enchaîné entre niveaux pour éviter tout « saut » au zoom ;
 *  - lignes anti-crénelées d'épaisseur constante en pixels (fwidth) ;
 *  - axes X (rouge) et Y (vert) mis en évidence ; atténuation à l'horizon.
 * La variable GRIDUNIT de l'utilisateur fixe le pas minimal.
 */
import * as THREE from 'three';

const vertexShader = /* glsl */ `
  uniform vec3 uLocal;        // échelle (z) et décalage (xy) du plan par rapport à l'origine locale
  uniform float uShift;       // vue parallèle : recul de la caméra virtuelle (fondu)
  varying vec3 vView;
  varying vec2 vPlane;        // coordonnées dans le plan XY du SCU, relatives à uOrigin
  void main() {
    // modelViewMatrix est calculée en double précision côté CPU : exacte loin de l'origine
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vView = mv.xyz + vec3(0.0, 0.0, uShift);
    // calcul relatif : reste exact loin de l'origine (plans géoréférencés en millimètres)
    vPlane = position.xy * uLocal.z + uLocal.xy;
    gl_Position = projectionMatrix * mv;
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uStep;        // pas du niveau mineur courant
  uniform float uBlend;       // 0..1 : progression vers le niveau suivant
  uniform vec3  uMinorColor;
  uniform vec3  uMajorColor;
  uniform vec3  uAxisX;
  uniform vec3  uAxisY;
  uniform float uFadeDistance;
  uniform vec2  uOrigin;      // origine locale (multiple du pas majeur), axes en -uOrigin
  uniform float uOpacity;     // intensité réglable (Options › Grille)
  varying vec3 vView;
  varying vec2 vPlane;

  float gridLine(vec2 p, float step, float widthPx) {
    vec2 coord = p / step;
    vec2 d = fwidth(coord);
    vec2 g = abs(fract(coord - 0.5) - 0.5) / d;
    return 1.0 - min(min(g.x, g.y) / widthPx, 1.0);
  }

  void main() {
    vec2 p = vPlane;
    float minor = gridLine(p, uStep, 1.0) * (1.0 - uBlend);
    float mid   = gridLine(p, uStep * 10.0, 1.0);
    float major = gridLine(p, uStep * 100.0, 1.5) * uBlend;

    vec3 color = uMinorColor;
    float alpha = max(minor * 0.45, mid * 0.7) * uOpacity;
    if (major > 0.0 || mid > 0.0) color = mix(uMinorColor, uMajorColor, max(mid, major));
    alpha = min(1.0, max(alpha, major * 0.85 * uOpacity));

    // axes
    vec2 dp = fwidth(p);
    float ax = 1.0 - min(abs(p.y + uOrigin.y) / (dp.y * 1.5), 1.0);
    float ay = 1.0 - min(abs(p.x + uOrigin.x) / (dp.x * 1.5), 1.0);
    if (ax > 0.0) { color = mix(color, uAxisX, ax); alpha = max(alpha, ax); }
    if (ay > 0.0) { color = mix(color, uAxisY, ay); alpha = max(alpha, ay); }

    // fondu en distance (évite le moiré à l'horizon)
    float dist = length(vView);
    alpha *= 1.0 - smoothstep(uFadeDistance * 0.5, uFadeDistance, dist);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(color, alpha);
  }
`;

export class AdaptiveGrid extends THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  /** Pas minimal (GRIDUNIT). */
  baseStep = 1;
  /**
   * Profondeur du plan de la grille le long de la visée depuis la caméra (null : visée rasante).
   * La cible de la caméra n'est pas toujours dans ce plan : zoom étendu sur un dessin dont des
   * objets sont à une autre altitude (Z), plans importés à une élévation…
   */
  planeDepth: number | null = null;
  private readonly tmpN = new THREE.Vector3();
  private readonly tmpO = new THREE.Vector3();
  private readonly tmpD = new THREE.Vector3();

  constructor() {
    super(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uStep: { value: 1 },
          uBlend: { value: 0 },
          uMinorColor: { value: new THREE.Color(0x3a4350) },
          uMajorColor: { value: new THREE.Color(0x56616f) },
          uAxisX: { value: new THREE.Color(0xd9534f) },
          uAxisY: { value: new THREE.Color(0x5cb85c) },
          uShift: { value: 0 },
          uFadeDistance: { value: 1000 },
          uLocal: { value: new THREE.Vector3(1, 0, 0) },
          uOrigin: { value: new THREE.Vector2() },
          uOpacity: { value: 1 },
        },
      }),
    );
    this.name = 'AdaptiveGrid';
    this.frustumCulled = false;
    this.renderOrder = -1;
  }

  /**
   * À appeler avant chaque rendu : recentre le plan et choisit le niveau de détail.
   * La grille est enfant du repère SCU ; `target` est la cible caméra en coordonnées SCG.
   */
  update(camera: THREE.Camera, target: THREE.Vector3): void {
    const distance =
      camera instanceof THREE.OrthographicCamera
        ? (camera.top - camera.bottom) / camera.zoom
        : camera.position.distanceTo(target);
    const raw = Math.max(distance / 50, this.baseStep);
    const level = Math.log10(raw / this.baseStep);
    const u = this.material.uniforms;
    u.uStep!.value = this.baseStep * Math.pow(10, Math.floor(level));
    u.uBlend!.value = level - Math.floor(level);
    // profondeur du plan de la grille (repère SCU parent) le long de la visée
    const n = this.tmpN.set(0, 0, 1), o = this.tmpO.set(0, 0, 0);
    if (this.parent) this.parent.updateMatrixWorld(), n.transformDirection(this.parent.matrixWorld), o.setFromMatrixPosition(this.parent.matrixWorld);
    const dir = camera.getWorldDirection(this.tmpD);
    const nd = n.dot(dir);
    this.planeDepth = Math.abs(nd) > 1e-3 ? n.dot(o.sub(camera.position)) / nd : null;
    // en parallèle, la distance réelle de la caméra est arbitraire : on la ramène à l'échelle de la
    // vue, mesurée jusqu'au plan de la grille (et non jusqu'à la cible, qui peut en être loin)
    u.uShift!.value = camera instanceof THREE.OrthographicCamera ? (this.planeDepth ?? camera.position.distanceTo(target)) - distance : 0;
    u.uFadeDistance!.value = distance * 8;
    const size = distance * 20;
    const local = this.parent ? this.parent.worldToLocal(target.clone()) : target;
    this.scale.set(size, size, 1);
    this.position.set(local.x, local.y, 0);
    this.updateMatrix();
    // Origine locale arrondie à un multiple de 1000 pas : les coordonnées passées au GPU restent
    // petites même pour un plan situé à des milliards d'unités de l'origine (précision float32).
    const big = (u.uStep!.value as number) * 1000;
    const ox = Math.round(local.x / big) * big, oy = Math.round(local.y / big) * big;
    u.uOrigin!.value.set(ox, oy);
    u.uLocal!.value.set(local.x - ox, local.y - oy, size);
  }

  /** Couleurs des lignes (mineures, majeures) et intensité (0,2 à 3). */
  setAppearance(minor: THREE.ColorRepresentation, major: THREE.ColorRepresentation, opacity = 1): void {
    const u = this.material.uniforms;
    u.uMinorColor!.value.set(minor);
    u.uMajorColor!.value.set(major);
    u.uOpacity!.value = Math.max(0.2, Math.min(3, opacity));
  }

  /** Pas courant, utilisé par l'accrochage à la grille (SNAP adaptatif). */
  get currentStep(): number {
    return this.material.uniforms.uStep!.value as number;
  }
}
