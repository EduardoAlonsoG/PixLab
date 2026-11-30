import { clamp, clampByte } from '../utils/clamp.js';

/** Número de canales por píxel en ImageData: R, G, B, A. */
export const CHANNELS = 4;

/**
 * Modos de manejo de coordenadas fuera de la imagen.
 * - CLAMP: extensión del borde, se repite el píxel más cercano del borde.
 * - TRANSPARENT: todo píxel fuera de rango se lee como (0, 0, 0, 0).
 */
export const BorderMode = Object.freeze({
  CLAMP: 'clamp',
  TRANSPARENT: 'transparent',
});

/**
 * Envoltura de un mapa de bits RGBA de 8 bits por canal.
 *
 * Representación de píxeles: arreglo plano Uint8ClampedArray en orden RGBA,
 * fila por fila. El píxel (x, y) empieza en el índice
 *
 *   i = (y · ancho + x) · 4
 *
 * y ocupa data[i] (R), data[i+1] (G), data[i+2] (B) y data[i+3] (A).
 */
export class ImageBuffer {
  /**
   * Crea un buffer de dimensiones dadas. Sin `data`, el buffer inicia
   * transparente (todos los canales en 0).
   *
   * @param {number} width Ancho en píxeles (entero positivo).
   * @param {number} height Alto en píxeles (entero positivo).
   * @param {Uint8ClampedArray} [data] Píxeles RGBA; se usa sin copiar.
   * @param {string} [borderMode] Modo de borde, uno de BorderMode.
   */
  constructor(width, height, data = null, borderMode = BorderMode.CLAMP) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
      throw new RangeError(`Dimensiones inválidas: ${width}×${height}`);
    }
    const expectedLength = width * height * CHANNELS;
    if (data && data.length !== expectedLength) {
      throw new RangeError(`Se esperaban ${expectedLength} valores y se recibieron ${data.length}`);
    }

    this.width = width;
    this.height = height;
    this.data = data ?? new Uint8ClampedArray(expectedLength);
    this.borderMode = borderMode;
  }

  /**
   * Crea un buffer a partir de un ImageData. Copia los píxeles para que
   * el buffer no comparta memoria con el ImageData de origen.
   *
   * @param {ImageData} imageData Mapa de bits de origen.
   * @param {string} [borderMode] Modo de borde, uno de BorderMode.
   * @returns {ImageBuffer}
   */
  static fromImageData(imageData, borderMode = BorderMode.CLAMP) {
    return new ImageBuffer(
      imageData.width,
      imageData.height,
      new Uint8ClampedArray(imageData.data),
      borderMode,
    );
  }

  /**
   * Extrae el mapa de bits de un elemento <img> a resolución original.
   * La imagen se dibuja 1:1 en un canvas temporal fuera del documento y se
   * leen sus píxeles con getImageData; no hay ningún escalado.
   *
   * @param {HTMLImageElement} image Imagen ya decodificada.
   * @param {string} [borderMode] Modo de borde, uno de BorderMode.
   * @returns {ImageBuffer}
   */
  static fromImageElement(image, borderMode = BorderMode.CLAMP) {
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const imageData = context.getImageData(0, 0, width, height);

    // getImageData ya devuelve una copia propia: se adopta sin volver a copiar
    return new ImageBuffer(width, height, imageData.data, borderMode);
  }

  /**
   * Indica si (x, y) cae dentro de la imagen.
   *
   * @param {number} x Columna.
   * @param {number} y Fila.
   * @returns {boolean}
   */
  contains(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  /**
   * Índice en el arreglo plano del canal R del píxel (x, y).
   *
   * Fórmula: i = (y · ancho + x) · 4
   *
   * @param {number} x Columna entera dentro de la imagen.
   * @param {number} y Fila entera dentro de la imagen.
   * @returns {number}
   */
  indexOf(x, y) {
    return (y * this.width + x) * CHANNELS;
  }

  /**
   * Lee el píxel (x, y). Las coordenadas fuera de rango se resuelven con
   * el modo de borde del buffer:
   * - CLAMP: x' = clamp(x, 0, ancho-1), y' = clamp(y, 0, alto-1).
   * - TRANSPARENT: devuelve (0, 0, 0, 0).
   *
   * @param {number} x Columna entera.
   * @param {number} y Fila entera.
   * @returns {{r: number, g: number, b: number, a: number}}
   */
  getPixel(x, y) {
    if (!this.contains(x, y)) {
      if (this.borderMode === BorderMode.TRANSPARENT) {
        return { r: 0, g: 0, b: 0, a: 0 };
      }
      x = clamp(x, 0, this.width - 1);
      y = clamp(y, 0, this.height - 1);
    }
    const i = this.indexOf(x, y);
    const d = this.data;
    return { r: d[i], g: d[i + 1], b: d[i + 2], a: d[i + 3] };
  }

  /**
   * Escribe el píxel (x, y). Cada canal se cuantiza a [0, 255] con
   * redondeo explícito. Las coordenadas fuera de la imagen se ignoran.
   *
   * @param {number} x Columna entera.
   * @param {number} y Fila entera.
   * @param {number} r Canal rojo.
   * @param {number} g Canal verde.
   * @param {number} b Canal azul.
   * @param {number} [a=255] Canal alfa.
   */
  setPixel(x, y, r, g, b, a = 255) {
    if (!this.contains(x, y)) {
      return;
    }
    const i = this.indexOf(x, y);
    const d = this.data;
    d[i] = clampByte(r);
    d[i + 1] = clampByte(g);
    d[i + 2] = clampByte(b);
    d[i + 3] = clampByte(a);
  }

  /**
   * Copia profunda: duplica el arreglo de píxeles para que modificar la
   * copia no altere el original (base del pipeline no destructivo).
   *
   * @returns {ImageBuffer}
   */
  clone() {
    return new ImageBuffer(this.width, this.height, new Uint8ClampedArray(this.data), this.borderMode);
  }

  /**
   * Devuelve un ImageData listo para putImageData. Comparte memoria con el
   * buffer (no copia), por lo que es una vista para pintar, no para editar.
   *
   * @returns {ImageData}
   */
  toImageData() {
    return new ImageData(this.data, this.width, this.height);
  }
}
