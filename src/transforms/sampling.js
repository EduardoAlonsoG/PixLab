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
import { ImageBuffer } from '../core/ImageBuffer.js';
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

/**
 * Reducción por promedio de áreas (box filter): cada píxel de destino es
 * el promedio de un bloque de f × f píxeles de origen. A diferencia del
 * muestreo puntual, considera todos los píxeles que cubre, así que no
 * produce aliasing al reducir. Se promedia con alfa premultiplicado.
 *
 * Fórmulas, para el bloque B de origen del píxel de destino:
 *   A' = Σ A / |B|
 *   C' = Σ (A · C) / Σ A       (C' = 0 si Σ A = 0)
 *
 * Los bloques del borde derecho e inferior pueden ser incompletos
 * cuando las dimensiones no son múltiplo de f.
 *
 * @param {import('../core/ImageBuffer.js').ImageBuffer} source Imagen de origen.
 * @param {number} factor Factor de reducción entero, f ≥ 1.
 * @returns {import('../core/ImageBuffer.js').ImageBuffer}
 */
export function downsampleBox(source, factor) {
  const width = Math.ceil(source.width / factor);
  const height = Math.ceil(source.height / factor);
  const output = new ImageBuffer(width, height, null, source.borderMode);
  const { data } = source;
  const target = output.data;

  for (let y = 0; y < height; y++) {
    const yEnd = Math.min(source.height, (y + 1) * factor);
    for (let x = 0; x < width; x++) {
      const xEnd = Math.min(source.width, (x + 1) * factor);
      let alpha = 0;
      let red = 0;
      let green = 0;
      let blue = 0;
      let count = 0;
      for (let sy = y * factor; sy < yEnd; sy++) {
        for (let sx = x * factor; sx < xEnd; sx++) {
          const i = (sy * source.width + sx) * 4;
          const a = data[i + 3];
          alpha += a;
          red += a * data[i];
          green += a * data[i + 1];
          blue += a * data[i + 2];
          count++;
        }
      }
      const out = (y * width + x) * 4;
      if (alpha > 0) {
        target[out] = clampByte(red / alpha);
        target[out + 1] = clampByte(green / alpha);
        target[out + 2] = clampByte(blue / alpha);
      }
      target[out + 3] = clampByte(alpha / count);
    }
  }
  return output;
}
