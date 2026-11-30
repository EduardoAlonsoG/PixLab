/**
 * Convolución espacial: el valor de salida de cada píxel es una suma
 * ponderada de su vecindad, con los pesos de una matriz kernel.
 *
 *          r    r
 * G(x,y) = Σ    Σ   K(i,j) · I(x+i, y+j)
 *         j=−r i=−r
 *
 * resultado = G / divisor + sesgo
 *
 * Nota: la fórmula usa I(x+i, y+j), que estrictamente es una correlación;
 * la convolución matemática invierte el kernel, I(x−i, y−j). Para kernels
 * simétricos (caja, gaussiano, enfoque, laplaciano) ambas coinciden; para
 * Sobel y relieve, invertir el kernel solo cambia el signo de la respuesta.
 *
 * Todas las funciones leen de la imagen de entrada y escriben en un buffer
 * nuevo. Escribir en el mismo arreglo del que se lee contaminaría el
 * cálculo de los píxeles siguientes con valores ya filtrados.
 *
 * Bordes: extensión del píxel del borde (clamp). Canal alfa: se copia.
 */
import { CHANNELS, ImageBuffer } from '../core/ImageBuffer.js';
import { clamp, clampByte } from '../utils/clamp.js';
import { LUMA_BT601, hsvToRgb, luminance } from './color.js';
import { KERNELS, SOBEL_X, SOBEL_Y, gaussianWeights1D } from './kernels.js';

const FULL_TURN_DEGREES = 360;
const DEGREES_PER_RADIAN = 180 / Math.PI;

/** Mayor valor de un canal de 8 bits, para normalizar la magnitud del gradiente. */
const MAX_CHANNEL = 255;

/** Modos de visualización del detector de bordes de Sobel. */
export const SobelMode = Object.freeze({
  MAGNITUDE: 'magnitude',
  DIRECTION: 'direction',
});

/**
 * Tabla de índices acotados para el manejo de bordes por extensión: la
 * entrada k corresponde a la coordenada k − radio, llevada a [0, n − 1].
 * Precalcularla evita una comparación por vecino en el ciclo interno.
 *
 * Fórmula: tabla[k] = clamp(k − r, 0, n − 1),   0 ≤ k < n + 2r
 *
 * @param {number} length Ancho o alto de la imagen.
 * @param {number} radius Radio del kernel.
 * @returns {Int32Array}
 */
function clampedCoordinates(length, radius) {
  const table = new Int32Array(length + 2 * radius);
  for (let k = 0; k < table.length; k++) {
    table[k] = clamp(k - radius, 0, length - 1);
  }
  return table;
}

/**
 * Valida un kernel cuadrado de lado impar.
 *
 * @param {number} size Lado declarado.
 * @param {ArrayLike<number>} weights Pesos.
 * @returns {number} Radio r = (lado − 1) / 2.
 */
function kernelRadius(size, weights) {
  if (!Number.isInteger(size) || size < 1 || size % 2 === 0 || weights.length !== size * size) {
    throw new RangeError(`El kernel debe ser cuadrado de lado impar; se recibió ${size}×${size} con ${weights.length} pesos.`);
  }
  return (size - 1) / 2;
}

/**
 * Divisor por omisión: la suma de los pesos, para que un kernel de
 * promedio conserve el brillo; 1 si la suma es 0 (detectores de bordes).
 *
 * @param {ArrayLike<number>} weights
 * @returns {number}
 */
function defaultDivisor(weights) {
  let sum = 0;
  for (let i = 0; i < weights.length; i++) {
    sum += weights[i];
  }
  return sum !== 0 ? sum : 1;
}

/**
 * Motor genérico de convolución sobre los canales R, G y B, con un
 * recorrido explícito de la vecindad de cada píxel contra el kernel.
 * Soporta kernels de cualquier lado impar (3×3, 5×5, 7×7…).
 *
 * Fórmula: C'(x, y) = clamp( Σⱼ Σᵢ K(i, j) · C(x+i, y+j) / divisor + sesgo )
 *
 * Costo: O(ancho · alto · lado²) multiplicaciones por canal.
 *
 * @param {ImageBuffer} buffer Imagen de entrada; nunca se modifica.
 * @param {import('./kernels.js').Kernel} kernel Kernel con sus pesos.
 * @returns {ImageBuffer}
 */
export function convolve(buffer, { size, weights, divisor = defaultDivisor(weights), bias = 0 }) {
  const radius = kernelRadius(size, weights);
  const { width, height } = buffer;
  const source = buffer.data;
  const output = new ImageBuffer(width, height, null, buffer.borderMode);
  const target = output.data;
  const columns = clampedCoordinates(width, radius);
  const rows = clampedCoordinates(height, radius);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let j = 0; j < size; j++) {
        // rows[y + j] es la fila y + (j − r), ya acotada al borde
        const rowStart = rows[y + j] * width;
        for (let i = 0; i < size; i++) {
          const weight = weights[j * size + i];
          if (weight !== 0) {
            const index = (rowStart + columns[x + i]) * CHANNELS;
            red += weight * source[index];
            green += weight * source[index + 1];
            blue += weight * source[index + 2];
          }
        }
      }
      const out = (y * width + x) * CHANNELS;
      target[out] = clampByte(red / divisor + bias);
      target[out + 1] = clampByte(green / divisor + bias);
      target[out + 2] = clampByte(blue / divisor + bias);
      target[out + 3] = source[out + 3];
    }
  }
  return output;
}

/**
 * Convolución separable: cuando el kernel es el producto exterior de dos
 * vectores, K(i, j) = h(i) · v(j), la suma doble se descompone en dos
 * pasadas 1D: primero horizontal y luego vertical sobre el resultado.
 *
 * Fórmulas:
 *   T(x, y)  = Σᵢ h(i) · I(x+i, y)          (pasada horizontal)
 *   C'(x, y) = Σⱼ v(j) · T(x, y+j)          (pasada vertical)
 *
 * El costo baja de O(lado²) a O(2·lado) por píxel. El resultado
 * intermedio se guarda en punto flotante para no redondear dos veces.
 *
 * @param {ImageBuffer} buffer Imagen de entrada; nunca se modifica.
 * @param {ArrayLike<number>} horizontal Pesos h, longitud impar.
 * @param {ArrayLike<number>} vertical Pesos v, longitud impar.
 * @returns {ImageBuffer}
 */
export function convolveSeparable(buffer, horizontal, vertical) {
  const { width, height } = buffer;
  const source = buffer.data;
  const horizontalRadius = (horizontal.length - 1) / 2;
  const verticalRadius = (vertical.length - 1) / 2;
  const columns = clampedCoordinates(width, horizontalRadius);
  const rows = clampedCoordinates(height, verticalRadius);
  const divisor = defaultDivisor(horizontal) * defaultDivisor(vertical);

  // Pasada horizontal: tres canales en punto flotante
  const partial = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const rowStart = y * width;
    for (let x = 0; x < width; x++) {
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let i = 0; i < horizontal.length; i++) {
        const index = (rowStart + columns[x + i]) * CHANNELS;
        red += horizontal[i] * source[index];
        green += horizontal[i] * source[index + 1];
        blue += horizontal[i] * source[index + 2];
      }
      const out = (rowStart + x) * 3;
      partial[out] = red;
      partial[out + 1] = green;
      partial[out + 2] = blue;
    }
  }

  // Pasada vertical sobre el resultado intermedio
  const output = new ImageBuffer(width, height, null, buffer.borderMode);
  const target = output.data;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let j = 0; j < vertical.length; j++) {
        const index = (rows[y + j] * width + x) * 3;
        red += vertical[j] * partial[index];
        green += vertical[j] * partial[index + 1];
        blue += vertical[j] * partial[index + 2];
      }
      const out = (y * width + x) * CHANNELS;
      target[out] = clampByte(red / divisor);
      target[out + 1] = clampByte(green / divisor);
      target[out + 2] = clampByte(blue / divisor);
      target[out + 3] = source[out + 3];
    }
  }
  return output;
}

/**
 * Operación del pipeline: aplica un kernel del catálogo con el motor genérico.
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {{kernel: string}} params Clave del kernel en KERNELS.
 * @returns {ImageBuffer}
 */
export function applyKernel(buffer, { kernel }) {
  const definition = KERNELS[kernel];
  if (!definition) {
    throw new RangeError(`Kernel desconocido: ${kernel}`);
  }
  return convolve(buffer, definition);
}

/**
 * Operación del pipeline: desenfoque gaussiano de σ arbitraria, aplicado
 * como convolución separable con el vector gaussiano normalizado.
 *
 * Fórmula: C' = g_σ ∗ (g_σ ∗ C)ᵀ, con g_σ(i) ∝ e^(−i² / (2σ²)) y radio ⌈3σ⌉
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {{sigma: number}} params Desviación estándar en píxeles.
 * @returns {ImageBuffer}
 */
export function gaussianBlur(buffer, { sigma }) {
  const weights = gaussianWeights1D(sigma);
  return convolveSeparable(buffer, weights, weights);
}

/**
 * Mapa de luminancia BT.601 en punto flotante, un valor por píxel.
 *
 * Fórmula: Y = 0.299·R + 0.587·G + 0.114·B
 *
 * @param {ImageBuffer} buffer
 * @returns {Float32Array}
 */
export function luminanceMap(buffer) {
  const data = buffer.data;
  const map = new Float32Array(buffer.width * buffer.height);
  for (let p = 0, i = 0; p < map.length; p++, i += CHANNELS) {
    map[p] = luminance(data[i], data[i + 1], data[i + 2], LUMA_BT601);
  }
  return map;
}

/**
 * Convolución de un solo canal en punto flotante, sin divisor, sesgo ni
 * acotamiento: conserva el signo y la magnitud de la respuesta, que es lo
 * que necesitan los operadores de derivada.
 *
 * Fórmula: G(x, y) = Σⱼ Σᵢ K(i, j) · I(x+i, y+j)
 *
 * @param {Float32Array} values Canal de entrada, width · height valores.
 * @param {number} width
 * @param {number} height
 * @param {import('./kernels.js').Kernel} kernel
 * @returns {Float32Array}
 */
export function convolveChannel(values, width, height, { size, weights }) {
  const radius = kernelRadius(size, weights);
  const columns = clampedCoordinates(width, radius);
  const rows = clampedCoordinates(height, radius);
  const result = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let j = 0; j < size; j++) {
        const rowStart = rows[y + j] * width;
        for (let i = 0; i < size; i++) {
          const weight = weights[j * size + i];
          if (weight !== 0) {
            sum += weight * values[rowStart + columns[x + i]];
          }
        }
      }
      result[y * width + x] = sum;
    }
  }
  return result;
}

/**
 * Gradiente de la luminancia con los operadores de Sobel: Gx responde a
 * los cambios horizontales y Gy a los verticales. Se devuelve con signo,
 * sin acotar, para que lo reutilicen tanto la detección de bordes como el
 * cálculo de normales de la iluminación.
 *
 * Fórmulas: Gx = Sobel_X ∗ Y,   Gy = Sobel_Y ∗ Y
 *
 * @param {ImageBuffer} buffer
 * @returns {{gx: Float32Array, gy: Float32Array}}
 */
export function sobelGradient(buffer) {
  const map = luminanceMap(buffer);
  return {
    gx: convolveChannel(map, buffer.width, buffer.height, SOBEL_X),
    gy: convolveChannel(map, buffer.width, buffer.height, SOBEL_Y),
  };
}

/**
 * Operación del pipeline: detección de bordes de Sobel.
 *
 * Modo magnitud (escala de grises):
 *   G = √(Gx² + Gy²),   C' = clamp(G)
 *
 * Modo dirección (color): la dirección del gradiente se codifica como
 * matiz y la magnitud como valor, en HSV:
 *   θ = atan2(Gy, Gx),   H = θ en grados [0, 360),   S = 1,   V = min(G / 255, 1)
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {{mode?: string}} [params] Uno de SobelMode.
 * @returns {ImageBuffer}
 */
export function sobel(buffer, { mode = SobelMode.MAGNITUDE } = {}) {
  const { gx, gy } = sobelGradient(buffer);
  const output = new ImageBuffer(buffer.width, buffer.height, null, buffer.borderMode);
  const target = output.data;
  const source = buffer.data;

  for (let p = 0, i = 0; p < gx.length; p++, i += CHANNELS) {
    const magnitude = Math.sqrt(gx[p] * gx[p] + gy[p] * gy[p]);
    if (mode === SobelMode.DIRECTION) {
      const hue = (Math.atan2(gy[p], gx[p]) * DEGREES_PER_RADIAN + FULL_TURN_DEGREES) % FULL_TURN_DEGREES;
      const { r, g, b } = hsvToRgb(hue, 1, Math.min(magnitude / MAX_CHANNEL, 1));
      target[i] = clampByte(r);
      target[i + 1] = clampByte(g);
      target[i + 2] = clampByte(b);
    } else {
      const value = clampByte(magnitude);
      target[i] = value;
      target[i + 1] = value;
      target[i + 2] = value;
    }
    target[i + 3] = source[i + 3];
  }
  return output;
}
