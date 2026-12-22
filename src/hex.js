// Axial hex coordinate utilities for a radius-3 (37 cell) Zertz board.

export const BOARD_RADIUS = 3;

// 6 axial directions, in rotational order (used for "consecutive edge" checks).
export const DIRECTIONS = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

export function key(q, r) {
  return `${q},${r}`;
}

export function parseKey(k) {
  const [q, r] = k.split(',').map(Number);
  return { q, r };
}

export function cubeDistanceFromOrigin(q, r) {
  const x = q;
  const z = r;
  const y = -x - z;
  return Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
}

// Generates all cell coordinates for the standard 37-ring hexagonal board.
export function generateStandardBoard(radius = BOARD_RADIUS) {
  const cells = [];
  for (let q = -radius; q <= radius; q++) {
    for (let r = -radius; r <= radius; r++) {
      if (cubeDistanceFromOrigin(q, r) <= radius) {
        cells.push({ q, r });
      }
    }
  }
  return cells;
}

// The board is a regular hexagon centered on (0,0), so it has the full
// dihedral symmetry group D6 (12 elements: 6 rotations x 2 for reflection).
// Used to collapse symmetric-duplicate root moves on the pristine opening
// board, where otherwise ~1944 legal first moves are mostly mirror images
// of a handful of genuinely distinct choices.
export const SYMMETRY_COUNT = 12;

// Rotate 60 degrees (one hex step) using the standard cube-coordinate
// rotation (x,y,z) -> (-z,-x,-y), with x=q, z=r, y=-q-r.
function rotate60(q, r) {
  return { q: -r, r: q + r };
}

// Reflect across one axis (swap the y/z cube coordinates): (x,y,z)->(x,z,y).
function reflect(q, r) {
  return { q, r: -q - r };
}

export function applySymmetry(index, q, r) {
  let p = { q, r };
  const k = index % 6;
  for (let i = 0; i < k; i++) p = rotate60(p.q, p.r);
  if (index >= 6) p = reflect(p.q, p.r);
  return p;
}

export function transformKey(index, k) {
  const { q, r } = parseKey(k);
  const p = applySymmetry(index, q, r);
  return key(p.q, p.r);
}

export function neighborKey(q, r, dirIndex) {
  const d = DIRECTIONS[dirIndex];
  return key(q + d.q, r + d.r);
}

export function neighborCoord(q, r, dirIndex) {
  const d = DIRECTIONS[dirIndex];
  return { q: q + d.q, r: r + d.r };
}

// Pixel conversion (pointy-top hexagons) for SVG rendering.
export function axialToPixel(q, r, size) {
  const x = size * Math.sqrt(3) * (q + r / 2);
  const y = size * 1.5 * r;
  return { x, y };
}

export function hexPolygonPoints(cx, cy, size) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    pts.push(`${cx + size * Math.cos(angle)},${cy + size * Math.sin(angle)}`);
  }
  return pts.join(' ');
}
