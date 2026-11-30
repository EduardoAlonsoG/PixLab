/**
 * Muestreo de una imagen en coordenadas reales.
 *
 * El mapeo inverso produce, para cada píxel de destino, una posición de
 * origen (x, y) que casi nunca es entera. Muestrear es decidir qué color
 * le corresponde a esa posición a partir de los píxeles vecinos.
 *
 * Convención: (x, y) está en espacio de índices, donde el centro del
 * píxel (i, j) está exactamente en (i, j). Los vecinos fuera de la imagen
 * se resuelven extendiendo el borde (clamp).
 *
 * Las funciones escriben el resultado RGBA directamente en `target` a
 * partir de `targetIndex`, para no crear un objeto por cada píxel.
 */
import { clamp, clampByte } from '../utils/clamp.js';

/** Métodos de interpolación disponibles. */
export const Interpolation = Object.freeze({
  NEAREST: 'nearest',
  BILINEAR: 'bilinear',
});

/**
 * Interpolación por vecino más cercano: toma el color del píxel cuyo
 * centro está más cerca de (x, y). Es la más rápida, pero produce bordes
 * dentados al rotar y bloques al ampliar.
 *
 * Fórmula: P(x, y) = I(round(x), round(y))
 *
 * @param {import('../core/ImageBuffer.js').ImageBuffer} source Imagen de origen.
 * @param {number} x Columna real en espacio de índices.
 * @param {number} y Fila real en espacio de índices.
 * @param {Uint8ClampedArray} target Arreglo RGBA de destino.
 * @param {number} targetIndex Índice del canal R en el destino.
 */
export function sampleNearest(source, x, y, target, targetIndex) {
  const { width, height, data } = source;
  const column = clamp(Math.round(x), 0, width - 1);
  const row = clamp(Math.round(y), 0, height - 1);
  const i = (row * width + column) * 4;
  target[targetIndex] = data[i];
  target[targetIndex + 1] = data[i + 1];
  target[targetIndex + 2] = data[i + 2];
  target[targetIndex + 3] = data[i + 3];
}

/**
 * Interpolación bilineal: promedio de los cuatro píxeles vecinos,
 * ponderado por la cercanía a cada uno. Equivale a interpolar linealmente
 * en x sobre dos filas y luego linealmente en y entre ambos resultados.
 *
 * Fórmulas:
 *   x0 = floor(x),  y0 = floor(y),  fx = x − x0,  fy = y − y0
 *   P = (1−fx)(1−fy)·P00 + fx(1−fy)·P10 + (1−fx)fy·P01 + fx·fy·P11
 *
 * El color se interpola con alfa premultiplicado (Porter y Duff): cada
 * color se pondera además por su alfa y el resultado se divide entre el
 * alfa interpolado. Así, un vecino transparente no tiñe el resultado con
 * el color que guarde (típicamente negro), lo que evita halos oscuros en
 * los bordes de imágenes con transparencia.
 *
 *   A = Σ wₖ·Aₖ
 *   C = (Σ wₖ·Aₖ·Cₖ) / A     (C = 0 si A = 0)
 *
 * @param {import('../core/ImageBuffer.js').ImageBuffer} source Imagen de origen.
 * @param {number} x Columna real en espacio de índices.
 * @param {number} y Fila real en espacio de índices.
 * @param {Uint8ClampedArray} target Arreglo RGBA de destino.
 * @param {number} targetIndex Índice del canal R en el destino.
 */
export function sampleBilinear(source, x, y, target, targetIndex) {
  const { width, height, data } = source;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;

  // Vecinos con extensión de borde
  const left = clamp(x0, 0, width - 1);
  const right = clamp(x0 + 1, 0, width - 1);
  const top = clamp(y0, 0, height - 1);
  const bottom = clamp(y0 + 1, 0, height - 1);

  const i00 = (top * width + left) * 4;
  const i10 = (top * width + right) * 4;
  const i01 = (bottom * width + left) * 4;
  const i11 = (bottom * width + right) * 4;

  // Pesos bilineales multiplicados por el alfa de cada vecino
  const w00 = (1 - fx) * (1 - fy) * data[i00 + 3];
  const w10 = fx * (1 - fy) * data[i10 + 3];
  const w01 = (1 - fx) * fy * data[i01 + 3];
  const w11 = fx * fy * data[i11 + 3];
  const alpha = w00 + w10 + w01 + w11;

  if (alpha === 0) {
    target[targetIndex] = 0;
    target[targetIndex + 1] = 0;
    target[targetIndex + 2] = 0;
    target[targetIndex + 3] = 0;
    return;
  }
  for (let channel = 0; channel < 3; channel++) {
    const premultiplied =
      w00 * data[i00 + channel] +
      w10 * data[i10 + channel] +
      w01 * data[i01 + channel] +
      w11 * data[i11 + channel];
    target[targetIndex + channel] = clampByte(premultiplied / alpha);
  }
  target[targetIndex + 3] = clampByte(alpha);
}

/** Función de muestreo para cada método de Interpolation. */
export const SAMPLERS = Object.freeze({
  [Interpolation.NEAREST]: sampleNearest,
  [Interpolation.BILINEAR]: sampleBilinear,
});
