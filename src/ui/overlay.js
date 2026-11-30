/**
 * Capa de interfaz: guías, manejadores y rejillas dibujados encima de la
 * imagen con primitivas propias, sobre una RasterSurface.
 *
 * La capa cubre el área visible y tiene su resolución en píxeles de
 * dispositivo, no la de la imagen (CLAUDE.md, sección 3.4). Agrega a la
 * superficie la transformación ventana-puerto de vista y el aviso de
 * cambios de la vista (tamaño, desplazamiento o zoom).
 */
import { compose, scale, translate } from '../transforms/matrix.js';
import { RasterSurface } from './rasterSurface.js';

export class OverlayLayer extends RasterSurface {
  /**
   * @param {object} elements
   * @param {HTMLCanvasElement} elements.canvas Lienzo de la capa, superpuesto al área visible.
   * @param {HTMLElement} elements.viewport Área visible con desplazamiento.
   * @param {HTMLElement} elements.stage Escenario donde se muestra la imagen.
   */
  constructor({ canvas, viewport, stage }) {
    super(canvas);
    this.viewport = viewport;
    this.stage = stage;
    /** Se invoca cuando cambia la vista y hay que redibujar. */
    this.onViewChange = null;

    const notify = () => this.onViewChange?.();
    new ResizeObserver(notify).observe(viewport);
    new ResizeObserver(notify).observe(stage);
    viewport.addEventListener('scroll', notify, { passive: true });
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
}
