/**
 * Mapa de normales a partir de la luminancia.
 *
 * La imagen se interpreta como un campo de alturas: los píxeles claros
 * son altos y los oscuros, bajos. La normal de esa superficie en cada
 * píxel se obtiene de su gradiente, calculado con los mismos operadores
 * de Sobel que detectan bordes (sección 6.5 de docs/tecnicas.md).
 */
import { CHANNELS, ImageBuffer } from '../core/ImageBuffer.js';
import { convolveChannel, luminanceMap } from '../filters/convolution.js';
import { SOBEL_X, SOBEL_Y } from '../filters/kernels.js';
import { CHANNEL_MAX, clampByte } from '../utils/clamp.js';

/**
 * @typedef {object} NormalMap
 * @property {number} width
 * @property {number} height
 * @property {Float32Array} nx Componente x de la normal unitaria de cada píxel.
 * @property {Float32Array} ny Componente y.
 * @property {Float32Array} nz Componente z (hacia el observador).
 */

/** Normales ya calculadas por buffer de entrada; se liberan junto con el buffer. */
const cache = new WeakMap();

/**
 * Campo de alturas normalizado a [0, 1].
 *
 * Fórmula: h(x, y) = Y(x, y) / 255,  con Y la luma BT.601
 *
 * @param {ImageBuffer} buffer
 * @returns {Float32Array}
 */
export function heightField(buffer) {
  const heights = luminanceMap(buffer);
  for (let p = 0; p < heights.length; p++) {
    heights[p] /= CHANNEL_MAX;
  }
  return heights;
}

/**
 * Normales de la superficie definida por el campo de alturas.
 *
 * Fórmulas:
 *   dx = Sobel_X ∗ h,   dy = Sobel_Y ∗ h
 *   N = normalizar( (−dx · fuerza, −dy · fuerza, 1) )
 *
 * Una pendiente que sube hacia +x inclina la normal hacia −x: la
 * superficie "mira" en sentido contrario al gradiente. Con fuerza 0 todas
 * las normales son (0, 0, 1) y la imagen se ve plana.
 *
 * El resultado se guarda en caché por buffer de entrada y fuerza: al mover
 * la luz, la entrada no cambia y las normales no se recalculan.
 *
 * @param {ImageBuffer} buffer Imagen de la que se derivan las alturas.
 * @param {number} strength Fuerza del relieve (ya ajustada a la escala).
 * @returns {NormalMap}
 */
export function computeNormals(buffer, strength) {
  const cached = cache.get(buffer);
  if (cached && cached.strength === strength) {
    return cached.normals;
  }
  const { width, height } = buffer;
  const heights = heightField(buffer);
  const dx = convolveChannel(heights, width, height, SOBEL_X);
  const dy = convolveChannel(heights, width, height, SOBEL_Y);

  const nx = new Float32Array(width * height);
  const ny = new Float32Array(width * height);
  const nz = new Float32Array(width * height);
  for (let p = 0; p < nx.length; p++) {
    const x = -dx[p] * strength;
    const y = -dy[p] * strength;
    const inverseLength = 1 / Math.sqrt(x * x + y * y + 1);
    nx[p] = x * inverseLength;
    ny[p] = y * inverseLength;
    nz[p] = inverseLength;
  }
  const normals = { width, height, nx, ny, nz };
  cache.set(buffer, { strength, normals });
  return normals;
}

/**
 * Codifica el mapa de normales como color, la convención estándar de los
 * mapas de normales: cada componente de [−1, 1] se lleva a [0, 255].
 * Una superficie plana (0, 0, 1) se ve azul lavanda (128, 128, 255).
 *
 * Fórmula: (R, G, B) = 255 · (N + 1) / 2
 *
 * @param {NormalMap} normals
 * @param {ImageBuffer} source Imagen de la que se copia el alfa.
 * @returns {ImageBuffer}
 */
export function normalsToImage({ width, height, nx, ny, nz }, source) {
  const output = new ImageBuffer(width, height, null, source.borderMode);
  const target = output.data;
  for (let p = 0, i = 0; p < nx.length; p++, i += CHANNELS) {
    target[i] = clampByte((CHANNEL_MAX * (nx[p] + 1)) / 2);
    target[i + 1] = clampByte((CHANNEL_MAX * (ny[p] + 1)) / 2);
    target[i + 2] = clampByte((CHANNEL_MAX * (nz[p] + 1)) / 2);
    target[i + 3] = source.data[i + 3];
  }
  return output;
}
