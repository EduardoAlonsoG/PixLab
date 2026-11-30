/**
 * Herramienta de corrección de perspectiva: cuatro esquinas arrastrables
 * que el usuario lleva a los vértices del plano que debe quedar
 * rectangular (una hoja, una fachada, un cuadro).
 *
 * Las esquinas se manejan en coordenadas relativas (0 a 1) de la imagen
 * mostrada, que es la imagen recortada sin perspectiva ni transformación
 * afín. Se dibujan en la capa de interfaz con primitivas propias: el
 * contorno discontinuo (Bresenham), una rejilla proyectiva y los
 * manejadores (punto medio). La rejilla es la imagen de una rejilla
 * regular por la homografía del rectángulo unitario al cuadrilátero, así
 * que sus líneas convergen como lo harán en la imagen rectificada.
 */
import { IDENTITY_CORNERS, isConvexQuad, quadMapping } from '../transforms/homography.js';
import { applyToPoint } from '../transforms/matrix.js';
import { clamp } from '../utils/clamp.js';

const LIGHT = Object.freeze([255, 255, 255, 255]);
const DARK = Object.freeze([0, 0, 0, 255]);
const GRID = Object.freeze([120, 200, 255, 150]);

/** Píxeles de cada tramo del contorno discontinuo. */
const DASH_LENGTH = 5;

/** Radio de los manejadores y distancia para atraparlos, en píxeles CSS. */
const HANDLE_RADIUS = 6;
const HANDLE_HIT_DISTANCE = 12;

/** Divisiones de la rejilla proyectiva. */
const GRID_DIVISIONS = 4;

export class PerspectiveTool {
  /**
   * @param {object} parts
   * @param {HTMLElement} parts.stage Escenario; recibe los eventos del puntero.
   * @param {import('./overlay.js').OverlayLayer} parts.overlay Capa de interfaz.
   */
  constructor({ stage, overlay }) {
    this.stage = stage;
    this.overlay = overlay;
    this.active = false;
    /** @type {Array<[number, number]>} Esquinas relativas: sup. izq., sup. der., inf. der., inf. izq. */
    this.corners = IDENTITY_CORNERS.map(([x, y]) => [x, y]);
    this.dragIndex = -1;

    this.handlePointerDown = this.handlePointerDown.bind(this);
    this.handlePointerMove = this.handlePointerMove.bind(this);
    this.handlePointerUp = this.handlePointerUp.bind(this);
    this.handleHover = this.handleHover.bind(this);
  }

  /**
   * Activa la herramienta.
   *
   * @param {Array<[number, number]>|null} [initial] Esquinas de una corrección previa.
   */
  start(initial = null) {
    this.active = true;
    this.setCorners(initial ?? IDENTITY_CORNERS);
    this.stage.addEventListener('pointerdown', this.handlePointerDown);
    this.stage.addEventListener('pointermove', this.handleHover);
    this.overlay.onViewChange = () => this.redraw();
    this.redraw();
  }

  /** Desactiva la herramienta y borra la guía. */
  stop() {
    this.active = false;
    this.dragIndex = -1;
    this.stage.style.cursor = '';
    this.stage.removeEventListener('pointerdown', this.handlePointerDown);
    this.stage.removeEventListener('pointermove', this.handleHover);
    this.stage.removeEventListener('pointermove', this.handlePointerMove);
    this.overlay.onViewChange = null;
    this.overlay.clear();
  }

  /**
   * Fija las esquinas (copiándolas) y redibuja.
   *
   * @param {Array<[number, number]>} corners
   */
  setCorners(corners) {
    this.corners = corners.map(([x, y]) => [x, y]);
    this.redraw();
  }

  /**
   * Posición relativa del puntero sobre la imagen, acotada a [0, 1].
   *
   * @param {PointerEvent} event
   * @returns {[number, number]}
   */
  toRelative(event) {
    const bounds = this.stage.getBoundingClientRect();
    return [
      clamp((event.clientX - bounds.left) / bounds.width, 0, 1),
      clamp((event.clientY - bounds.top) / bounds.height, 0, 1),
    ];
  }

  /**
   * Índice de la esquina bajo el puntero, o −1. La distancia se mide en
   * píxeles de pantalla para que el área sensible no dependa del zoom.
   *
   * @param {PointerEvent} event
   * @returns {number}
   */
  handleAt(event) {
    const bounds = this.stage.getBoundingClientRect();
    return this.corners.findIndex(([x, y]) => Math.hypot(
      bounds.left + x * bounds.width - event.clientX,
      bounds.top + y * bounds.height - event.clientY,
    ) <= HANDLE_HIT_DISTANCE);
  }

  /**
   * Empieza a arrastrar la esquina pulsada.
   *
   * @param {PointerEvent} event
   */
  handlePointerDown(event) {
    if (event.button !== 0) {
      return;
    }
    this.dragIndex = this.handleAt(event);
    if (this.dragIndex < 0) {
      return;
    }
    event.preventDefault();
    this.stage.setPointerCapture(event.pointerId);
    this.stage.removeEventListener('pointermove', this.handleHover);
    this.stage.addEventListener('pointermove', this.handlePointerMove);
    this.stage.addEventListener('pointerup', this.handlePointerUp, { once: true });
  }

  /**
   * Mueve la esquina arrastrada. Si la nueva posición vuelve el
   * cuadrilátero no convexo (cruzado o con una esquina hacia dentro), el
   * movimiento se ignora: ese cuadrilátero no es la imagen de un rectángulo.
   *
   * @param {PointerEvent} event
   */
  handlePointerMove(event) {
    const candidate = this.corners.map((corner, k) => (k === this.dragIndex ? this.toRelative(event) : corner));
    if (isConvexQuad(candidate)) {
      this.setCorners(candidate);
    }
  }

  /**
   * Termina el arrastre.
   *
   * @param {PointerEvent} event
   */
  handlePointerUp(event) {
    this.stage.removeEventListener('pointermove', this.handlePointerMove);
    if (this.active) {
      this.stage.addEventListener('pointermove', this.handleHover);
    }
    if (this.stage.hasPointerCapture(event.pointerId)) {
      this.stage.releasePointerCapture(event.pointerId);
    }
    this.dragIndex = -1;
  }

  /**
   * Cursor de movimiento sobre los manejadores.
   *
   * @param {PointerEvent} event
   */
  handleHover(event) {
    this.stage.style.cursor = this.handleAt(event) < 0 ? '' : 'move';
  }

  /**
   * Dibuja la guía. Los puntos relativos se llevan a píxeles de la capa con
   * la transformación ventana-puerto de vista, usando como ventana el
   * cuadrado unitario; los segmentos se recortan al área visible antes de
   * rasterizarse.
   */
  redraw() {
    if (!this.active) {
      return;
    }
    const { overlay } = this;
    overlay.begin();
    const view = overlay.viewMatrix(1, 1);
    const toLayer = (x, y) => {
      const point = applyToPoint(view, x, y);
      return [Math.round(point.x), Math.round(point.y)];
    };
    const toQuad = quadMapping(this.corners);
    const gridPoint = (u, v) => {
      const { x, y } = toQuad(u, v);
      return toLayer(x, y);
    };

    // Rejilla proyectiva: la recta u = k/n del rectángulo es una recta en el cuadrilátero
    for (let k = 1; k < GRID_DIVISIONS; k++) {
      const t = k / GRID_DIVISIONS;
      overlay.line(...gridPoint(t, 0), ...gridPoint(t, 1), () => GRID);
      overlay.line(...gridPoint(0, t), ...gridPoint(1, t), () => GRID);
    }

    const dashed = (step) => (Math.floor(step / DASH_LENGTH) % 2 === 0 ? LIGHT : DARK);
    const points = this.corners.map(([x, y]) => toLayer(x, y));
    points.forEach((point, k) => overlay.line(...point, ...points[(k + 1) % points.length], dashed));

    const radius = Math.round(HANDLE_RADIUS * overlay.pixelRatio);
    for (const [x, y] of points) {
      overlay.handle(x, y, radius, LIGHT, DARK);
    }
    overlay.commit();
  }
}
