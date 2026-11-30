/**
 * Recorte de una región rectangular alineada a los ejes.
 *
 * El recorte no interpola: copia tal cual los píxeles del subrectángulo,
 * fila por fila, a un buffer nuevo del tamaño de la región.
 */
import { CHANNELS, ImageBuffer } from '../core/ImageBuffer.js';

/**
 * @typedef {object} CropRect
 * @property {number} x Columna de la esquina superior izquierda.
 * @property {number} y Fila de la esquina superior izquierda.
 * @property {number} width Ancho en píxeles.
 * @property {number} height Alto en píxeles.
 */

/**
 * Valida un rectángulo contra los límites de la imagen: redondea a
 * enteros y recorta la parte que quede fuera.
 *
 * Fórmulas: x0 = max(0, round(x)),  x1 = min(ancho, round(x + w))
 *           (análogo en y);  resultado = (x0, y0, x1 − x0, y1 − y0)
 *
 * @param {CropRect} rect Rectángulo solicitado.
 * @param {number} width Ancho de la imagen.
 * @param {number} height Alto de la imagen.
 * @returns {CropRect|null} Rectángulo válido, o null si no tiene área dentro de la imagen.
 */
export function clampCropRect(rect, width, height) {
  const x0 = Math.max(0, Math.round(rect.x));
  const y0 = Math.max(0, Math.round(rect.y));
  const x1 = Math.min(width, Math.round(rect.x + rect.width));
  const y1 = Math.min(height, Math.round(rect.y + rect.height));
  if (x1 <= x0 || y1 <= y0) {
    return null;
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Copia el subrectángulo indicado a un buffer nuevo. Cada fila de la
 * región es un tramo contiguo del arreglo de origen, así que se copia de
 * una vez con subarray y set.
 *
 * Fórmula: destino(i, j) = origen(x + i, y + j),  0 ≤ i < w,  0 ≤ j < h
 *
 * El rectángulo está en coordenadas de la imagen original. Si el
 * pipeline trabaja sobre una copia reducida (previsualización), el
 * contexto indica su escala y el rectángulo se escala igual:
 * (x, y, w, h) · escala.
 *
 * @param {ImageBuffer} buffer Imagen de entrada.
 * @param {CropRect} rect Región a conservar, en coordenadas de la imagen original.
 * @param {{scale?: number}} [context] Escala de la imagen de entrada respecto a la original.
 * @returns {ImageBuffer}
 * @throws {RangeError} Si la región no tiene área dentro de la imagen.
 */
export function cropBuffer(buffer, rect, { scale = 1 } = {}) {
  const scaled = { x: rect.x * scale, y: rect.y * scale, width: rect.width * scale, height: rect.height * scale };
  const region = clampCropRect(scaled, buffer.width, buffer.height);
  if (!region) {
    throw new RangeError('La región de recorte queda fuera de la imagen.');
  }
  const output = new ImageBuffer(region.width, region.height, null, buffer.borderMode);
  const rowLength = region.width * CHANNELS;

  for (let row = 0; row < region.height; row++) {
    const start = ((region.y + row) * buffer.width + region.x) * CHANNELS;
    output.data.set(buffer.data.subarray(start, start + rowLength), row * rowLength);
  }
  return output;
}
