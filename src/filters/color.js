/**
 * Filtros de color: operaciones puntuales.
 *
 * En una operación puntual el valor de salida de un píxel depende
 * únicamente de su propio valor de entrada, no de sus vecinos ni de su
 * posición. Todas las funciones son puras: reciben un ImageBuffer y
 * devuelven uno nuevo; el canal alfa se copia sin cambios.
 */
import { CHANNELS, ImageBuffer } from '../core/ImageBuffer.js';
import { CHANNEL_MAX, clamp, clampByte } from '../utils/clamp.js';

/** Número de niveles distintos de un canal de 8 bits. */
const CHANNEL_LEVELS = 256;

/** Gris medio: punto fijo del ajuste de contraste. */
const MID_GRAY = 128;

/** Constante de la fórmula de contraste: el denominador 259 − c nunca se anula para c ≤ 255. */
const CONTRAST_CONSTANT = 259;

/** Rango admitido para los parámetros de brillo y contraste. */
export const ADJUSTMENT_RANGE = Object.freeze({ min: -255, max: 255 });

/** Rango admitido de niveles por canal en la posterización. */
export const POSTERIZE_RANGE = Object.freeze({ min: 2, max: CHANNEL_LEVELS });

/** Rango admitido para el ajuste de saturación, en porcentaje. */
export const SATURATION_RANGE = Object.freeze({ min: -100, max: 100 });

/** Amplitud en grados de cada sector del hexágono de matiz HSV. */
const HUE_SECTOR_DEGREES = 60;

/** Vuelta completa del matiz, en grados. */
const FULL_TURN_DEGREES = 360;

/** Coeficientes de luminancia ITU-R BT.601 (video de definición estándar). */
export const LUMA_BT601 = Object.freeze({ r: 0.299, g: 0.587, b: 0.114 });

/** Coeficientes de luminancia ITU-R BT.709 (HDTV y sRGB). */
export const LUMA_BT709 = Object.freeze({ r: 0.2126, g: 0.7152, b: 0.0722 });

/** Promedio aritmético simple: pondera igual los tres canales. */
export const LUMA_AVERAGE = Object.freeze({ r: 1 / 3, g: 1 / 3, b: 1 / 3 });

/** Variantes de escala de grises disponibles, por nombre. */
export const GRAYSCALE_STANDARDS = Object.freeze({
  bt601: LUMA_BT601,
  bt709: LUMA_BT709,
  average: LUMA_AVERAGE,
});

/**
 * Crea un buffer vacío con las mismas dimensiones y modo de borde.
 *
 * @param {ImageBuffer} source Buffer de referencia.
 * @returns {ImageBuffer}
 */
function createOutput(source) {
  return new ImageBuffer(source.width, source.height, null, source.borderMode);
}

/**
 * Luminancia como suma ponderada de los canales.
 *
 * Fórmula: Y = wr·R + wg·G + wb·B
 *
 * @param {number} r Canal rojo.
 * @param {number} g Canal verde.
 * @param {number} b Canal azul.
 * @param {{r: number, g: number, b: number}} [weights=LUMA_BT601] Coeficientes.
 * @returns {number} Luminancia real, sin redondear.
 */
export function luminance(r, g, b, weights = LUMA_BT601) {
  return weights.r * r + weights.g * g + weights.b * b;
}

/**
 * Escala de grises por luminancia ponderada. Los coeficientes reflejan la
 * sensibilidad del ojo, mayor al verde y menor al azul; el promedio simple
 * ignora esa diferencia y produce un gris perceptualmente incorrecto.
 *
 * Fórmulas:
 *   BT.601:   Y = 0.299·R + 0.587·G + 0.114·B
 *   BT.709:   Y = 0.2126·R + 0.7152·G + 0.0722·B
 *   Promedio: Y = (R + G + B) / 3
 *   R' = G' = B' = Y
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {{standard?: 'bt601'|'bt709'|'average'}} [params]
 * @returns {ImageBuffer}
 */
export function grayscale(buffer, { standard = 'bt601' } = {}) {
  const weights = GRAYSCALE_STANDARDS[standard];
  if (!weights) {
    throw new RangeError(`Variante de escala de grises desconocida: ${standard}`);
  }
  const source = buffer.data;
  const output = createOutput(buffer);
  const target = output.data;

  for (let i = 0; i < source.length; i += CHANNELS) {
    const y = clampByte(luminance(source[i], source[i + 1], source[i + 2], weights));
    target[i] = y;
    target[i + 1] = y;
    target[i + 2] = y;
    target[i + 3] = source[i + 3];
  }
  return output;
}

/** Matriz de color del tono sepia: cada fila produce un canal de salida. */
export const SEPIA_MATRIX = Object.freeze([
  Object.freeze([0.393, 0.769, 0.189]),
  Object.freeze([0.349, 0.686, 0.168]),
  Object.freeze([0.272, 0.534, 0.131]),
]);

/**
 * Transformación lineal del espacio RGB con una matriz 3x3: el color de
 * cada píxel se trata como vector columna y se multiplica por la matriz.
 *
 * Fórmula:
 *   [R']   [m00 m01 m02]   [R]
 *   [G'] = [m10 m11 m12] · [G]
 *   [B']   [m20 m21 m22]   [B]
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {ReadonlyArray<ReadonlyArray<number>>} matrix Matriz 3x3 por filas.
 * @returns {ImageBuffer}
 */
export function applyColorMatrix(buffer, matrix) {
  // Los coeficientes se extraen una vez fuera del ciclo
  const [[m00, m01, m02], [m10, m11, m12], [m20, m21, m22]] = matrix;
  const source = buffer.data;
  const output = createOutput(buffer);
  const target = output.data;

  for (let i = 0; i < source.length; i += CHANNELS) {
    const r = source[i];
    const g = source[i + 1];
    const b = source[i + 2];
    target[i] = clampByte(m00 * r + m01 * g + m02 * b);
    target[i + 1] = clampByte(m10 * r + m11 * g + m12 * b);
    target[i + 2] = clampByte(m20 * r + m21 * g + m22 * b);
    target[i + 3] = source[i + 3];
  }
  return output;
}

/**
 * Tono sepia por transformación matricial RGB. Las filas de la matriz
 * suman más de 1 en R y G, por lo que los tonos claros se saturan hacia
 * un blanco cálido; el acotamiento a [0, 255] es imprescindible.
 *
 * Fórmulas:
 *   R' = 0.393·R + 0.769·G + 0.189·B
 *   G' = 0.349·R + 0.686·G + 0.168·B
 *   B' = 0.272·R + 0.534·G + 0.131·B
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @returns {ImageBuffer}
 */
export function sepia(buffer) {
  return applyColorMatrix(buffer, SEPIA_MATRIX);
}

/**
 * Construye una tabla de consulta (LUT) para una función de transferencia
 * por canal. Como un canal de 8 bits solo puede valer 0..255, la función
 * se evalúa 256 veces en lugar de una vez por cada canal de cada píxel.
 *
 * Fórmula: LUT[v] = clamp(round(f(v)), 0, 255),  v ∈ {0, …, 255}
 *
 * @param {(value: number) => number} transfer Función de transferencia f.
 * @returns {Uint8ClampedArray} Tabla de 256 entradas.
 */
export function buildChannelLut(transfer) {
  const lut = new Uint8ClampedArray(CHANNEL_LEVELS);
  for (let value = 0; value < CHANNEL_LEVELS; value++) {
    lut[value] = clampByte(transfer(value));
  }
  return lut;
}

/**
 * Aplica la misma tabla de consulta a los canales R, G y B de cada píxel.
 *
 * Fórmula: C' = LUT[C],  C ∈ {R, G, B};  A' = A
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {Uint8ClampedArray} lut Tabla de 256 entradas.
 * @returns {ImageBuffer}
 */
export function applyChannelLut(buffer, lut) {
  const source = buffer.data;
  const output = createOutput(buffer);
  const target = output.data;

  for (let i = 0; i < source.length; i += CHANNELS) {
    target[i] = lut[source[i]];
    target[i + 1] = lut[source[i + 1]];
    target[i + 2] = lut[source[i + 2]];
    target[i + 3] = source[i + 3];
  }
  return output;
}

/**
 * Negativo: inversión de cada canal respecto al máximo.
 *
 * Fórmula: C' = 255 − C
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @returns {ImageBuffer}
 */
export function invert(buffer) {
  return applyChannelLut(buffer, buildChannelLut((value) => CHANNEL_MAX - value));
}

/**
 * Brillo: desplazamiento aditivo de todos los canales.
 *
 * Fórmula: C' = C + b,  b ∈ [−255, 255]
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {{amount: number}} params `amount` es el desplazamiento b.
 * @returns {ImageBuffer}
 */
export function brightness(buffer, { amount }) {
  const offset = clamp(amount, ADJUSTMENT_RANGE.min, ADJUSTMENT_RANGE.max);
  return applyChannelLut(buffer, buildChannelLut((value) => value + offset));
}

/**
 * Factor de contraste para un parámetro c.
 *
 * Fórmula: F = 259·(c + 255) / (255·(259 − c))
 * Valores: c = 0 → F = 1;  c = −255 → F = 0;  c = 255 → F ≈ 129.5
 *
 * @param {number} amount Parámetro c en [−255, 255].
 * @returns {number} Factor F.
 */
export function contrastFactor(amount) {
  const c = clamp(amount, ADJUSTMENT_RANGE.min, ADJUSTMENT_RANGE.max);
  return (CONTRAST_CONSTANT * (c + CHANNEL_MAX)) / (CHANNEL_MAX * (CONTRAST_CONSTANT - c));
}

/**
 * Contraste: escala la distancia de cada canal al gris medio. Con F > 1
 * los valores se alejan de 128 (más contraste); con F < 1 se acercan.
 *
 * Fórmula: C' = F·(C − 128) + 128
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {{amount: number}} params `amount` es el parámetro c en [−255, 255].
 * @returns {ImageBuffer}
 */
export function contrast(buffer, { amount }) {
  const factor = contrastFactor(amount);
  return applyChannelLut(buffer, buildChannelLut((value) => factor * (value - MID_GRAY) + MID_GRAY));
}

/**
 * Umbralización (binarización): cada píxel pasa a blanco o negro según
 * su luminancia. La luminancia se cuantiza a 8 bits antes de comparar,
 * para que umbralizar una imagen dé lo mismo que umbralizar su versión
 * en escala de grises BT.601.
 *
 * Fórmulas:
 *   Y = round(0.299·R + 0.587·G + 0.114·B)
 *   C' = 255 si Y ≥ t;  0 en otro caso
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {{level: number}} params `level` es el umbral t en [0, 255].
 * @returns {ImageBuffer}
 */
export function threshold(buffer, { level }) {
  const source = buffer.data;
  const output = createOutput(buffer);
  const target = output.data;

  for (let i = 0; i < source.length; i += CHANNELS) {
    const y = clampByte(luminance(source[i], source[i + 1], source[i + 2], LUMA_BT601));
    const value = y >= level ? CHANNEL_MAX : 0;
    target[i] = value;
    target[i + 1] = value;
    target[i + 2] = value;
    target[i + 3] = source[i + 3];
  }
  return output;
}

/**
 * Posterización: reduce cada canal a n niveles equiespaciados,
 * redondeando al nivel más cercano. Con n = 256 la imagen no cambia.
 *
 * Fórmulas:
 *   paso = 255 / (n − 1)
 *   C' = round(C / paso) · paso
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {{levels: number}} params `levels` es n, entero en [2, 256].
 * @returns {ImageBuffer}
 */
export function posterize(buffer, { levels }) {
  const n = clamp(Math.round(levels), POSTERIZE_RANGE.min, POSTERIZE_RANGE.max);
  const step = CHANNEL_MAX / (n - 1);
  return applyChannelLut(buffer, buildChannelLut((value) => Math.round(value / step) * step));
}

/**
 * Conversión del modelo RGB al modelo HSV (matiz, saturación, valor).
 * HSV reorganiza el cubo RGB como un cono hexagonal: V es el canal
 * máximo, S la proporción de croma respecto a V, y H el ángulo dentro
 * del hexágono de colores.
 *
 * Fórmulas, con R, G, B normalizados a [0, 1]:
 *   M = max(R, G, B),  m = min(R, G, B),  Δ = M − m
 *   V = M
 *   S = Δ / M  (0 si M = 0)
 *   H = 60° · ((G − B) / Δ mod 6)   si M = R
 *   H = 60° · ((B − R) / Δ + 2)     si M = G
 *   H = 60° · ((R − G) / Δ + 4)     si M = B
 *   H = 0                           si Δ = 0 (gris, matiz indefinido)
 *
 * @param {number} r Canal rojo en [0, 255].
 * @param {number} g Canal verde en [0, 255].
 * @param {number} b Canal azul en [0, 255].
 * @returns {{h: number, s: number, v: number}} H en [0, 360), S y V en [0, 1].
 */
export function rgbToHsv(r, g, b) {
  const rn = r / CHANNEL_MAX;
  const gn = g / CHANNEL_MAX;
  const bn = b / CHANNEL_MAX;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  if (delta > 0) {
    if (max === rn) {
      h = HUE_SECTOR_DEGREES * (((gn - bn) / delta) % 6);
    } else if (max === gn) {
      h = HUE_SECTOR_DEGREES * ((bn - rn) / delta + 2);
    } else {
      h = HUE_SECTOR_DEGREES * ((rn - gn) / delta + 4);
    }
    if (h < 0) {
      h += FULL_TURN_DEGREES;
    }
  }
  const s = max === 0 ? 0 : delta / max;
  return { h, s, v: max };
}

/**
 * Conversión inversa de HSV a RGB.
 *
 * Fórmulas:
 *   C = V · S                         (croma)
 *   H' = H / 60°                      (sector del hexágono, 0..5)
 *   X = C · (1 − |H' mod 2 − 1|)      (componente intermedia)
 *   m = V − C                         (desplazamiento para igualar el valor)
 *   (R1, G1, B1) según el sector: (C,X,0) (X,C,0) (0,C,X) (0,X,C) (X,0,C) (C,0,X)
 *   (R, G, B) = (R1 + m, G1 + m, B1 + m) · 255
 *
 * @param {number} h Matiz en grados, [0, 360).
 * @param {number} s Saturación en [0, 1].
 * @param {number} v Valor en [0, 1].
 * @returns {{r: number, g: number, b: number}} Canales reales en [0, 255], sin redondear.
 */
export function hsvToRgb(h, s, v) {
  const chroma = v * s;
  const sector = h / HUE_SECTOR_DEGREES;
  const x = chroma * (1 - Math.abs((sector % 2) - 1));
  const m = v - chroma;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  switch (Math.floor(sector) % 6) {
    case 0: r1 = chroma; g1 = x; break;
    case 1: r1 = x; g1 = chroma; break;
    case 2: g1 = chroma; b1 = x; break;
    case 3: g1 = x; b1 = chroma; break;
    case 4: r1 = x; b1 = chroma; break;
    default: r1 = chroma; b1 = x; break;
  }
  return {
    r: (r1 + m) * CHANNEL_MAX,
    g: (g1 + m) * CHANNEL_MAX,
    b: (b1 + m) * CHANNEL_MAX,
  };
}

/**
 * Saturación: convierte cada píxel a HSV, escala el canal S y vuelve a
 * RGB. El matiz y el valor no cambian. Con −100 % la imagen queda sin
 * croma (R = G = B = V); con +100 % la saturación se duplica, acotada a 1.
 *
 * Fórmulas:
 *   (H, S, V) = rgbToHsv(R, G, B)
 *   S' = clamp(S · (1 + p/100), 0, 1),  p ∈ [−100, 100]
 *   (R', G', B') = hsvToRgb(H, S', V)
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {{amount: number}} params `amount` es el porcentaje p.
 * @returns {ImageBuffer}
 */
export function saturation(buffer, { amount }) {
  const percent = clamp(amount, SATURATION_RANGE.min, SATURATION_RANGE.max);
  const factor = 1 + percent / 100;
  const source = buffer.data;
  const output = createOutput(buffer);
  const target = output.data;

  for (let i = 0; i < source.length; i += CHANNELS) {
    const { h, s, v } = rgbToHsv(source[i], source[i + 1], source[i + 2]);
    const { r, g, b } = hsvToRgb(h, clamp(s * factor, 0, 1), v);
    target[i] = clampByte(r);
    target[i + 1] = clampByte(g);
    target[i + 2] = clampByte(b);
    target[i + 3] = source[i + 3];
  }
  return output;
}
