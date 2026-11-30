/**
 * Herramienta de recorte: selección rectangular con el ratón sobre el
 * lienzo, con guía visual y confirmación explícita.
 *
 * La selección se guarda en coordenadas de la imagen (píxeles), no de
 * pantalla: el lienzo se muestra escalado, así que cada posición del
 * puntero se convierte con
 *
 *   x_imagen = (x_pantalla − izquierda_lienzo) / ancho_mostrado · ancho_imagen
 *
 * La guía se dibuja en la capa de interfaz con primitivas propias
 * (OverlayLayer): sombra exterior, rejilla de tercios, borde discontinuo
 * y manejadores circulares en las esquinas, que permiten redimensionar.
 */
import { applyToPoint } from '../transforms/matrix.js';
import { clamp } from '../utils/clamp.js';
import { clampCropRect } from '../transforms/crop.js';

/** Colores de la guía, como [R, G, B, A]. */
const SHADE = Object.freeze([0, 0, 0, 140]);
const LIGHT = Object.freeze([255, 255, 255, 255]);
const DARK = Object.freeze([0, 0, 0, 255]);
const THIRDS = Object.freeze([255, 255, 255, 110]);

/** Píxeles de cada tramo del borde discontinuo. */
const DASH_LENGTH = 5;

/** Radio de los manejadores y distancia para atraparlos, en píxeles CSS. */
const HANDLE_RADIUS = 5;
const HANDLE_HIT_DISTANCE = 10;

/** Divisiones de la rejilla de tercios. */
const THIRDS_DIVISIONS = 3;

const CORNER_COUNT = 4;
const OPPOSITE_CORNER_OFFSET = 2;

export class CropTool {
  /**
   * @param {object} parts
   * @param {HTMLElement} parts.stage Escenario; recibe los eventos del puntero.
   * @param {import('./overlay.js').OverlayLayer} parts.overlay Capa de interfaz donde se dibuja la guía.
   * @param {(rect: import('../transforms/crop.js').CropRect|null) => void} onSelectionChange
   *   Se invoca cada vez que cambia la selección.
   */
  constructor({ stage, overlay }, onSelectionChange) {
    this.stage = stage;
    this.overlay = overlay;
    this.onSelectionChange = onSelectionChange;
    this.active = false;
    this.imageWidth = 0;
    this.imageHeight = 0;
    /** @type {import('../transforms/crop.js').CropRect|null} */
    this.selection = null;
    /** Esquina fija mientras se arrastra, en coordenadas de imagen. */
    this.anchor = null;

    this.handlePointerDown = this.handlePointerDown.bind(this);
    this.handlePointerMove = this.handlePointerMove.bind(this);
    this.handlePointerUp = this.handlePointerUp.bind(this);
    this.handleHover = this.handleHover.bind(this);
  }

  /**
   * Activa la herramienta sobre una imagen de las dimensiones dadas.
   *
   * @param {number} width Ancho de la imagen en la que se selecciona.
   * @param {number} height Alto de la imagen.
   * @param {import('../transforms/crop.js').CropRect|null} [initial] Selección previa a mostrar.
   */
  start(width, height, initial = null) {
    this.active = true;
    this.imageWidth = width;
    this.imageHeight = height;
    this.stage.classList.add('is-cropping');
    this.stage.addEventListener('pointerdown', this.handlePointerDown);
    this.stage.addEventListener('pointermove', this.handleHover);
    this.overlay.onViewChange = () => this.redraw();
    this.setSelection(initial ? clampCropRect(initial, width, height) : null);
  }

  /** Desactiva la herramienta, descarta la selección y borra la guía. */
  stop() {
    this.active = false;
    this.stage.classList.remove('is-cropping');
    this.stage.style.cursor = '';
    this.stage.removeEventListener('pointerdown', this.handlePointerDown);
    this.stage.removeEventListener('pointermove', this.handleHover);
    this.stage.removeEventListener('pointermove', this.handlePointerMove);
    this.overlay.onViewChange = null;
    this.anchor = null;
    this.selection = null;
    this.onSelectionChange(null);
    this.overlay.clear();
  }

  /**
   * Convierte la posición del puntero a coordenadas enteras de la imagen,
   * acotadas a sus bordes.
   *
   * @param {PointerEvent} event
   * @returns {{x: number, y: number}}
   */
  toImagePoint(event) {
    const bounds = this.stage.getBoundingClientRect();
    const x = ((event.clientX - bounds.left) / bounds.width) * this.imageWidth;
    const y = ((event.clientY - bounds.top) / bounds.height) * this.imageHeight;
    return {
      x: clamp(Math.round(x), 0, this.imageWidth),
      y: clamp(Math.round(y), 0, this.imageHeight),
    };
  }

  /**
   * Esquinas de la selección en coordenadas de imagen, en el orden
   * superior izquierda, superior derecha, inferior derecha, inferior izquierda.
   *
   * @returns {Array<{x: number, y: number}>}
   */
  corners() {
    const { x, y, width, height } = this.selection;
    return [
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height },
    ];
  }

  /**
   * Índice de la esquina cuyo manejador está bajo el puntero, o −1. La
   * distancia se mide en píxeles de pantalla para que el área sensible
   * no dependa del zoom.
   *
   * @param {PointerEvent} event
   * @returns {number}
   */
  handleAt(event) {
    if (!this.selection) {
      return -1;
    }
    const bounds = this.stage.getBoundingClientRect();
    const scaleX = bounds.width / this.imageWidth;
    const scaleY = bounds.height / this.imageHeight;
    return this.corners().findIndex((corner) => Math.hypot(
      bounds.left + corner.x * scaleX - event.clientX,
      bounds.top + corner.y * scaleY - event.clientY,
    ) <= HANDLE_HIT_DISTANCE);
  }

  /**
   * Inicia el arrastre. Sobre un manejador, la esquina opuesta queda fija
   * y la selección se redimensiona; en otro lugar empieza una selección
   * nueva. La captura del puntero mantiene el arrastre fuera del lienzo.
   *
   * @param {PointerEvent} event
   */
  handlePointerDown(event) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    this.stage.setPointerCapture(event.pointerId);
    const handle = this.handleAt(event);
    // Las esquinas están en orden circular: la opuesta está dos posiciones adelante
    this.anchor = handle >= 0
      ? this.corners()[(handle + OPPOSITE_CORNER_OFFSET) % CORNER_COUNT]
      : this.toImagePoint(event);
    this.stage.removeEventListener('pointermove', this.handleHover);
    this.stage.addEventListener('pointermove', this.handlePointerMove);
    this.stage.addEventListener('pointerup', this.handlePointerUp, { once: true });
  }

  /**
   * Actualiza la selección como el rectángulo entre el ancla y el puntero,
   * en cualquier dirección de arrastre.
   *
   * @param {PointerEvent} event
   */
  handlePointerMove(event) {
    if (!this.anchor) {
      return;
    }
    const point = this.toImagePoint(event);
    this.setSelection(clampCropRect({
      x: Math.min(this.anchor.x, point.x),
      y: Math.min(this.anchor.y, point.y),
      width: Math.abs(point.x - this.anchor.x),
      height: Math.abs(point.y - this.anchor.y),
    }, this.imageWidth, this.imageHeight));
  }

  /**
   * Termina el arrastre.
   *
   * @param {PointerEvent} event
   */
  handlePointerUp(event) {
    this.handlePointerMove(event);
    this.stage.removeEventListener('pointermove', this.handlePointerMove);
    if (this.active) {
      this.stage.addEventListener('pointermove', this.handleHover);
    }
    if (this.stage.hasPointerCapture(event.pointerId)) {
      this.stage.releasePointerCapture(event.pointerId);
    }
    this.anchor = null;
  }

  /**
   * Cambia el cursor al pasar sobre un manejador, para indicar que
   * permite redimensionar.
   *
   * @param {PointerEvent} event
   */
  handleHover(event) {
    const handle = this.handleAt(event);
    this.stage.style.cursor = handle < 0 ? '' : handle % 2 === 0 ? 'nwse-resize' : 'nesw-resize';
  }

  /**
   * Fija la selección y redibuja la guía.
   *
   * @param {import('../transforms/crop.js').CropRect|null} rect
   */
  setSelection(rect) {
    this.selection = rect;
    this.redraw();
    this.onSelectionChange(rect);
  }

  /**
   * Dibuja la guía en la capa de interfaz. Cada punto de la selección se
   * lleva a píxeles de la capa con la transformación ventana-puerto de
   * vista; los segmentos se recortan al área visible antes de rasterizarse.
   */
  redraw() {
    if (!this.active) {
      return;
    }
    const { overlay } = this;
    overlay.begin();
    if (this.selection) {
      const view = overlay.viewMatrix(this.imageWidth, this.imageHeight);
      const toLayer = (x, y) => {
        const point = applyToPoint(view, x, y);
        return { x: Math.round(point.x), y: Math.round(point.y) };
      };
      const image0 = toLayer(0, 0);
      const image1 = toLayer(this.imageWidth, this.imageHeight);
      const { x, y, width, height } = this.selection;
      const a = toLayer(x, y);
      const b = toLayer(x + width, y + height);
      // Píxeles de borde: de a hasta b − 1, para que la guía quede dentro de la selección
      const left = a.x;
      const top = a.y;
      const right = Math.max(a.x, b.x - 1);
      const bottom = Math.max(a.y, b.y - 1);

      overlay.shade(
        { x0: image0.x, y0: image0.y, x1: image1.x - 1, y1: image1.y - 1 },
        { x0: left, y0: top, x1: right, y1: bottom },
        SHADE,
      );

      for (let k = 1; k < THIRDS_DIVISIONS; k++) {
        const gx = left + Math.round(((right - left) * k) / THIRDS_DIVISIONS);
        const gy = top + Math.round(((bottom - top) * k) / THIRDS_DIVISIONS);
        overlay.line(gx, top, gx, bottom, () => THIRDS);
        overlay.line(left, gy, right, gy, () => THIRDS);
      }

      const dashed = (step) => (Math.floor(step / DASH_LENGTH) % 2 === 0 ? LIGHT : DARK);
      overlay.line(left, top, right, top, dashed);
      overlay.line(right, top, right, bottom, dashed);
      overlay.line(right, bottom, left, bottom, dashed);
      overlay.line(left, bottom, left, top, dashed);

      const radius = Math.round(HANDLE_RADIUS * overlay.pixelRatio);
      for (const [hx, hy] of [[left, top], [right, top], [right, bottom], [left, bottom]]) {
        overlay.handle(hx, hy, radius, LIGHT, DARK);
      }
    }
    overlay.commit();
  }
}
