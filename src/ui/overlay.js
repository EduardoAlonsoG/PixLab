/**
 * Capa de interfaz: guías, manejadores y rejillas dibujados encima de la
 * imagen con primitivas propias (Bresenham, punto medio, Cohen-Sutherland),
 * escribiendo directamente sobre su ImageData. Nunca se usan ctx.lineTo,
 * ctx.arc ni ctx.strokeRect.
 *
 * La capa cubre el área visible y tiene su resolución en píxeles de
 * dispositivo, no la de la imagen (CLAUDE.md, sección 3.4).
 */
import { ImageBuffer } from '../core/ImageBuffer.js';
import { midpointCircle, midpointDisc } from '../primitives/circle.js';
import { clipLine } from '../primitives/clip.js';
import { bresenhamLine } from '../primitives/line.js';
import { compose, scale, translate } from '../transforms/matrix.js';

/**
 * @typedef {[number, number, number, number]} Rgba Color [R, G, B, A].
 */

export class OverlayLayer {
  /**
   * @param {object} elements
   * @param {HTMLCanvasElement} elements.canvas Lienzo de la capa, superpuesto al área visible.
   * @param {HTMLElement} elements.viewport Área visible con desplazamiento.
   * @param {HTMLElement} elements.stage Escenario donde se muestra la imagen.
   */
  constructor({ canvas, viewport, stage }) {
    this.canvas = canvas;
    this.viewport = viewport;
    this.stage = stage;
    this.context = canvas.getContext('2d');
    /** @type {ImageBuffer|null} Mapa de bits de la capa; se reconstruye al cambiar de tamaño. */
    this.raster = null;
    /** Se invoca cuando cambia la vista (tamaño, desplazamiento o zoom) y hay que redibujar. */
    this.onViewChange = null;

    const notify = () => this.onViewChange?.();
    new ResizeObserver(notify).observe(viewport);
    new ResizeObserver(notify).observe(stage);
    viewport.addEventListener('scroll', notify, { passive: true });
  }

  /**
   * Prepara un cuadro nuevo: ajusta la resolución de la capa al tamaño
   * visible por la densidad de píxeles del dispositivo y la deja
   * transparente.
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

  /** Publica el cuadro dibujado en el lienzo de la capa. */
  commit() {
    this.context.putImageData(this.raster.toImageData(), 0, 0);
  }

  /** Borra la capa por completo. */
  clear() {
    this.begin();
    this.commit();
  }

  /**
   * Píxeles de dispositivo por píxel CSS de la capa.
   *
   * @returns {number}
   */
  get pixelRatio() {
    return this.raster.width / this.canvas.clientWidth;
  }

  /**
   * Ventana de recorte: el rectángulo de píxeles de la capa.
   *
   * @returns {import('../primitives/clip.js').ClipWindow}
   */
  get clipWindow() {
    return { xMin: 0, yMin: 0, xMax: this.raster.width - 1, yMax: this.raster.height - 1 };
  }

  /**
   * Transformación ventana-puerto de vista: lleva coordenadas de la imagen
   * (la ventana, [0, W] × [0, H]) a píxeles de la capa (el puerto de vista,
   * el rectángulo que la imagen ocupa en pantalla).
   *
   *   x_capa = ratio · (desplazamiento_x + x_imagen · ancho_mostrado / W)
   *
   * En forma matricial: M = S(ratio) · T(desplazamiento) · S(ancho_mostrado / W, alto_mostrado / H),
   * donde el desplazamiento es la posición del escenario respecto a la
   * capa, que ya incluye el scroll del área visible.
   *
   * @param {number} imageWidth Ancho de la imagen mostrada.
   * @param {number} imageHeight Alto de la imagen mostrada.
   * @returns {number[]} Matriz homogénea 3x3.
   */
  viewMatrix(imageWidth, imageHeight) {
    const ratio = this.pixelRatio;
    const layer = this.canvas.getBoundingClientRect();
    const shown = this.stage.getBoundingClientRect();
    return compose(
      scale(ratio, ratio),
      translate(shown.left - layer.left, shown.top - layer.top),
      scale(shown.width / imageWidth, shown.height / imageHeight),
    );
  }

  /**
   * Pinta un píxel de la capa. Las coordenadas fuera de la capa se
   * ignoran (recorte por punto o scissoring): ImageBuffer.setPixel ya
   * descarta las que caen fuera.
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
   * Recortar antes de rasterizar evita recorrer píxeles invisibles: con
   * zoom, una guía puede medir miles de píxeles y verse solo un tramo.
   *
   * @param {number} x0
   * @param {number} y0
   * @param {number} x1
   * @param {number} y1
   * @param {(step: number) => Rgba|null} colorAt Color de cada paso, o null para no pintarlo.
   */
  line(x0, y0, x1, y1, colorAt) {
    const visible = clipLine(x0, y0, x1, y1, this.clipWindow);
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
   * que omite los píxeles del hueco. Ambos rectángulos se acotan a la capa.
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

