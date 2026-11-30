/**
 * Herramienta de recorte: selección rectangular con el ratón sobre el
 * lienzo, con guía visual y confirmación explícita.
 *
 * La selección se guarda en coordenadas de la imagen (píxeles), no de
 * pantalla: el lienzo se muestra escalado por CSS, así que cada posición
 * del puntero se convierte con
 *
 *   x_imagen = (x_pantalla − izquierda_lienzo) / ancho_mostrado · ancho_imagen
 *
 * La guía es un elemento superpuesto posicionado en porcentajes, de modo
 * que sigue al lienzo aunque cambie su tamaño en pantalla.
 */
import { clamp } from '../utils/clamp.js';
import { clampCropRect } from '../transforms/crop.js';

const PERCENT = 100;

export class CropTool {
  /**
   * @param {object} elements
   * @param {HTMLElement} elements.stage Contenedor de las capas; recibe los eventos del puntero.
   * @param {HTMLElement} elements.overlay Capa de la guía, encima de las demás.
   * @param {HTMLElement} elements.selection Rectángulo de la guía.
   * @param {HTMLElement} elements.label Etiqueta con las dimensiones de la selección.
   * @param {(rect: import('../transforms/crop.js').CropRect|null) => void} onSelectionChange
   *   Se invoca cada vez que cambia la selección.
   */
  constructor({ stage, overlay, selection, label }, onSelectionChange) {
    this.stage = stage;
    this.overlay = overlay;
    this.selectionElement = selection;
    this.label = label;
    this.onSelectionChange = onSelectionChange;
    this.imageWidth = 0;
    this.imageHeight = 0;
    /** @type {import('../transforms/crop.js').CropRect|null} */
    this.selection = null;
    this.anchor = null;

    this.handlePointerDown = this.handlePointerDown.bind(this);
    this.handlePointerMove = this.handlePointerMove.bind(this);
    this.handlePointerUp = this.handlePointerUp.bind(this);
  }

  /** @returns {boolean} true mientras la herramienta está activa. */
  get active() {
    return !this.overlay.hidden;
  }

  /**
   * Activa la herramienta sobre una imagen de las dimensiones dadas.
   *
   * @param {number} width Ancho de la imagen en la que se selecciona.
   * @param {number} height Alto de la imagen.
   * @param {import('../transforms/crop.js').CropRect|null} [initial] Selección previa a mostrar.
   */
  start(width, height, initial = null) {
    this.imageWidth = width;
    this.imageHeight = height;
    this.overlay.hidden = false;
    this.stage.classList.add('is-cropping');
    this.stage.addEventListener('pointerdown', this.handlePointerDown);
    this.setSelection(initial ? clampCropRect(initial, width, height) : null);
  }

  /** Desactiva la herramienta y descarta la selección en curso. */
  stop() {
    this.overlay.hidden = true;
    this.stage.classList.remove('is-cropping');
    this.stage.removeEventListener('pointerdown', this.handlePointerDown);
    this.stage.removeEventListener('pointermove', this.handlePointerMove);
    this.anchor = null;
    this.setSelection(null);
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
   * Inicia una selección nueva en el punto pulsado. La captura del
   * puntero hace que el arrastre siga funcionando fuera del lienzo.
   *
   * @param {PointerEvent} event
   */
  handlePointerDown(event) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    this.stage.setPointerCapture(event.pointerId);
    this.anchor = this.toImagePoint(event);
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
    if (this.stage.hasPointerCapture(event.pointerId)) {
      this.stage.releasePointerCapture(event.pointerId);
    }
    this.anchor = null;
  }

  /**
   * Fija la selección y actualiza la guía: posición y tamaño en
   * porcentajes del lienzo, y etiqueta con las dimensiones en píxeles.
   *
   * @param {import('../transforms/crop.js').CropRect|null} rect
   */
  setSelection(rect) {
    this.selection = rect;
    this.selectionElement.hidden = !rect;
    if (rect) {
      const style = this.selectionElement.style;
      style.left = `${(rect.x / this.imageWidth) * PERCENT}%`;
      style.top = `${(rect.y / this.imageHeight) * PERCENT}%`;
      style.width = `${(rect.width / this.imageWidth) * PERCENT}%`;
      style.height = `${(rect.height / this.imageHeight) * PERCENT}%`;
      this.label.textContent = `${rect.width} × ${rect.height}`;
    }
    this.onSelectionChange(rect);
  }
}
