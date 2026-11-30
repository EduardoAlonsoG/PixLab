/**
 * Filtros de color: operaciones puntuales.
 *
 * En una operación puntual el valor de salida de un píxel depende
 * únicamente de su propio valor de entrada, no de sus vecinos ni de su
 * posición. Todas las funciones son puras: reciben un ImageBuffer y
 * devuelven uno nuevo; el canal alfa se copia sin cambios.
 */
import { CHANNELS, ImageBuffer } from '../core/ImageBuffer.js';
import { clampByte } from '../utils/clamp.js';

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
