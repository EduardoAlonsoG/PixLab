/**
 * Ruido fractal por desplazamiento del punto medio (algoritmo
 * diamante-cuadrado) y su mezcla con la imagen.
 *
 * El campo generado es un fractal aleatorio: su rugosidad la controla el
 * exponente de Hurst H, que fija cómo decae la amplitud de los detalles al
 * subdividir, y que se relaciona con la dimensión fractal de la superficie
 * por D = 3 − H.
 */
import { CHANNELS, ImageBuffer } from '../core/ImageBuffer.js';
import { CHANNEL_MAX, clampByte } from '../utils/clamp.js';

/** Modos de mezcla del ruido con la imagen. */
export const NoiseBlend = Object.freeze({
  /** Superposición: contrasta, oscurece lo oscuro y aclara lo claro (grano). */
  OVERLAY: 'overlay',
  /** Multiplicación: solo oscurece. */
  MULTIPLY: 'multiply',
  /** Pantalla: solo aclara. */
  SCREEN: 'screen',
});

/** Parámetros por omisión. */
export const DEFAULT_NOISE = Object.freeze({
  hurst: 0.6,
  intensity: 0.5,
  mode: NoiseBlend.OVERLAY,
  seed: 1,
});

/** Exponente máximo de la rejilla: 2¹¹ + 1 = 2049 puntos por lado (16 MB en punto flotante). */
const MAX_GRID_EXPONENT = 11;

/** Exponente mínimo de la rejilla: 2² + 1 = 5 puntos por lado. */
const MIN_GRID_EXPONENT = 2;

/** Último campo generado, para no regenerarlo si solo cambian la intensidad o el modo. */
let cachedField = { key: null, field: null };

/**
 * Generador pseudoaleatorio con semilla (mulberry32): la misma semilla
 * produce siempre la misma secuencia, de modo que el ruido no cambia entre
 * recálculos del pipeline.
 *
 * @param {number} seed Semilla entera.
 * @returns {() => number} Uniforme en [0, 1).
 */
export function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Lado de la rejilla para una imagen: la menor potencia de 2 que cubre su
 * lado mayor, más 1, acotada a [5, 2049].
 *
 * Fórmula: lado = 2^k + 1,  k = clamp(⌈log₂(lado mayor)⌉, 2, 11)
 *
 * @param {number} longSide Lado mayor de la imagen a resolución completa.
 * @returns {number}
 */
export function gridSizeFor(longSide) {
  const exponent = Math.min(MAX_GRID_EXPONENT, Math.max(MIN_GRID_EXPONENT, Math.ceil(Math.log2(longSide))));
  return 2 ** exponent + 1;
}

/**
 * Algoritmo diamante-cuadrado sobre una rejilla de (2ⁿ + 1)²:
 *
 *   1. Las cuatro esquinas toman valores aleatorios.
 *   2. Paso diamante: el centro de cada cuadrado es el promedio de sus
 *      cuatro esquinas más un desplazamiento aleatorio en [−aᵢ, aᵢ].
 *   3. Paso cuadrado: el centro de cada rombo (punto medio de cada arista)
 *      es el promedio de sus vecinos (3 en el borde, 4 dentro) más un
 *      desplazamiento aleatorio en [−aᵢ, aᵢ].
 *   4. Se reduce la amplitud y se repite con la mitad de paso.
 *
 * Amplitud en la iteración i: aᵢ = a₀ · 2^(−i·H)
 *
 * Con H cercano a 0 los detalles finos conservan casi toda la amplitud y
 * la superficie es muy rugosa (D cercano a 3); con H cercano a 1 se
 * atenúan rápido y la superficie es suave (D cercano a 2).
 *
 * El resultado se normaliza a [0, 1] por mínimo y máximo.
 *
 * @param {number} size Lado de la rejilla, 2ⁿ + 1.
 * @param {number} hurst Exponente de Hurst H en [0, 1].
 * @param {() => number} random Generador uniforme en [0, 1).
 * @returns {Float32Array} Alturas en orden por filas, size × size valores.
 */
export function diamondSquare(size, hurst, random) {
  const grid = new Float32Array(size * size);
  const last = size - 1;
  const offset = (amplitude) => (2 * random() - 1) * amplitude;

  grid[0] = offset(1);
  grid[last] = offset(1);
  grid[last * size] = offset(1);
  grid[last * size + last] = offset(1);

  const decay = 2 ** -hurst;
  let amplitude = 1;
  for (let step = last; step > 1; step /= 2) {
    const half = step / 2;

    // Paso diamante: centro de cada cuadrado de lado `step`
    for (let y = half; y < size; y += step) {
      for (let x = half; x < size; x += step) {
        const average = (grid[(y - half) * size + x - half] + grid[(y - half) * size + x + half] +
          grid[(y + half) * size + x - half] + grid[(y + half) * size + x + half]) / 4;
        grid[y * size + x] = average + offset(amplitude);
      }
    }

    // Paso cuadrado: puntos medios de las aristas, en filas alternas
    for (let y = 0; y < size; y += half) {
      for (let x = (y / half) % 2 === 0 ? half : 0; x < size; x += step) {
        let sum = 0;
        let count = 0;
        for (const [nx, ny] of [[x - half, y], [x + half, y], [x, y - half], [x, y + half]]) {
          if (nx >= 0 && ny >= 0 && nx < size && ny < size) {
            sum += grid[ny * size + nx];
            count++;
          }
        }
        grid[y * size + x] = sum / count + offset(amplitude);
      }
    }
    amplitude *= decay;
  }

  let min = Infinity;
  let max = -Infinity;
  for (const value of grid) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const range = max - min || 1;
  for (let i = 0; i < grid.length; i++) {
    grid[i] = (grid[i] - min) / range;
  }
  return grid;
}

/**
 * Campo de ruido con caché: si el tamaño, H y la semilla no cambian, se
 * reutiliza el último campo generado.
 *
 * @param {number} size Lado de la rejilla.
 * @param {number} hurst Exponente de Hurst.
 * @param {number} seed Semilla.
 * @returns {Float32Array}
 */
export function noiseField(size, hurst, seed) {
  const key = `${size}|${hurst}|${seed}`;
  if (cachedField.key !== key) {
    cachedField = { key, field: diamondSquare(size, hurst, createRandom(seed)) };
  }
  return cachedField.field;
}

/**
 * Valor del campo en coordenadas continuas de la rejilla, por
 * interpolación bilineal de los cuatro puntos vecinos.
 *
 * @param {Float32Array} field Campo de lado `size`.
 * @param {number} size
 * @param {number} gx Columna real en [0, size − 1].
 * @param {number} gy Fila real en [0, size − 1].
 * @returns {number}
 */
export function sampleField(field, size, gx, gy) {
  const x0 = Math.min(size - 2, Math.floor(gx));
  const y0 = Math.min(size - 2, Math.floor(gy));
  const fx = gx - x0;
  const fy = gy - y0;
  const i = y0 * size + x0;
  return (1 - fx) * (1 - fy) * field[i] + fx * (1 - fy) * field[i + 1] +
    (1 - fx) * fy * field[i + size] + fx * fy * field[i + size + 1];
}

/**
 * Modos de mezcla de un valor base b con el ruido n, ambos en [0, 1].
 *
 * Fórmulas:
 *   multiplicación: b · n
 *   pantalla:       1 − (1 − b)(1 − n)
 *   superposición:  2·b·n                si b < ½
 *                   1 − 2(1 − b)(1 − n)  si b ≥ ½
 *
 * @param {number} base Canal de la imagen en [0, 1].
 * @param {number} noise Valor del ruido en [0, 1].
 * @param {string} mode Uno de NoiseBlend.
 * @returns {number}
 */
export function blendNoise(base, noise, mode) {
  if (mode === NoiseBlend.MULTIPLY) {
    return base * noise;
  }
  if (mode === NoiseBlend.SCREEN) {
    return 1 - (1 - base) * (1 - noise);
  }
  return base < 0.5 ? 2 * base * noise : 1 - 2 * (1 - base) * (1 - noise);
}

/**
 * Operación del pipeline: genera (o reutiliza) el campo fractal y lo
 * mezcla con la imagen.
 *
 * El campo se muestrea en coordenadas relativas al lado mayor de la
 * imagen, de modo que el ruido es isótropo (no se estira en imágenes
 * apaisadas) y es el mismo en la vista previa reducida y a resolución
 * completa. El tamaño de la rejilla depende de la resolución completa,
 * que se recupera con la escala del contexto.
 *
 * Fórmula por canal: C' = 255 · ( b + α · (mezcla(b, n) − b) ),   b = C / 255
 * donde α es la intensidad: con α = 0 la imagen no cambia y con α = 1 se
 * aplica la mezcla completa.
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {typeof DEFAULT_NOISE} params Exponente de Hurst, intensidad, modo y semilla.
 * @param {{scale?: number}} [context] Escala respecto a la imagen original.
 * @returns {ImageBuffer}
 */
export function applyNoise(buffer, params, { scale = 1 } = {}) {
  const { width, height } = buffer;
  const longSide = Math.max(width, height);
  const size = gridSizeFor(longSide / scale);
  const field = noiseField(size, params.hurst, params.seed);
  const toGrid = (size - 1) / longSide;

  const source = buffer.data;
  const output = new ImageBuffer(width, height, null, buffer.borderMode);
  const target = output.data;
  const { intensity, mode } = params;
  for (let y = 0, i = 0; y < height; y++) {
    const gy = (y + 0.5) * toGrid;
    for (let x = 0; x < width; x++, i += CHANNELS) {
      const noise = sampleField(field, size, (x + 0.5) * toGrid, gy);
      for (let channel = 0; channel < 3; channel++) {
        const base = source[i + channel] / CHANNEL_MAX;
        target[i + channel] = clampByte(CHANNEL_MAX * (base + intensity * (blendNoise(base, noise, mode) - base)));
      }
      target[i + 3] = source[i + 3];
    }
  }
  return output;
}
