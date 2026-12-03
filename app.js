// Explorateur 3D de Barfleur - the models exported by export.py, served by explorateur.py.
// World axes: x = model x, y = up (model z), z = -model y. Model frame: metres, origin by the house.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';

const el = id => document.getElementById(id);
const SITE_LABEL = { maison: 'Maison', quartier: 'Quartier', port: 'Port', cote: 'Côte', environs: 'Environs' };
const LAYER_LABEL = { bati: 'Bâti', sol: 'Sol', vegetation: 'Végétation', eau: 'Eau' };
const CLASS_LABEL = { IfcBuildingElementProxy: 'élément de bâtiment', IfcWall: 'mur', IfcWindow: 'fenêtre',
  IfcDoor: 'porte', IfcRoof: 'toit', IfcSlab: 'dalle', IfcGeographicElement: 'élément du site', IfcRailing: 'garde-corps',
  IfcChimney: 'cheminée', IfcStair: 'escalier', IfcColumn: 'poteau', IfcBeam: 'poutre', IfcCovering: 'revêtement',
  IfcFurnishingElement: 'mobilier', IfcCivilElement: 'ouvrage', IfcBuilding: 'bâtiment', IfcPlate: 'plaque' };
const EYE = 1.65;

// --- scene --------------------------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
el('vue').appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbfd2e0);
scene.fog = new THREE.Fog(0xbfd2e0, 900, 4200);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.3, 8000);
camera.position.set(-160, 140, 160);
scene.add(new THREE.HemisphereLight(0xeef3ff, 0x6b6456, 1.05));
const sun = new THREE.DirectionalLight(0xfff3df, 1.7);
sun.position.set(-0.45, 0.7, -0.55).multiplyScalar(100);     // from the south-west, 40 deg up or so
scene.add(sun);

const matOpaque = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
const matWater = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: false, transparent: true, opacity: 0.8, depthWrite: false,
  side: THREE.DoubleSide });

window.__dbg = { scene, matOpaque, matWater, THREE };
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.target.set(1, 2, -2);
orbit.maxPolarAngle = Math.PI * 0.495;
orbit.enableDamping = true;
orbit.dampingFactor = 0.12;
orbit.update();
const walk = new PointerLockControls(camera, renderer.domElement);
let mode = 'survol';

// --- data -----------------------------------------------------------------------------------------------
const meshes = [];                 // every chunk mesh
const siteOn = {}, layerOn = { bati: true, sol: true, vegetation: true, eau: true };
let CARTE = null, GZ = false;

function applyVisibility() {
  for (const m of meshes) m.visible = siteOn[m.userData.site] && layerOn[m.userData.layer];
}

async function loadSite(site) {
  el('chargement').textContent = `Chargement : ${SITE_LABEL[site] || site}…`;
  const man = await (await fetch(`data/${site}.json`)).json();
  let buf;
  if (GZ) {                       // the published site: data stored gzipped (GitHub refuses files over 100 MB)
    const r = await fetch(`data/${site}.bin.gz`);
    buf = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  } else buf = await (await fetch(`data/${site}.bin`)).arrayBuffer();
  for (const c of man.chunks) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buf, c.pos, c.nv * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(buf, c.col, c.nv * 3), 3, true));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(buf, c.idx, c.nt * 3), 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    if (c.layer === 'eau') g.computeVertexNormals();     // (flat shading drew the thin water slab black)
    const m = new THREE.Mesh(g, c.layer === 'eau' ? matWater : matOpaque);
    m.matrixAutoUpdate = false;
    m.userData = { site, layer: c.layer, obj: new Uint32Array(buf, c.obj, c.nt), products: man.products };
    if (c.layer === 'eau') m.renderOrder = 1;
    scene.add(m);
    meshes.push(m);
  }
}

function near(x, z, r, layers) {
  return meshes.filter(m => m.visible && layers.includes(m.userData.layer) &&
    x > m.geometry.boundingBox.min.x - r && x < m.geometry.boundingBox.max.x + r &&
    z > m.geometry.boundingBox.min.z - r && z < m.geometry.boundingBox.max.z + r);
}

const ray = new THREE.Raycaster();
const DOWN = new THREE.Vector3(0, -1, 0);
function groundAt(x, z, fromY = 2000, layers = ['sol']) {
  ray.set(new THREE.Vector3(x, fromY, z), DOWN);
  ray.far = Infinity;
  const h = ray.intersectObjects(near(x, z, 0.5, layers), false);
  return h.length ? h[0].point.y : null;
}

// --- model frame <-> Lambert-93 ----------------------------------------------------------------------------
function toL93(wx, wz) {          // world -> Lambert-93
  const mx = wx, my = -wz, C = CARTE;
  const dx = mx - C.CTX, dy = my - C.CTY, c = Math.cos(C.CT), s = Math.sin(C.CT);
  return [c * dx + s * dy + C.OFF[0], -s * dx + c * dy + C.OFF[1]];
}
function fromL93(X, Y) {          // Lambert-93 -> world (x, z)
  const C = CARTE, x = X - C.OFF[0], y = Y - C.OFF[1], c = Math.cos(C.CT), s = Math.sin(C.CT);
  const mx = c * x - s * y + C.CTX, my = s * x + c * y + C.CTY;
  return [mx, -my];
}

// --- UI -------------------------------------------------------------------------------------------------
function checkbox(parent, label, on, cb) {
  const l = document.createElement('label');
  const i = document.createElement('input');
  i.type = 'checkbox'; i.checked = on; i.onchange = () => cb(i.checked);
  l.append(i, ' ' + label);
  parent.append(l);
}

function setMode(m) {
  mode = m;
  el('mode').textContent = m === 'survol' ? 'Marcher (M)' : 'Survoler (M)';
  el('viseur').style.display = m === 'marche' ? 'block' : 'none';
  if (m === 'marche') {
    orbit.enabled = false;
    const g = groundAt(camera.position.x, camera.position.z, 2000, ['sol']);
    if (g !== null) {
      const d = new THREE.Vector3(); camera.getWorldDirection(d);
      if (camera.position.y - g > 30) {    // from the air: land where the view points
        const t = orbit.target, gt = groundAt(t.x, t.z) ?? t.y;
        camera.position.set(t.x, gt + EYE, t.z);
      } else camera.position.y = g + EYE;
      camera.lookAt(camera.position.x + d.x, camera.position.y, camera.position.z + d.z);
    }
    hAbove = EYE;
  } else {
    if (walk.isLocked) walk.unlock();
    const d = new THREE.Vector3(); camera.getWorldDirection(d);
    orbit.target.copy(camera.position).addScaledVector(d, 25);
    orbit.enabled = true;
    orbit.update();
  }
}
el('mode').onclick = () => setMode(mode === 'survol' ? 'marche' : 'survol');
el('dessus').onclick = () => {
  setMode('survol');
  const t = orbit.target;
  camera.position.set(t.x + 0.01, t.y + 350, t.z + 0.01);
  orbit.update();
};

function flyTo(L) {
  setMode('survol');
  let [ex, ey, ez] = L.eye, [tx, ty, tz] = L.tgt;
  const e = new THREE.Vector3(ex, ez, -ey), t = new THREE.Vector3(tx, tz, -ty);
  if (L.ag) {
    const ge = groundAt(e.x, e.z), gt = groundAt(t.x, t.z);
    if (ge !== null) e.y += ge;
    if (gt !== null) t.y += gt;
  }
  camera.position.copy(e);
  orbit.target.copy(t);
  orbit.update();
}

// --- picking: the object's card ---------------------------------------------------------------------------
let overlay = null;
const matHi = new THREE.MeshBasicMaterial({ color: 0xffc83c, transparent: true, opacity: 0.45, depthTest: true,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide });
function pick(ndc) {
  ray.setFromCamera(ndc, camera);
  ray.far = Infinity;
  const hits = ray.intersectObjects(meshes.filter(m => m.visible), false);
  if (!hits.length) return;
  const h = hits[0], m = h.object, id = m.userData.obj[h.faceIndex];
  const [cls, name, props] = m.userData.products[id];
  if (overlay) { scene.remove(overlay); overlay.geometry.dispose(); overlay = null; }
  const idx = m.geometry.index.array, obj = m.userData.obj, sel = [];
  for (let f = 0; f < obj.length; f++) if (obj[f] === id) sel.push(idx[3 * f], idx[3 * f + 1], idx[3 * f + 2]);
  if (sel.length < 3e6) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', m.geometry.attributes.position);
    g.setIndex(sel);
    overlay = new THREE.Mesh(g, matHi);
    overlay.renderOrder = 2;
    scene.add(overlay);
  }
  const [X, Y] = toL93(h.point.x, h.point.z);
  const rows = [['Classe', `${CLASS_LABEL[cls] || cls} (${cls})`], ['Modèle', SITE_LABEL[m.userData.site]],
    ['Point visé', `X ${X.toFixed(1)}  Y ${Y.toFixed(1)}  (Lambert-93)`],
    ['Altitude', `${(h.point.y + CARTE.ZREF).toFixed(2)} m NGF`], ['Distance', `${h.distance.toFixed(1)} m`]];
  for (const [k, v] of Object.entries(props)) rows.push([k, typeof v === 'number' ? (+v.toFixed(3)).toString() : v]);
  const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  el('fiche').innerHTML = `<button class="ferme" id="ferme">×</button><h1>${esc(name)}</h1><table>` +
    rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('') + '</table>';
  el('fiche').style.display = 'block';
  el('ferme').onclick = () => { el('fiche').style.display = 'none'; if (overlay) { scene.remove(overlay); overlay = null; } };
  return h;
}

let down = null;
renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!down) return;
  const moved = Math.hypot(e.clientX - down[0], e.clientY - down[1]);
  down = null;
  if (mode === 'marche') {
    if (!walk.isLocked) walk.lock(); else pick(new THREE.Vector2(0, 0));
    return;
  }
  if (moved < 4 && e.button === 0)
    pick(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1));
});
renderer.domElement.addEventListener('dblclick', e => {
  if (mode !== 'survol') return;
  ray.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera);
  const h = ray.intersectObjects(meshes.filter(m => m.visible), false);
  if (h.length) { orbit.target.copy(h[0].point); orbit.update(); }
});

// --- walking --------------------------------------------------------------------------------------------
const keys = new Set();
let hAbove = EYE;
addEventListener('keydown', e => {
  if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
  keys.add(e.code);
  if (e.code === 'KeyM') setMode(mode === 'survol' ? 'marche' : 'survol');
});
addEventListener('keyup', e => keys.delete(e.code));
const FWD = ['KeyW', 'KeyZ', 'ArrowUp'], BACK = ['KeyS', 'ArrowDown'], LEFT = ['KeyA', 'KeyQ', 'ArrowLeft'], RIGHT = ['KeyD', 'ArrowRight'];
const any = list => list.some(k => keys.has(k));

function stepWalk(dt) {
  const v = +el('vitesse').value * (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 3 : 1);
  if (keys.has('Space')) hAbove = Math.min(hAbove + v * dt, 400);
  if (keys.has('KeyC')) hAbove = Math.max(hAbove - v * dt, EYE);
  const f = new THREE.Vector3(); camera.getWorldDirection(f); f.y = 0; f.normalize();
  const r = new THREE.Vector3(-f.z, 0, f.x);
  const mv = new THREE.Vector3();
  if (any(FWD)) mv.add(f);
  if (any(BACK)) mv.sub(f);
  if (any(RIGHT)) mv.add(r);
  if (any(LEFT)) mv.sub(r);
  const p = camera.position;
  const feet = p.y - hAbove;
  if (mv.lengthSq() > 0) {
    mv.normalize().multiplyScalar(v * dt);
    if (hAbove < 3) {               // on foot: walls stop you (a ray at knee and at chest height)
      const cand = near(p.x, p.z, 3, ['bati']);
      for (const axis of [mv.clone(), new THREE.Vector3(mv.x, 0, 0), new THREE.Vector3(0, 0, mv.z)]) {
        if (axis.lengthSq() === 0) continue;
        const dir = axis.clone().normalize();
        let blocked = false;
        for (const hgt of [0.55, 1.3]) {
          ray.set(new THREE.Vector3(p.x, feet + hgt, p.z), dir);
          ray.far = axis.length() + 0.35;
          if (ray.intersectObjects(cand, false).length) { blocked = true; break; }
        }
        if (!blocked) { p.add(axis); break; }
      }
    } else p.add(mv);
  }
  // the ground under the feet: kerbs, steps and quays climbed (0.6 m at most), not walls
  const g = groundAt(p.x, p.z, feet + 0.6, ['sol', 'bati']);
  if (g !== null) p.y += ((g + hAbove) - p.y) * Math.min(1, dt * 12);
}

// --- map ------------------------------------------------------------------------------------------------
const cv = el('cv'), cx = cv.getContext('2d');
const img = new Image();
let mpp = 2.0;                     // metres per map pixel
el('zp').onclick = () => { mpp = Math.max(0.25, mpp / 1.6); };
el('zm').onclick = () => { mpp = Math.min(8, mpp * 1.6); };
function drawMap() {
  if (!CARTE || !img.complete) return;
  const [X, Y] = toL93(camera.position.x, camera.position.z);
  const W = cv.width, H = cv.height, C = CARTE;
  const kx = img.width / (C.X1 - C.X0), ky = img.height / (C.Y1 - C.Y0);
  cx.fillStyle = '#556'; cx.fillRect(0, 0, W, H);
  const sx = (X - W / 2 * mpp - C.X0) * kx, sy = (C.Y1 - (Y + H / 2 * mpp)) * ky;
  cx.drawImage(img, sx, sy, W * mpp * kx, H * mpp * ky, 0, 0, W, H);
  const d = new THREE.Vector3(); camera.getWorldDirection(d);
  const [X2, Y2] = toL93(camera.position.x + d.x, camera.position.z + d.z);
  const a = Math.atan2(-(Y2 - Y), X2 - X);
  cx.save(); cx.translate(W / 2, H / 2); cx.rotate(a);
  cx.fillStyle = 'rgba(255, 200, 60, 0.35)';
  cx.beginPath(); cx.moveTo(0, 0); cx.arc(0, 0, 40, -0.5, 0.5); cx.closePath(); cx.fill();
  cx.restore();
  cx.fillStyle = '#ffc83c'; cx.strokeStyle = '#000';
  cx.beginPath(); cx.arc(W / 2, H / 2, 5, 0, 7); cx.fill(); cx.stroke();
  cx.fillStyle = '#fff'; cx.font = '11px system-ui';
  cx.fillText(`${Math.round(100 * mpp)} m`, 8, H - 8);
  cx.fillRect(8, H - 22, 100, 3);
  cx.fillText('N ↑', W - 30, H - 8);
}
cv.addEventListener('click', e => {
  const r = cv.getBoundingClientRect();
  const [X, Y] = toL93(camera.position.x, camera.position.z);
  const tX = X + (e.clientX - r.left - cv.width / 2) * mpp, tY = Y - (e.clientY - r.top - cv.height / 2) * mpp;
  const [wx, wz] = fromL93(tX, tY);
  const dx = wx - camera.position.x, dz = wz - camera.position.z;
  if (mode === 'survol') {
    const g = groundAt(wx, wz);
    const dy = g !== null ? g - orbit.target.y : 0;
    camera.position.x += dx; camera.position.z += dz; camera.position.y += dy;
    orbit.target.x += dx; orbit.target.z += dz; orbit.target.y += dy;
    orbit.update();
  } else {
    camera.position.x = wx; camera.position.z = wz;
    const g = groundAt(wx, wz);
    if (g !== null) camera.position.y = g + hAbove;
  }
});

// --- loop ----------------------------------------------------------------------------------------------
const clock = new THREE.Clock();
let fpsT = 0, fpsN = 0, fps = 0, mapT = 0;
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.1);
  if (mode === 'survol') orbit.update(); else stepWalk(dt);
  renderer.render(scene, camera);
  fpsN++; fpsT += dt; mapT += dt;
  if (fpsT > 0.5) { fps = fpsN / fpsT; fpsN = 0; fpsT = 0; }
  if (mapT > 0.1 && CARTE) {
    mapT = 0;
    drawMap();
    const [X, Y] = toL93(camera.position.x, camera.position.z);
    const g = groundAt(camera.position.x, camera.position.z);
    el('etat').textContent = `X ${X.toFixed(1)}  Y ${Y.toFixed(1)}   œil ${(camera.position.y + CARTE.ZREF).toFixed(1)} m NGF` +
      (g !== null ? ` (${(camera.position.y - g).toFixed(1)} m au-dessus du sol)` : '') + `   ${mode}   ${fps.toFixed(0)} im/s`;
  }
}
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// --- start ---------------------------------------------------------------------------------------------
(async () => {
  CARTE = await (await fetch('data/carte.json')).json();
  img.src = 'data/carte.jpg';
  const { sites, gz } = await (await fetch('data/sites.json')).json();
  GZ = !!gz;
  for (const s of sites) {
    siteOn[s] = s !== 'environs';
    checkbox(el('sites'), SITE_LABEL[s] || s, siteOn[s], on => { siteOn[s] = on; applyVisibility(); });
  }
  for (const [k, lab] of Object.entries(LAYER_LABEL))
    checkbox(el('couches'), lab, true, on => { layerOn[k] = on; applyVisibility(); });
  const lieux = await (await fetch('data/lieux.json')).json();
  lieux.forEach((L, i) => { const o = document.createElement('option'); o.value = i; o.textContent = L.name; el('lieux').append(o); });
  el('lieux').onchange = () => { if (el('lieux').value !== '') flyTo(lieux[+el('lieux').value]); el('lieux').blur(); };
  loop();
  for (const s of sites) { await loadSite(s); applyVisibility(); }
  el('chargement').style.display = 'none';
  flyTo(lieux[0]);
})().catch(err => { el('chargement').textContent = 'Erreur : ' + err; console.error(err); });
