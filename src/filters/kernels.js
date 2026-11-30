/**
 * Catálogo de matrices kernel para convolución y generador de kernels
 * gaussianos.
 *
 * Cada kernel se guarda como un arreglo plano de size × size pesos en
 * orden por filas. `divisor` y `bias` son opcionales: por omisión el
 * divisor es la suma de los pesos (o 1 si suma 0) y el sesgo es 0.
 */

/**
 * @typedef {object} Kernel
 * @property {string} label Nombre para la interfaz.
 * @property {number} size Lado del kernel (impar).
 * @property {number[]} weights Pesos en orden por filas.
 * @property {number} [divisor] Divisor del resultado.
 * @property {number} [bias] Sesgo sumado tras dividir.
 */

/** Múltiplo de σ que cubre prácticamente toda la campana (99.7 % de la masa). */
const GAUSSIAN_RADIUS_SIGMAS = 3;

/**
 * Radio del kernel gaussiano para una σ dada: más allá de 3σ los pesos
 * son despreciables.
 *
 * Fórmula: radio = ⌈3σ⌉,  lado = 2·radio + 1
 *
 * @param {number} sigma Desviación estándar, en píxeles.
 * @returns {number}
 */
export function gaussianRadius(sigma) {
  return Math.ceil(GAUSSIAN_RADIUS_SIGMAS * sigma);
}

/**
 * Kernel gaussiano 2D generado a partir de la función de densidad, no
 * escrito a mano.
 *
 * Fórmula: K(i, j) = (1 / (2πσ²)) · e^(−(i² + j²) / (2σ²)),   −r ≤ i, j ≤ r
 *
 * Los pesos se normalizan para sumar 1: el kernel truncado no suma
 * exactamente 1, y sin normalizar la imagen se oscurecería.
 *
 * @param {number} sigma Desviación estándar, en píxeles.
 * @param {number} [radius] Radio del kernel; por omisión ⌈3σ⌉.
 * @returns {Kernel}
 */
export function gaussianKernel(sigma, radius = gaussianRadius(sigma)) {
  const size = 2 * radius + 1;
  const weights = [];
  const normalization = 1 / (2 * Math.PI * sigma * sigma);
  for (let j = -radius; j <= radius; j++) {
    for (let i = -radius; i <= radius; i++) {
      weights.push(normalization * Math.exp(-(i * i + j * j) / (2 * sigma * sigma)));
    }
  }
  const sum = weights.reduce((total, weight) => total + weight, 0);
  return {
    label: `Gaussiano ${size}×${size} (σ = ${sigma})`,
    size,
    weights: weights.map((weight) => weight / sum),
    divisor: 1,
  };
}

/**
 * Vector gaussiano 1D normalizado. El kernel 2D es el producto exterior
 * de dos de estos vectores, K(i, j) = g(i)·g(j), porque
 * e^(−(i² + j²)/(2σ²)) = e^(−i²/(2σ²)) · e^(−j²/(2σ²)): el gaussiano es
 * separable.
 *
 * Fórmula: g(i) = e^(−i² / (2σ²)) / Σ e^(−k² / (2σ²)),   −r ≤ i ≤ r
 *
 * @param {number} sigma Desviación estándar, en píxeles.
 * @param {number} [radius] Radio; por omisión ⌈3σ⌉.
 * @returns {number[]}
 */
export function gaussianWeights1D(sigma, radius = gaussianRadius(sigma)) {
  const weights = [];
  for (let i = -radius; i <= radius; i++) {
    weights.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  }
  const sum = weights.reduce((total, weight) => total + weight, 0);
  return weights.map((weight) => weight / sum);
}

/** Gris medio: sesgo que centra las respuestas con signo, como las del laplaciano. */
const MID_GRAY_BIAS = 128;

/** Catálogo de kernels de la especificación (CLAUDE.md, sección 4.4). */
export const KERNELS = Object.freeze({
  box3: Object.freeze({
    label: 'Desenfoque de caja 3×3',
    size: 3,
    weights: Object.freeze([1, 1, 1, 1, 1, 1, 1, 1, 1]),
  }),
  gaussian3: Object.freeze({
    label: 'Desenfoque gaussiano 3×3',
    size: 3,
    weights: Object.freeze([1, 2, 1, 2, 4, 2, 1, 2, 1]),
  }),
  // Generado con la función de densidad, no escrito a mano (σ = 1, radio 2)
  gaussian5: Object.freeze({
    ...gaussianKernel(1, 2),
    label: 'Desenfoque gaussiano 5×5',
  }),
  sharpen: Object.freeze({
    label: 'Enfoque',
    size: 3,
    weights: Object.freeze([0, -1, 0, -1, 5, -1, 0, -1, 0]),
  }),
  emboss: Object.freeze({
    label: 'Relieve',
    size: 3,
    weights: Object.freeze([-2, -1, 0, -1, 1, 1, 0, 1, 2]),
  }),
  laplacian: Object.freeze({
    label: 'Laplaciano',
    size: 3,
    weights: Object.freeze([0, 1, 0, 1, -4, 1, 0, 1, 0]),
    // Suma 0: sin sesgo, las respuestas negativas se perderían al acotar en 0
    bias: MID_GRAY_BIAS,
  }),
});

/** Operador de Sobel en x: derivada horizontal con suavizado vertical. */
export const SOBEL_X = Object.freeze({
  size: 3,
  weights: Object.freeze([-1, 0, 1, -2, 0, 2, -1, 0, 1]),
});

/** Operador de Sobel en y: derivada vertical con suavizado horizontal. */
export const SOBEL_Y = Object.freeze({
  size: 3,
  weights: Object.freeze([-1, -2, -1, 0, 0, 0, 1, 2, 1]),
});
