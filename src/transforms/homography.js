/**
 * Corrección de perspectiva por homografía (MEJORAS.md, M6).
 *
 * Una fotografía de un plano (una hoja, una fachada, un cuadro) tomada en
 * ángulo lo muestra como un cuadrilátero, no como un rectángulo. La
 * proyección central que produce la cámara relaciona los puntos del plano
 * con los de la imagen mediante una transformación proyectiva u
 * homografía, una matriz homogénea 3x3 de ocho grados de libertad:
 *
 *   [x']   [h11 h12 h13] [x]
 *   [y'] = [h21 h22 h23] [y],      (u, v) = (x'/w, y'/w)
 *   [w ]   [h31 h32  1 ] [1]
 *
 * A diferencia de una transformación afín, la última fila no es [0 0 1]:
 * w depende del punto y la división entre w es lo que hace que las
 * paralelas converjan hacia un punto de fuga. Las rectas siguen siendo
 * rectas, pero no se conservan el paralelismo ni las proporciones.
 *
 * Corregir la perspectiva es aplicar la homografía que lleva el
 * cuadrilátero que el usuario marca al rectángulo de salida, por mapeo
 * inverso, igual que las transformaciones afines de geometry.js.
 */
import { ImageBuffer } from '../core/ImageBuffer.js';
import { MAX_OUTPUT_PIXELS } from './geometry.js';
import { applyToPoint, invert } from './matrix.js';
import { Interpolation, SAMPLERS } from './sampling.js';

/** Pivote mínimo de la eliminación gaussiana: por debajo, el sistema es singular. */
const PIVOT_EPSILON = 1e-12;

/** Número de correspondencias que determinan una homografía (8 incógnitas, 2 ecuaciones por punto). */
const CORNER_COUNT = 4;

/** Desplazamiento entre el índice de un píxel y su centro en el plano (geometry.js). */
const PIXEL_CENTER = 0.5;

/**
 * Esquinas de la imagen completa en coordenadas relativas, en el orden
 * superior izquierda, superior derecha, inferior derecha, inferior izquierda.
 * Con ellas la corrección es la identidad.
 */
export const IDENTITY_CORNERS = Object.freeze([
  Object.freeze([0, 0]),
  Object.freeze([1, 0]),
  Object.freeze([1, 1]),
  Object.freeze([0, 1]),
]);

/**
 * Resuelve el sistema lineal A·x = b por eliminación gaussiana con
 * pivoteo parcial.
 *
 * 1. Eliminación hacia adelante: para cada columna k se elige como pivote
 *    la fila con el mayor |a_ik| (pivoteo parcial, reduce el error de
 *    redondeo y evita dividir entre cero) y se anula la columna debajo:
 *      fila_i ← fila_i − (a_ik / a_kk) · fila_k
 * 2. Sustitución hacia atrás sobre la matriz triangular superior:
 *      x_k = (b_k − Σ_{j>k} a_kj · x_j) / a_kk
 *
 * @param {number[][]} matrix Matriz A de n × n, como arreglo de filas. No se modifica.
 * @param {number[]} vector Vector b de n elementos. No se modifica.
 * @returns {number[]} Solución x.
 * @throws {RangeError} Si la matriz es singular.
 */
export function solveLinearSystem(matrix, vector) {
  const n = vector.length;
  // Matriz aumentada [A | b], copiada para no modificar la entrada
  const rows = matrix.map((row, i) => [...row, vector[i]]);
  for (let k = 0; k < n; k++) {
    let pivot = k;
    for (let i = k + 1; i < n; i++) {
      if (Math.abs(rows[i][k]) > Math.abs(rows[pivot][k])) {
        pivot = i;
      }
    }
    if (Math.abs(rows[pivot][k]) < PIVOT_EPSILON) {
      throw new RangeError('El sistema no tiene solución única: los puntos están alineados.');
    }
    [rows[k], rows[pivot]] = [rows[pivot], rows[k]];
    for (let i = k + 1; i < n; i++) {
      const factor = rows[i][k] / rows[k][k];
      for (let j = k; j <= n; j++) {
        rows[i][j] -= factor * rows[k][j];
      }
    }
  }
  const solution = new Array(n);
  for (let k = n - 1; k >= 0; k--) {
    let sum = rows[k][n];
    for (let j = k + 1; j < n; j++) {
      sum -= rows[k][j] * solution[j];
    }
    solution[k] = sum / rows[k][k];
  }
  return solution;
}

/**
 * Homografía que lleva cuatro puntos a otros cuatro (transformación
 * lineal directa). Fijando h33 = 1, cada correspondencia (x, y) → (u, v)
 *
 *   u = (h11·x + h12·y + h13) / (h31·x + h32·y + 1)
 *   v = (h21·x + h22·y + h23) / (h31·x + h32·y + 1)
 *
 * se multiplica por el denominador y da dos ecuaciones lineales en las
 * ocho incógnitas:
 *
 *   h11·x + h12·y + h13 − h31·x·u − h32·y·u = u
 *   h21·x + h22·y + h23 − h31·x·v − h32·y·v = v
 *
 * Cuatro puntos, de los que no haya tres alineados, dan un sistema de
 * 8 × 8 con solución única.
 *
 * @param {Array<[number, number]>} from Cuatro puntos de origen.
 * @param {Array<[number, number]>} to Sus cuatro imágenes.
 * @returns {number[]} Matriz homogénea 3x3 en orden de filas, como matrix.js.
 * @throws {RangeError} Si los puntos no determinan una homografía.
 */
export function homographyFromPoints(from, to) {
  const matrix = [];
  const vector = [];
  for (let k = 0; k < CORNER_COUNT; k++) {
    const [x, y] = from[k];
    const [u, v] = to[k];
    matrix.push([x, y, 1, 0, 0, 0, -x * u, -y * u]);
    vector.push(u);
    matrix.push([0, 0, 0, x, y, 1, -x * v, -y * v]);
    vector.push(v);
  }
  return [...solveLinearSystem(matrix, vector), 1];
}

/**
 * Indica si el cuadrilátero es convexo y no degenerado: el producto cruz
 * de cada par de aristas consecutivas,
 *
 *   z_k = (P_{k+1} − P_k) × (P_{k+2} − P_{k+1})
 *
 * tiene el mismo signo en las cuatro esquinas y ninguno es nulo. Solo un
 * cuadrilátero convexo es la imagen de un rectángulo por una homografía
 * que no lleve puntos del rectángulo al infinito.
 *
 * @param {Array<[number, number]>} corners Cuatro esquinas en orden circular.
 * @returns {boolean}
 */
export function isConvexQuad(corners) {
  let sign = 0;
  for (let k = 0; k < CORNER_COUNT; k++) {
    const [x0, y0] = corners[k];
    const [x1, y1] = corners[(k + 1) % CORNER_COUNT];
    const [x2, y2] = corners[(k + 2) % CORNER_COUNT];
    const cross = (x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1);
    if (cross === 0 || (sign !== 0 && Math.sign(cross) !== sign)) {
      return false;
    }
    sign = Math.sign(cross);
  }
  return true;
}

/**
 * Dimensiones del rectángulo de salida: el ancho es la mayor de las
 * aristas superior e inferior, y el alto la mayor de las laterales. Así
 * la región más cercana a la cámara, que se ve más grande, conserva su
 * resolución y la lejana se amplía.
 *
 *   ancho = max(|P₁ − P₀|, |P₂ − P₃|),   alto = max(|P₃ − P₀|, |P₂ − P₁|)
 *
 * @param {Array<[number, number]>} corners Esquinas en píxeles: sup. izq., sup. der., inf. der., inf. izq.
 * @returns {{width: number, height: number}}
 */
export function rectifiedSize(corners) {
  const length = (a, b) => Math.hypot(corners[b][0] - corners[a][0], corners[b][1] - corners[a][1]);
  return {
    width: Math.max(1, Math.round(Math.max(length(0, 1), length(3, 2)))),
    height: Math.max(1, Math.round(Math.max(length(0, 3), length(1, 2)))),
  };
}

/**
 * Aplica una homografía por mapeo inverso con división homogénea. Para
 * cada píxel de destino, con centro (xd + 0.5, yd + 0.5):
 *
 *   (x', y', w) = H⁻¹ · (xd + 0.5, yd + 0.5, 1)
 *   (xs, ys) = (x' / w, y' / w)
 *
 * y se muestrea el origen en (xs − 0.5, ys − 0.5). Los destinos cuyo
 * origen cae fuera de la imagen quedan transparentes.
 *
 * @param {ImageBuffer} buffer Imagen de origen.
 * @param {number[]} matrix Homografía H del origen al destino.
 * @param {number} width Ancho del destino.
 * @param {number} height Alto del destino.
 * @param {string} [interpolation] Uno de Interpolation.
 * @returns {ImageBuffer}
 * @throws {RangeError} Si el destino excede MAX_OUTPUT_PIXELS o la interpolación no existe.
 */
export function applyHomography(buffer, matrix, width, height, interpolation = Interpolation.BILINEAR) {
  const sample = SAMPLERS[interpolation];
  if (!sample) {
    throw new RangeError(`Método de interpolación desconocido: ${interpolation}`);
  }
  if (width * height > MAX_OUTPUT_PIXELS) {
    throw new RangeError(`El resultado mediría ${width} × ${height} px, más de lo que se puede procesar.`);
  }
  const [a, b, c, d, e, f, g, h, i] = invert(matrix);
  const output = new ImageBuffer(width, height, null, buffer.borderMode);
  const target = output.data;
  const { width: sourceWidth, height: sourceHeight } = buffer;

  for (let yd = 0; yd < height; yd++) {
    const cy = yd + PIXEL_CENTER;
    for (let xd = 0; xd < width; xd++) {
      const cx = xd + PIXEL_CENTER;
      const w = g * cx + h * cy + i;
      const xs = (a * cx + b * cy + c) / w;
      const ys = (d * cx + e * cy + f) / w;
      if (xs >= 0 && ys >= 0 && xs < sourceWidth && ys < sourceHeight) {
        sample(buffer, xs - PIXEL_CENTER, ys - PIXEL_CENTER, target, (yd * width + xd) * 4);
      }
    }
  }
  return output;
}

/**
 * Indica si las esquinas son las de la imagen completa (corrección nula).
 *
 * @param {{corners: Array<[number, number]>}} params
 * @returns {boolean}
 */
export function isIdentityPerspective({ corners }) {
  return corners.every(([x, y], k) => x === IDENTITY_CORNERS[k][0] && y === IDENTITY_CORNERS[k][1]);
}

/**
 * Operación del pipeline: corrección de perspectiva.
 *
 * Las esquinas se guardan relativas a la imagen de entrada (0 a 1), que
 * es la imagen ya recortada; así la operación funciona igual sobre la
 * vista previa reducida que a resolución completa. Se convierten a
 * píxeles, se calcula el rectángulo de salida y la homografía H que lleva
 * el cuadrilátero a ese rectángulo, y se aplica por mapeo inverso.
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {{corners: Array<[number, number]>, interpolation: string}} params
 *   Esquinas relativas (sup. izq., sup. der., inf. der., inf. izq.) e interpolación.
 * @returns {ImageBuffer} Imagen rectificada.
 * @throws {RangeError} Si el cuadrilátero no es convexo.
 */
export function rectifyPerspective(buffer, { corners, interpolation }) {
  const quad = corners.map(([x, y]) => [x * buffer.width, y * buffer.height]);
  if (!isConvexQuad(quad)) {
    throw new RangeError('Las esquinas de la perspectiva deben formar un cuadrilátero convexo.');
  }
  const { width, height } = rectifiedSize(quad);
  const rectangle = [[0, 0], [width, 0], [width, height], [0, height]];
  return applyHomography(buffer, homographyFromPoints(quad, rectangle), width, height, interpolation);
}

/**
 * Lleva un punto del rectángulo unitario al cuadrilátero con la homografía
 * inversa de la corrección. La usa la herramienta para dibujar la
 * rejilla: sus líneas son las imágenes proyectivas de una rejilla regular
 * y convergen hacia los puntos de fuga.
 *
 * @param {Array<[number, number]>} corners Esquinas del cuadrilátero.
 * @returns {(u: number, v: number) => {x: number, y: number}} Función del rectángulo unitario al cuadrilátero.
 */
export function quadMapping(corners) {
  const matrix = homographyFromPoints(IDENTITY_CORNERS, corners);
  return (u, v) => applyToPoint(matrix, u, v);
}
