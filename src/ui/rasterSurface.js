/**
 * Superficie de dibujo con primitivas propias: un canvas cuyo contenido se
 * construye píxel a píxel sobre un ImageData, con segmentos (Bresenham
 * recortado con Cohen-Sutherland), círculos y rellenos (punto medio y
 * líneas de barrido). Nunca se usan ctx.lineTo, ctx.arc ni ctx.strokeRect.
 *
 * La resolución es la del tamaño mostrado del canvas por la densidad de
 * píxeles del dispositivo, para que los trazos de 1 px se vean nítidos.
 * La usan la capa de interfaz sobre la imagen y el editor de curvas.
 */
import { ImageBuffer } from '../core/ImageBuffer.js';
import { midpointCircle, midpointDisc } from '../primitives/circle.js';
import { clipLine } from '../primitives/clip.js';
import { bresenhamLine } from '../primitives/line.js';

/**
 * @typedef {[number, number, number, number]} Rgba Color [R, G, B, A].
 */

export class RasterSurface {
  /**
   * @param {HTMLCanvasElement} canvas Lienzo en el que se publica el dibujo.
   */
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    /** @type {ImageBuffer|null} Mapa de bits; se reconstruye al cambiar de tamaño. */
    this.raster = null;
  }

  /**
   * Prepara un cuadro nuevo: ajusta la resolución al tamaño mostrado por
   * la densidad de píxeles del dispositivo y deja el mapa transparente.
   */
  begin() {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(this.canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(this.canvas.clientHeight * ratio));
    if (!this.raster || this.raster.width !== width || this.raster.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.raster = new ImageBuffer(width, height);
    } else {
      this.raster.data.fill(0);
    }
  }

  /** Publica el cuadro dibujado en el canvas. */
  commit() {
    this.context.putImageData(this.raster.toImageData(), 0, 0);
  }

  /** Borra la superficie por completo. */
  clear() {
    this.begin();
    this.commit();
  }

  /**
   * Píxeles de dispositivo por píxel CSS.
   *
   * @returns {number}
   */
  get pixelRatio() {
    return this.raster.width / this.canvas.clientWidth;
  }

  /**
   * Ventana de recorte por omisión: todo el mapa de bits.
   *
   * @returns {import('../primitives/clip.js').ClipWindow}
   */
  get clipWindow() {
    return { xMin: 0, yMin: 0, xMax: this.raster.width - 1, yMax: this.raster.height - 1 };
  }

  /**
   * Pinta un píxel. Las coordenadas fuera del mapa se ignoran (recorte por
   * punto o scissoring): ImageBuffer.setPixel ya descarta las que caen fuera.
   *
   * @param {number} x
   * @param {number} y
   * @param {Rgba} color
   */
  plot(x, y, color) {
    this.raster.setPixel(x, y, color[0], color[1], color[2], color[3]);
  }

  /**
   * Segmento recortado con Cohen-Sutherland y rasterizado con Bresenham.
   * Recortar antes de rasterizar evita recorrer píxeles que no se verían.
   *
   * @param {number} x0
   * @param {number} y0
   * @param {number} x1
   * @param {number} y1
   * @param {(step: number) => Rgba|null} colorAt Color de cada paso, o null para no pintarlo.
   * @param {import('../primitives/clip.js').ClipWindow} [window] Ventana de recorte; por omisión, todo el mapa.
   */
  line(x0, y0, x1, y1, colorAt, window = this.clipWindow) {
    const visible = clipLine(x0, y0, x1, y1, window);
    if (!visible) {
      return;
    }
    bresenhamLine(visible.x0, visible.y0, visible.x1, visible.y1, (x, y, step) => {
      const color = colorAt(step);
      if (color) {
        this.plot(x, y, color);
      }
    });
  }

  /**
   * Manejador circular: círculo relleno con contorno, ambos por el
   * algoritmo del punto medio.
   *
   * @param {number} cx
   * @param {number} cy
   * @param {number} radius
   * @param {Rgba} fill Color del relleno.
   * @param {Rgba} outline Color del contorno.
   */
  handle(cx, cy, radius, fill, outline) {
    midpointDisc(cx, cy, radius, (xStart, xEnd, y) => {
      for (let x = xStart; x <= xEnd; x++) {
        this.plot(x, y, fill);
      }
    });
    midpointCircle(cx, cy, radius, (x, y) => this.plot(x, y, outline));
  }

  /**
   * Sombrea un rectángulo menos un hueco: relleno por líneas de barrido
   * que omite los píxeles del hueco. Ambos rectángulos se acotan al mapa.
   *
   * @param {{x0: number, y0: number, x1: number, y1: number}} area Zona a sombrear.
   * @param {{x0: number, y0: number, x1: number, y1: number}} hole Zona que queda sin sombra.
   * @param {Rgba} color
   */
  shade(area, hole, color) {
    const { xMax, yMax } = this.clipWindow;
    const top = Math.max(0, area.y0);
    const bottom = Math.min(yMax, area.y1);
    const left = Math.max(0, area.x0);
    const right = Math.min(xMax, area.x1);
    for (let y = top; y <= bottom; y++) {
      const inHoleRow = y >= hole.y0 && y <= hole.y1;
      for (let x = left; x <= right; x++) {
        if (!(inHoleRow && x >= hole.x0 && x <= hole.x1)) {
          this.plot(x, y, color);
        }
      }
    }
  }
}
