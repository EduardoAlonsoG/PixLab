/**
 * Manejador de la luz puntual de la iluminación: arrastrar sobre la imagen
 * mueve la luz. La posición se maneja en coordenadas relativas (0 a 1) de
 * la imagen mostrada, igual que en los parámetros de la iluminación.
 *
 * El manejador se dibuja en la capa de interfaz con primitivas propias:
 * un disco con contorno (punto medio) y ocho rayos (Bresenham, recortados
 * con Cohen-Sutherland al área visible).
 */
import { applyToPoint } from '../transforms/matrix.js';
import { clamp } from '../utils/clamp.js';

const SUN = Object.freeze([255, 214, 90, 255]);
const DARK = Object.freeze([0, 0, 0, 255]);

/** Radio del disco y extremos de los rayos, en píxeles CSS. */
const DISC_RADIUS = 7;
const RAY_START = 10;
const RAY_END = 15;
const RAY_COUNT = 8;

export class LightTool {
  /**
   * @param {object} parts
   * @param {HTMLElement} parts.stage Escenario; recibe los eventos del puntero.
   * @param {import('./overlay.js').OverlayLayer} parts.overlay Capa de interfaz.
   * @param {object} callbacks
   * @param {(x: number, y: number) => void} callbacks.onMove Nueva posición relativa de la luz.
   * @param {() => void} callbacks.onDragStart Empieza el arrastre.
   * @param {() => void} callbacks.onDragEnd Termina el arrastre.
   */
  constructor({ stage, overlay }, { onMove, onDragStart, onDragEnd }) {
    this.stage = stage;
    this.overlay = overlay;
    this.onMove = onMove;
    this.onDragStart = onDragStart;
    this.onDragEnd = onDragEnd;
    this.active = false;
    this.position = { x: 0.5, y: 0.5 };

    this.handlePointerDown = this.handlePointerDown.bind(this);
    this.handlePointerMove = this.handlePointerMove.bind(this);
    this.handlePointerUp = this.handlePointerUp.bind(this);
  }

  /**
   * Muestra el manejador y empieza a escuchar el puntero.
   *
   * @param {{x: number, y: number}} position Posición relativa inicial.
   */
  start(position) {
    this.active = true;
    this.position = { ...position };
    this.stage.classList.add('is-lighting');
    this.stage.addEventListener('pointerdown', this.handlePointerDown);
    this.overlay.onViewChange = () => this.redraw();
    this.redraw();
  }

  /** Oculta el manejador y deja de escuchar el puntero. */
  stop() {
    this.active = false;
    this.stage.classList.remove('is-lighting');
    this.stage.removeEventListener('pointerdown', this.handlePointerDown);
    this.stage.removeEventListener('pointermove', this.handlePointerMove);
    this.overlay.onViewChange = null;
    this.overlay.clear();
  }

  /**
   * Posición relativa del puntero sobre la imagen, acotada a [0, 1].
   *
   * Fórmula: x = (x_pantalla − izquierda_lienzo) / ancho_mostrado
   *
   * @param {PointerEvent} event
   * @returns {{x: number, y: number}}
   */
  toRelative(event) {
    const bounds = this.stage.getBoundingClientRect();
    return {
      x: clamp((event.clientX - bounds.left) / bounds.width, 0, 1),
      y: clamp((event.clientY - bounds.top) / bounds.height, 0, 1),
    };
  }

  /**
   * Coloca la luz en el punto pulsado y empieza el arrastre.
   *
   * @param {PointerEvent} event
   */
  handlePointerDown(event) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    this.stage.setPointerCapture(event.pointerId);
    this.onDragStart();
    this.stage.addEventListener('pointermove', this.handlePointerMove);
    this.stage.addEventListener('pointerup', this.handlePointerUp, { once: true });
    this.handlePointerMove(event);
  }

  /**
   * Mueve la luz con el puntero.
   *
   * @param {PointerEvent} event
   */
  handlePointerMove(event) {
    this.position = this.toRelative(event);
    this.redraw();
    this.onMove(this.position.x, this.position.y);
  }

  /**
   * Termina el arrastre.
   *
   * @param {PointerEvent} event
   */
  handlePointerUp(event) {
    this.stage.removeEventListener('pointermove', this.handlePointerMove);
    if (this.stage.hasPointerCapture(event.pointerId)) {
      this.stage.releasePointerCapture(event.pointerId);
    }
    this.onDragEnd();
  }

  /**
   * Dibuja el manejador. La posición relativa se lleva a píxeles de la capa
   * con la transformación ventana-puerto de vista, usando como ventana el
   * cuadrado unitario [0, 1] × [0, 1].
   */
  redraw() {
    if (!this.active) {
      return;
    }
    const { overlay } = this;
    overlay.begin();
    const point = applyToPoint(overlay.viewMatrix(1, 1), this.position.x, this.position.y);
    const cx = Math.round(point.x);
    const cy = Math.round(point.y);
    const ratio = overlay.pixelRatio;

    for (let k = 0; k < RAY_COUNT; k++) {
      const angle = (2 * Math.PI * k) / RAY_COUNT;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      overlay.line(
        Math.round(cx + RAY_START * ratio * cos), Math.round(cy + RAY_START * ratio * sin),
        Math.round(cx + RAY_END * ratio * cos), Math.round(cy + RAY_END * ratio * sin),
        () => SUN,
      );
    }
    overlay.handle(cx, cy, Math.round(DISC_RADIUS * ratio), SUN, DARK);
    overlay.commit();
  }
}
