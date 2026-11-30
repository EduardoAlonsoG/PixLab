/**
 * Utilidades de acotamiento (clamping).
 *
 * Aunque Uint8ClampedArray acota por sí mismo al escribir, los cálculos
 * intermedios (sumas ponderadas, desplazamientos de brillo, coordenadas)
 * se acotan explícitamente para no depender de esa conversión implícita
 * ni desbordar variables temporales.
 */

/** Valor mínimo de un canal de color de 8 bits. */
export const CHANNEL_MIN = 0;

/** Valor máximo de un canal de color de 8 bits. */
export const CHANNEL_MAX = 255;

/** Número de niveles distintos de un canal de 8 bits. */
export const CHANNEL_LEVELS = CHANNEL_MAX + 1;

/**
 * Acota un valor al intervalo cerrado [min, max].
 *
 * Fórmula: clamp(v) = max(min, min(v, max))
 *
 * @param {number} value Valor a acotar.
 * @param {number} min Límite inferior.
 * @param {number} max Límite superior.
 * @returns {number} El valor dentro de [min, max].
 */
export function clamp(value, min, max) {
  return Math.max(min, Math.min(value, max));
}

/**
 * Cuantiza un valor real a un canal de 8 bits: redondea al entero más
 * cercano y lo acota a [0, 255].
 *
 * Fórmula: C = clamp(round(v), 0, 255)
 *
 * @param {number} value Valor de canal, posiblemente fraccionario o fuera de rango.
 * @returns {number} Entero en [0, 255].
 */
export function clampByte(value) {
  return clamp(Math.round(value), CHANNEL_MIN, CHANNEL_MAX);
}
